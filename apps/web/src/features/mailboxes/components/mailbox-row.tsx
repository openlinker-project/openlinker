/**
 * Mailbox Row (#4472)
 *
 * One mailbox in the list: its address and state, what sends from it, and its
 * actions. A mailbox whose last test failed says why, and its primary action
 * becomes "Fix password" - the one thing an operator can do about it.
 *
 * @module apps/web/src/features/mailboxes/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MoreIcon,
  StatusBadge,
} from '@openlinker/ui';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import type { MailboxView } from '../api/mailboxes.types';
import { describeMailboxServer, inferMailboxProvider, readLoginRefusalCode } from '../lib/mailbox-provider';

export function MailboxStateBadge({ mailbox }: { mailbox: MailboxView }): ReactElement {
  const copy = useMessages('mailboxes').row;
  if (mailbox.lastTestError !== null) return <StatusBadge tone="error">{copy.broken}</StatusBadge>;
  if (mailbox.lastTestAt === null) return <StatusBadge tone="neutral">{copy.untested}</StatusBadge>;
  return <StatusBadge tone="success">{copy.works}</StatusBadge>;
}

/** Why the last test failed, in our words when we know the remedy, else the server's. */
export function useMailboxErrorText(): (mailbox: MailboxView) => string | null {
  const copy = useMessages('mailboxes');
  return (mailbox) => {
    if (mailbox.lastTestError === null) return null;
    const code = readLoginRefusalCode(mailbox.lastTestError);
    if (code === null) return interpolate(copy.row.testFailed, { error: mailbox.lastTestError });
    const provider = inferMailboxProvider(mailbox.smtpHost);
    const refused = interpolate(copy.row.loginRefused, { code });
    return provider === 'gmail' || provider === 'microsoft'
      ? `${refused} ${interpolate(copy.row.appPasswordNeeded, { vendor: provider === 'gmail' ? 'Gmail' : 'Microsoft' })}`
      : refused;
  };
}

interface MailboxRowProps {
  mailbox: MailboxView;
  readOnly: boolean;
  /** The rule's display name (a seeded rule's name is translated). */
  ruleName: (name: string) => string;
  testing: boolean;
  onEdit: () => void;
  onTest: () => void;
  onDelete: () => void;
}

export function MailboxRow({ mailbox, readOnly, ruleName, testing, onEdit, onTest, onDelete }: MailboxRowProps): ReactElement {
  const copy = useMessages('mailboxes').row;
  const format = useFormat();
  const errorText = useMailboxErrorText()(mailbox);
  const { usage } = mailbox;
  const unused = !usage.account && usage.connections.length + usage.rules.length === 0;
  const broken = mailbox.lastTestError !== null;
  const tested =
    mailbox.lastTestAt !== null && !broken ? `. ${interpolate(copy.tested, { when: format.dateTime(mailbox.lastTestAt) })}` : '';

  return (
    <li className={`mailbox-row${broken ? ' is-broken' : ''}`} data-testid="mailbox-row">
      <div className="mailbox-row__main">
        <span className="mailbox-row__title">
          <b>{mailbox.fromAddress}</b>
          <MailboxStateBadge mailbox={mailbox} />
        </span>
        <small>
          {/* A mailbox migrated from the old Mail settings has no display name. */}
          {[mailbox.fromName, describeMailboxServer(mailbox, copy.port)].filter(Boolean).join(', ')}
          {tested}
        </small>
        {errorText ? <p className="mailbox-row__err">{errorText}</p> : null}
      </div>
      <div className="mailbox-row__used">
        {usage.account ? <span>{copy.usedAccount}</span> : null}
        {usage.connections.length > 0 ? (
          <span>{interpolate(copy.usedDefault, { names: usage.connections.map((c) => c.name).join(', ') })}</span>
        ) : null}
        {usage.rules.map((rule) => (
          <Link key={rule.id} to={`/automations/${rule.trigger}`}>
            {ruleName(rule.name)}
          </Link>
        ))}
        {unused ? <span className="mailbox-row__unused">{copy.unused}</span> : null}
      </div>
      <div className="mailbox-row__act">
        {broken ? (
          <Button className="button--sm" disabled={readOnly} onClick={onEdit}>
            {copy.fixPassword}
          </Button>
        ) : (
          <Button tone="secondary" className="button--sm" disabled={readOnly || testing} onClick={onTest}>
            {copy.sendTest}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="mailbox-row__kebab"
              aria-label={interpolate(copy.more, { address: mailbox.fromAddress })}
              disabled={readOnly}
            >
              <MoreIcon />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onEdit}>{copy.edit}</DropdownMenuItem>
            <DropdownMenuItem onSelect={onDelete}>{copy.delete}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

export function MailboxListSkeleton({ label }: { label: string }): ReactElement {
  return (
    <ul className="mailboxes-list" aria-busy="true" aria-label={label}>
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="mailbox-row mailbox-row--skel">
          <i />
          <i />
          <i />
        </li>
      ))}
    </ul>
  );
}
