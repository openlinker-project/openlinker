/**
 * Mailboxes Tile (#4472)
 *
 * The settings-index row for "Mailboxes", which replaces the old "Mail" row:
 * how many mailboxes there are, and a warning when a connection that sends
 * buyer emails has no default mailbox.
 *
 * @module apps/web/src/features/mailboxes/components
 */
import type { ReactElement } from 'react';
import { SettingsIndexRow } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useMessages, usePlural } from '../../../shared/i18n';
import { useConnectionsQuery } from '../../connections';
import { useMailboxesQuery } from '../hooks/use-mailboxes-query';
import { connectionsMissingMailbox } from '../lib/connection-mailbox';

function MailboxesLive(): ReactElement {
  const copy = useMessages('mailboxes').tile;
  const plural = usePlural();
  const query = useMailboxesQuery();
  const connectionsQuery = useConnectionsQuery();
  const mailboxes = query.data?.mailboxes;
  const missing = mailboxes
    ? connectionsMissingMailbox(connectionsQuery.data ?? [], new Set(mailboxes.map((m) => m.id)))
    : [];

  return (
    <SettingsIndexRow
      icon="send"
      title={copy.title}
      description={copy.description}
      valueState={query.isLoading ? 'loading' : query.isError ? 'error' : 'ready'}
      stateText={query.isError ? `${copy.loadError} ${describeApiError(query.error, 'mailboxes')}` : copy.loading}
      caption={mailboxes ? copy.caption : undefined}
      value={mailboxes ? String(mailboxes.length) : undefined}
      notice={
        missing.length > 0
          ? plural(missing.length, copy.noDefault, { names: missing.map((c) => c.name).join(', ') })
          : undefined
      }
      tone={missing.length > 0 ? 'warning' : undefined}
      action={{ label: copy.action, to: '/settings/mailboxes' }}
    />
  );
}

export function MailboxesTile({ locked = false }: { locked?: boolean }): ReactElement {
  const copy = useMessages('mailboxes').tile;
  return locked ? (
    <SettingsIndexRow locked icon="send" title={copy.title} description={copy.description} />
  ) : (
    <MailboxesLive />
  );
}
