/**
 * Mailboxes Settings Page (#4472)
 *
 * One list of every mailbox OpenLinker sends from; there is no separate
 * "system mail". Which mailbox sends OpenLinker's own account emails is one
 * setting at the top; which one emails buyers is decided by automation rules
 * and each connection's default. Admin only, like every route behind it.
 *
 * @module apps/web/src/pages/settings
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, ErrorState, PageLayout } from '@openlinker/ui';
import { describeApiError } from '../../shared/api/describe-api-error';
import { useIsAdmin } from '../../shared/auth/use-permission';
import { interpolate, useMessages } from '../../shared/i18n';
import { useToast } from '../../shared/ui/toast-provider';
import { useRuleDisplayName } from '../../features/automation';
import {
  MailboxAccountSelect,
  MailboxDeleteBlockedDialog,
  MailboxDeleteConfirmDialog,
  MailboxListSkeleton,
  MailboxPanel,
  MailboxRow,
  readMailboxUsageConflict,
  useDeleteMailboxMutation,
  useMailboxesQuery,
  useTestMailboxMutation,
  type MailboxUsage,
  type MailboxView,
} from '../../features/mailboxes';

function isInUse(usage: MailboxUsage): boolean {
  return usage.account || usage.connections.length > 0 || usage.rules.length > 0;
}

export function MailboxesPage(): ReactElement {
  const messages = useMessages('mailboxes');
  const copy = messages.page;
  const { showToast } = useToast();
  const isAdmin = useIsAdmin();
  const readOnly = !isAdmin;
  const ruleName = useRuleDisplayName();
  const query = useMailboxesQuery();
  const testMutation = useTestMailboxMutation();
  const deleteMutation = useDeleteMailboxMutation();
  const [panel, setPanel] = useState<{ mailbox: MailboxView | null } | null>(null);
  const [confirming, setConfirming] = useState<MailboxView | null>(null);
  const [blocked, setBlocked] = useState<{ address: string; usage: MailboxUsage } | null>(null);

  const mailboxes = query.data?.mailboxes ?? [];
  const firstRun = mailboxes.length <= 1;

  function sendTest(mailbox: MailboxView): void {
    testMutation.mutate(mailbox.id, {
      onSuccess: (result) =>
        showToast(
          result.status === 'sent'
            ? { tone: 'success', description: interpolate(messages.row.testSent, { to: result.to }) }
            : { tone: 'error', description: interpolate(messages.row.testFailedToast, { reason: result.message ?? '' }) },
        ),
      onError: (error) =>
        showToast({
          tone: 'error',
          description: interpolate(messages.row.testFailedToast, { reason: describeApiError(error, 'mailboxes') }),
        }),
    });
  }

  function askDelete(mailbox: MailboxView): void {
    if (isInUse(mailbox.usage)) setBlocked({ address: mailbox.fromAddress, usage: mailbox.usage });
    else setConfirming(mailbox);
  }

  function confirmDelete(mailbox: MailboxView): void {
    deleteMutation.mutate(mailbox.id, {
      onSuccess: () => {
        setConfirming(null);
        showToast({ tone: 'success', description: messages.delete.deleted });
      },
      onError: (error) => {
        setConfirming(null);
        // Something started using it since the list loaded: the server's list wins.
        const usage = readMailboxUsageConflict(error);
        if (usage) setBlocked({ address: mailbox.fromAddress, usage });
        else
          showToast({
            tone: 'error',
            description: interpolate(messages.delete.error, { reason: describeApiError(error, 'mailboxes') }),
          });
      },
    });
  }

  let body: ReactNode = null;
  if (query.isLoading) body = <MailboxListSkeleton label={copy.loading} />;
  else if (query.isError)
    body = (
      <ErrorState
        title={copy.loadErrorTitle}
        message={copy.loadErrorMessage}
        action={
          <Button tone="secondary" onClick={() => void query.refetch()}>
            {copy.retry}
          </Button>
        }
      />
    );
  else if (query.data)
    body = (
      <div className="mailboxes">
        <MailboxAccountSelect
          mailboxes={mailboxes}
          accountMailboxId={query.data.accountMailboxId}
          readOnly={readOnly}
        />
        <div className="mailboxes-listhead">
          <h2>{copy.listTitle}</h2>
          <p>
            {copy.listHint} <Link to="/automations">{copy.listHintLink}</Link>
          </p>
        </div>
        {mailboxes
          .filter((mailbox) => mailbox.lastTestError !== null)
          .map((mailbox) => (
            <Alert key={mailbox.id} tone="error" title={interpolate(copy.brokenTitle, { address: mailbox.fromAddress })}>
              {mailbox.usage.connections.length > 0
                ? interpolate(copy.brokenBodyConnections, {
                    names: mailbox.usage.connections.map((c) => c.name).join(', '),
                  })
                : copy.brokenBody}
            </Alert>
          ))}
        {mailboxes.length > 0 ? (
          <ul className="mailboxes-list" data-testid="mailboxes-list">
            {mailboxes.map((mailbox) => (
              <MailboxRow
                key={mailbox.id}
                mailbox={mailbox}
                readOnly={readOnly}
                ruleName={ruleName}
                testing={testMutation.isPending && testMutation.variables === mailbox.id}
                onEdit={() => setPanel({ mailbox })}
                onTest={() => sendTest(mailbox)}
                onDelete={() => askDelete(mailbox)}
              />
            ))}
          </ul>
        ) : (
          <p className="mailboxes-fine">{copy.empty}</p>
        )}
        {mailboxes.length === 1 && mailboxes[0]?.usage.account ? (
          <p className="mailboxes-fine">{copy.firstRunNote}</p>
        ) : null}
      </div>
    );

  return (
    <>
      <PageLayout
        backTo={{ to: '/settings', label: copy.back }}
        eyebrow={copy.eyebrow}
        title={copy.title}
        description={copy.description}
        actions={
          query.data ? (
            <Button tone={firstRun ? 'primary' : 'secondary'} disabled={readOnly} onClick={() => setPanel({ mailbox: null })}>
              {copy.add}
            </Button>
          ) : undefined
        }
      >
        {readOnly ? <Alert tone="info">{copy.readOnly}</Alert> : null}
        {body}
      </PageLayout>
      {panel ? <MailboxPanel key={panel.mailbox?.id ?? 'new'} mailbox={panel.mailbox} onClose={() => setPanel(null)} /> : null}
      {confirming ? (
        <MailboxDeleteConfirmDialog
          address={confirming.fromAddress}
          pending={deleteMutation.isPending}
          onConfirm={() => confirmDelete(confirming)}
          onClose={() => setConfirming(null)}
        />
      ) : null}
      {blocked ? (
        <MailboxDeleteBlockedDialog
          address={blocked.address}
          usage={blocked.usage}
          ruleName={ruleName}
          onClose={() => setBlocked(null)}
        />
      ) : null}
    </>
  );
}
