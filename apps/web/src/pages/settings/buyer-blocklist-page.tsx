/**
 * Buyer Blocklist Page (#3599)
 *
 * `/settings/buyer-blocklist`, admin only: the values whose new orders wait for
 * a fraud review. Opened from its settings row; it has no sidebar entry.
 *
 * @module apps/web/src/pages/settings
 */
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import {
  AccessDeniedState,
  Alert,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  PageLayout,
  SettingsPageFrame,
  TimeDisplay,
} from '@openlinker/ui';
import { useConnectionsQuery } from '../../features/connections';
import {
  AddBuyerBlocklistEntryDialog,
  BuyerBlocklistValue,
  useBlocklistValueText,
  useBuyerBlocklistQuery,
  useRemoveBuyerBlocklistEntryMutation,
  type BuyerBlocklistEntry,
} from '../../features/customers';
import { holdReasonLabel } from '../../features/orders';
import { useStoresPersonalData } from '../../features/system';
import { describeApiError } from '../../shared/api/describe-api-error';
import { useIsAdmin } from '../../shared/auth/use-permission';
import { useSession } from '../../shared/auth/use-session';
import { interpolate, useMessages } from '../../shared/i18n';
import { useToast } from '../../shared/ui/toast-provider';

export function BuyerBlocklistPage(): ReactElement {
  const messages = useMessages('buyer-blocklist');
  const copy = messages.page;
  const { isReady } = useSession();
  const isAdmin = useIsAdmin();
  const { showToast } = useToast();
  const query = useBuyerBlocklistQuery(isAdmin);
  const connections = useConnectionsQuery();
  const hashOnly = useStoresPersonalData() === false;
  const valueText = useBlocklistValueText();
  const remove = useRemoveBuyerBlocklistEntryMutation();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<BuyerBlocklistEntry | null>(null);

  const head = {
    backTo: { to: '/settings', label: copy.back },
    eyebrow: copy.eyebrow,
    title: copy.title,
  };
  if (isReady && !isAdmin) {
    return (
      <PageLayout {...head}>
        <AccessDeniedState message={copy.adminOnly} />
      </PageLayout>
    );
  }

  const entries = query.data ?? [];
  const addButton = (
    <Button
      onClick={() => {
        setAdding(true);
      }}
    >
      {copy.add}
    </Button>
  );
  const channelName = (id: string): string =>
    connections.data?.find((connection) => connection.id === id)?.name ?? copy.unknownChannel;

  function confirmRemove(): void {
    if (!removing) return;
    remove.mutate(removing.id, {
      onSuccess: () => {
        showToast({ tone: 'success', description: copy.removed });
      },
      onError: (error) => {
        showToast({ tone: 'error', description: describeApiError(error, 'buyer-blocklist') });
      },
      onSettled: () => {
        setRemoving(null);
      },
    });
  }

  function renderBody(): ReactElement {
    if (query.isPending) {
      return <LoadingState liveRegion="off" title={copy.loading.title} message={copy.loading.message} />;
    }
    if (query.isError) {
      return (
        <ErrorState
          title={copy.error.title}
          message={describeApiError(query.error, 'buyer-blocklist')}
          action={
            <Button
              tone="secondary"
              onClick={() => {
                void query.refetch();
              }}
            >
              {copy.error.retry}
            </Button>
          }
        />
      );
    }
    if (entries.length === 0) {
      return (
        <EmptyState
          liveRegion="off"
          title={copy.empty.title}
          message={copy.empty.message}
          action={addButton}
        />
      );
    }
    return (
      <div className="buyer-blocklist">
        {hashOnly ? (
          <Alert tone="info" title={copy.hashOnly.title}>
            {copy.hashOnly.message}
          </Alert>
        ) : null}
        <div className="data-table__container">
          <table className="data-table buyer-blocklist__table">
            <caption className="sr-only">{copy.caption}</caption>
            <thead>
              <tr>
                <th>{copy.columns.type}</th>
                <th>{copy.columns.value}</th>
                <th>{copy.columns.reason}</th>
                <th>{copy.columns.added}</th>
                <th className="data-table__cell--right">
                  <span className="sr-only">{copy.columns.actions}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    {messages.types[entry.type]}
                    {entry.connectionId ? (
                      <span className="buyer-blocklist__sub">{channelName(entry.connectionId)}</span>
                    ) : null}
                  </td>
                  <td className="buyer-blocklist__value">
                    <BuyerBlocklistValue entry={entry} />
                  </td>
                  <td>{entry.reason ?? <span className="text-muted">{messages.noReason}</span>}</td>
                  <td>
                    <TimeDisplay iso={entry.createdAt} format="date" />
                    <span className="buyer-blocklist__sub">{entry.addedByUsername}</span>
                  </td>
                  <td className="data-table__cell--right">
                    <Button
                      tone="ghost"
                      className="button--sm"
                      aria-label={interpolate(copy.removeAria, {
                        type: messages.types[entry.type],
                        value: valueText(entry),
                      })}
                      onClick={() => {
                        setRemoving(entry);
                      }}
                    >
                      {copy.remove}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted-text">
          {copy.heldOrders} <Link to="/orders?hold=fraud-review">{holdReasonLabel('fraud-review')}</Link>
        </p>
      </div>
    );
  }

  return (
    <>
      <SettingsPageFrame
        {...head}
        short={copy.short}
        wide
        singleColumn
        description={copy.description}
        headerExtra={entries.length > 0 ? addButton : undefined}
        sections={[
          { id: 'entries', label: copy.section, title: copy.section, hint: copy.hint, children: <div data-tour="buyer-blocklist">{renderBody()}</div> },
        ]}
      />
      {adding ? (
        <AddBuyerBlocklistEntryDialog
          hashOnly={hashOnly}
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        tone="danger"
        initialFocus="cancel"
        title={copy.confirm.title}
        description={
          removing ? (
            <>
              <strong>
                {messages.types[removing.type]}: {valueText(removing)}
              </strong>
              <br />
              {copy.confirm.message}
            </>
          ) : (
            ''
          )
        }
        cancelLabel={copy.confirm.cancel}
        confirmLabel={copy.confirm.submit}
        isConfirming={remove.isPending}
        onConfirm={confirmRemove}
      />
    </>
  );
}
