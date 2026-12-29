/**
 * CatalogueStreamPanel (#4710)
 *
 * Connection detail health tab: how far the automatic publishing of a shop is, which
 * products did not reach it and why, and "send again". Renders nothing for a shop that
 * cannot follow a catalogue, so the page needs no gate of its own.
 *
 * @module features/connections/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  ErrorState,
  LoadingState,
  StatusBadge,
  StructuredErrorList,
  TimeDisplay,
} from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { renderRich, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { useDemoMode } from '../../system';
import type { CatalogueStreamOverview } from '../api/connections.types';
import { useCatalogueStreamQuery } from '../hooks/use-catalogue-stream-query';
import { useResendRefusedProductsMutation } from '../hooks/use-resend-refused-products-mutation';

export function CatalogueStreamPanel({
  connectionId,
}: {
  connectionId: string;
}): ReactElement | null {
  const copy = useMessages('connections').catalogueStreamPanel;
  const query = useCatalogueStreamQuery(connectionId);
  const { data } = query;

  if (data?.blocker === 'shop-not-supported') {
    return null;
  }
  return (
    <section className="connection-card" data-testid="catalogue-stream-panel">
      <header className="connection-card__head">
        <h3>{copy.title}</h3>
        {data ? (
          <StatusBadge tone={data.enabled ? 'success' : 'neutral'} compact>
            {data.enabled ? copy.on : copy.off}
          </StatusBadge>
        ) : null}
      </header>
      {query.isLoading ? (
        <LoadingState title={copy.loadingTitle} message={copy.loadingMessage} />
      ) : null}
      {query.error ? (
        <ErrorState
          title={copy.errorTitle}
          message={describeApiError(query.error, 'connections')}
          action={
            <Button tone="secondary" onClick={() => void query.refetch()}>
              {copy.retry}
            </Button>
          }
        />
      ) : null}
      {data ? <StreamBody connectionId={connectionId} overview={data} /> : null}
    </section>
  );
}

function StreamBody({
  connectionId,
  overview,
}: {
  connectionId: string;
  overview: CatalogueStreamOverview;
}): ReactElement {
  const copy = useMessages('connections').catalogueStreamPanel;
  const format = useFormat();

  if (!overview.enabled || overview.blocker !== null) {
    return (
      <p className="connection-sync-status__headline">
        {renderRich(overview.enabled ? copy.needsCatalog : copy.offBody, {
          link: (text) => <Link to={`/connections/${connectionId}/edit`}>{text}</Link>,
        })}
      </p>
    );
  }
  const facts = (['total', 'sent', 'waiting', 'refused'] as const).map((id) => ({
    id,
    label: copy.counts[id],
    value: format.number(overview.counts[id]),
  }));
  return (
    <>
      <dl className="connection-facts">
        {facts.map(({ id, label, value }) => (
          <div key={id}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="connection-sync-status__note">{copy.countsNote}</p>
      {overview.counts.refused > 0 ? (
        <Refusals connectionId={connectionId} overview={overview} />
      ) : null}
    </>
  );
}

function Refusals({
  connectionId,
  overview,
}: {
  connectionId: string;
  overview: CatalogueStreamOverview;
}): ReactElement {
  const copy = useMessages('connections').catalogueStreamPanel;
  const format = useFormat();
  const plural = usePlural();
  const { showToast } = useToast();
  const write = useWriteAccess('listings:write', useDemoMode());
  const resend = useResendRefusedProductsMutation(connectionId);
  const reasons: Record<string, string> = {
    'price.amount:REQUIRED': copy.reasons.priceMissing,
    'price.amount:NON_POSITIVE': copy.reasons.priceNotPositive,
    'price.currency:REQUIRED': copy.reasons.currencyMissing,
    TAX_RATE_UNRESOLVED: copy.reasons.shopTaxRateMissing,
  };

  async function sendAgain(): Promise<void> {
    try {
      const { marked } = await resend.mutateAsync();
      showToast({
        tone: 'success',
        title: plural(marked, copy.resentTitle, { n: format.number(marked) }),
        description: copy.resentBody,
      });
    } catch (error) {
      showToast({ tone: 'error', description: describeApiError(error, 'connections') });
    }
  }

  return (
    <div className="catalogue-stream-panel__refusals">
      <div className="catalogue-stream-panel__refusals-head">
        <h4>{copy.refusedTitle}</h4>
        {write.visible ? (
          <Button
            tone="secondary"
            disabled={write.demoReadOnly || resend.isPending}
            onClick={() => void sendAgain()}
          >
            {copy.sendAgain}
          </Button>
        ) : null}
      </div>
      <p className="connection-sync-status__note">{copy.refusedNote}</p>
      <ul className="catalogue-stream-panel__list">
        {overview.refusals.map((refusal) => (
          <li key={refusal.variantId}>
            <div className="catalogue-stream-panel__product">
              <Link to={`/products/${refusal.productId}`}>{refusal.productName}</Link>
              {refusal.sku ? <code>{refusal.sku}</code> : null}
              <span className="muted-text">
                <TimeDisplay iso={refusal.refusedAt} format="relative" />
              </span>
            </div>
            {refusal.errors.map(({ field, code, message }, index) => {
              const reason = reasons[`${field ?? ''}:${code}`] ?? reasons[code];
              // A reason with no copy of its own shows the words the shop recorded.
              return reason === undefined ? (
                <StructuredErrorList
                  key={index}
                  errors={[{ field: field ?? undefined, code, message }]}
                />
              ) : (
                <p key={index} className="catalogue-stream-panel__reason">
                  {reason}
                </p>
              );
            })}
          </li>
        ))}
      </ul>
      {overview.counts.refused > overview.refusals.length ? (
        <p className="connection-sync-status__note">
          {plural(overview.refusals.length, copy.shownNewest, {
            n: format.number(overview.refusals.length),
          })}
        </p>
      ) : null}
    </div>
  );
}
