/**
 * Payment kinds page (#3775)
 *
 * Orders > Payment kinds: what each payment from every order-source channel
 * means, in one place. Payments OpenLinker could not recognise come first, one
 * card each with the three answers; below, everything already recognised,
 * grouped by kind, with who decided it - the channel itself (fixed, nothing to
 * set) or the operator (changeable).
 *
 * Every state is distinct: loading, a failed read (never shown as "nothing to
 * do"), a connection that could not be asked, no orders yet, all recognised.
 *
 * @module pages/orders
 */
import { useMemo, type ReactElement } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Chip,
  EmptyState,
  ErrorState,
  LoadingState,
  PageLayout,
  PlatformChip,
  QuickFilters,
} from '@openlinker/ui';
import { interpolate, useMessages, usePlural } from '../../shared/i18n';
import { useWriteAccess } from '../../shared/auth/use-permission';
import { useDemoMode } from '../../features/system';
import {
  ClassifyPaymentPopover,
  MAPPABLE_PAYMENT_METHODS,
  PAYMENT_METHOD_LABEL_KEY,
  PaymentKindChoices,
  useAllObservedPaymentMethodsQuery,
  useClassifyPayment,
  type ConnectionObservedPaymentMethods,
  type MappablePaymentMethod,
  type ObservedPaymentMethod,
} from '../../features/connections';

interface PaymentRow {
  key: string;
  connection: ConnectionObservedPaymentMethods;
  item: ObservedPaymentMethod;
  /** The source's name, else its id - the id is then the only name there is. */
  name: string;
}

function isMappable(method: unknown): method is MappablePaymentMethod {
  return (MAPPABLE_PAYMENT_METHODS as readonly unknown[]).includes(method);
}

export function PaymentKindsPage(): ReactElement {
  const copy = useMessages('connections').paymentKinds;
  const kindLabels = useMessages('orders').paymentMethod;
  const plural = usePlural();
  const write = useWriteAccess('connections:write', useDemoMode());
  const query = useAllObservedPaymentMethodsQuery();
  const { classify, isPending } = useClassifyPayment();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get('connectionId');

  // A connection whose integration ignores the map (it reports every payment
  // kind itself) has nothing to set here.
  const connections = useMemo(
    () => (query.data?.connections ?? []).filter((group) => group.mapSupport !== 'unsupported'),
    [query.data],
  );
  const visible = connections.filter((group) => selectedId === null || group.connectionId === selectedId);
  const rows: PaymentRow[] = visible.flatMap((connection) =>
    connection.items.map((item) => ({
      key: `${connection.connectionId}:${item.sourcePaymentMethod}`,
      connection,
      item,
      name: item.label ?? item.sourcePaymentMethod,
    })),
  );
  const toClassify = rows.filter(
    (row) => row.connection.mapSupport === 'supported' && row.item.resolvedMethod === 'unknown',
  );
  const unreachable = visible.filter((group) => group.mapSupport === 'unknown');

  const setChannel = (connectionId: string | null): void => {
    const next = new URLSearchParams(searchParams);
    if (connectionId === null) next.delete('connectionId');
    else next.set('connectionId', connectionId);
    setSearchParams(next, { replace: true });
  };

  return (
    <PageLayout
      title={copy.pageTitle}
      description={copy.pageLead}
    >
      {connections.length > 1 ? (
        <QuickFilters aria-label={copy.channelFilter}>
          <Chip active={selectedId === null} onClick={() => setChannel(null)}>
            {copy.allChannels}
          </Chip>
          {connections.map((group) => (
            <Chip
              key={group.connectionId}
              active={selectedId === group.connectionId}
              onClick={() => setChannel(group.connectionId)}
            >
              {group.connectionName}
            </Chip>
          ))}
        </QuickFilters>
      ) : null}

      {query.isPending ? (
        <LoadingState title={copy.pageTitle} message={copy.loading} />
      ) : query.isError ? (
        <ErrorState
          title={copy.readFailedTitle}
          message={copy.readFailed}
          action={
            <Button tone="secondary" onClick={() => void query.refetch()}>
              {copy.retry}
            </Button>
          }
        />
      ) : (
        <>
          {!write.canWrite ? <Alert tone="info">{copy.readOnly}</Alert> : null}
          {unreachable.map((group) => (
            <Alert key={group.connectionId} tone="warning">
              {interpolate(copy.unreachable, { channel: group.connectionName })}
            </Alert>
          ))}

          {rows.length === 0 && unreachable.length === 0 ? (
            <EmptyState
              title={copy.noOrdersTitle}
              message={interpolate(copy.noOrdersBody, { days: query.data.windowDays })}
            />
          ) : (
            <div className="payment-kinds">
              <section className="payment-kinds__col" aria-labelledby="payment-kinds-todo">
                <h2 className="payment-kinds__heading" id="payment-kinds-todo">
                  {copy.toClassify}
                  {toClassify.length > 0 ? <span className="payment-kinds__count">{toClassify.length}</span> : null}
                </h2>
                {toClassify.length === 0 ? (
                  <EmptyState title={copy.allClassifiedTitle} message={copy.allClassifiedBody} />
                ) : (
                  toClassify.map((row) => (
                    <article key={row.key} className="payment-kind-card" aria-label={row.name}>
                      <header className="payment-kind-card__head">
                        <PlatformChip platform={row.connection.platformType} name={row.connection.connectionName} />
                        <span className="payment-kind-card__title">{row.name}</span>
                        <span className="payment-kind-card__meta">
                          {plural(row.item.waitingCount, copy.waiting)}
                        </span>
                      </header>
                      <PaymentKindChoices
                        disabled={!write.canWrite || isPending}
                        onPick={(method) => {
                          classify({
                            connectionId: row.connection.connectionId,
                            connectionName: row.connection.connectionName,
                            sourcePaymentMethod: row.item.sourcePaymentMethod,
                            name: row.name,
                            method,
                            previous: null,
                          });
                        }}
                      />
                      {row.item.label !== null ? (
                        <p className="payment-kind-card__code">
                          {interpolate(copy.code, {
                            channel: row.connection.connectionName,
                            code: row.item.sourcePaymentMethod,
                          })}
                        </p>
                      ) : null}
                    </article>
                  ))
                )}
              </section>

              <section className="payment-kinds__col" aria-labelledby="payment-kinds-done">
                <h2 className="payment-kinds__heading" id="payment-kinds-done">
                  {copy.classified}
                </h2>
                <div className="payment-kinds__known">
                  {MAPPABLE_PAYMENT_METHODS.map((kind) => {
                    const group = rows.filter((row) => row.item.resolvedMethod === kind);
                    return (
                      <section key={kind} className="payment-kinds__group" aria-label={kindLabels[PAYMENT_METHOD_LABEL_KEY[kind]]}>
                        <h3 className="payment-kinds__group-title">
                          {kindLabels[PAYMENT_METHOD_LABEL_KEY[kind]]}
                          <span className="payment-kinds__group-count">{group.length}</span>
                        </h3>
                        {group.length === 0 ? (
                          <p className="payment-kinds__none">{copy.emptyGroup}</p>
                        ) : (
                          <ul className="payment-kinds__rows">
                            {group.map((row) => (
                              <li key={row.key} className="payment-kinds__row">
                                <span className="payment-kinds__row-name">
                                  <span>{row.name}</span>
                                  <PlatformChip
                                    platform={row.connection.platformType}
                                    name={row.connection.connectionName}
                                  />
                                </span>
                                {row.item.resolvedBy === 'operator' ? (
                                  <ClassifyPaymentPopover
                                    connectionId={row.connection.connectionId}
                                    connectionName={row.connection.connectionName}
                                    sourcePaymentMethod={row.item.sourcePaymentMethod}
                                    name={row.name}
                                    current={isMappable(row.item.operatorMethod) ? row.item.operatorMethod : null}
                                    disabled={!write.canWrite}
                                    trigger={
                                      <Button tone="secondary" className="button--sm">
                                        {copy.yourSetting}
                                      </Button>
                                    }
                                  />
                                ) : (
                                  <span
                                    className="payment-kinds__decided"
                                    title={interpolate(copy.decidedByTitle, {
                                      channel: row.connection.connectionName,
                                    })}
                                  >
                                    {interpolate(copy.decidedBy, { channel: row.connection.connectionName })}
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </section>
                    );
                  })}
                </div>
                <p className="payment-kinds__foot">{copy.platformWins}</p>
              </section>
            </div>
          )}
        </>
      )}
    </PageLayout>
  );
}
