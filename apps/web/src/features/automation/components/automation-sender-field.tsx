/**
 * "Send email" step: sender per connection (#4472)
 *
 * A buyer email goes out from a mailbox chosen per connection the order can
 * come from. Each line starts on the connection's default mailbox (set on the
 * connection page) and can be changed for this rule only, or set to "No
 * mailbox" so this rule sends nothing for that connection. Nothing is guessed:
 * with no default and no pick the email is not sent, and the line says so.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { Connection } from '../../connections';
import { NO_MAILBOX, readConnectionMailboxId, useMailboxesQuery } from '../../mailboxes';

interface AutomationSenderFieldProps {
  connections: readonly Connection[];
  value: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
}

export function AutomationSenderField({ connections, value, onChange }: AutomationSenderFieldProps): ReactElement {
  const copy = useMessages('automation').composer.sender;
  const mailboxes = useMailboxesQuery().data?.mailboxes ?? [];
  const byId = new Map(mailboxes.map((mailbox) => [mailbox.id, mailbox]));

  return (
    <fieldset className="mailbox-sender" data-testid="automation-sender-field">
      <legend className="mailbox-sender__label">{copy.legend}</legend>
      <ul className="mailbox-sender__list">
        {connections.map((connection) => {
          const defaultId = readConnectionMailboxId(connection.config);
          const fallback = defaultId === null ? undefined : byId.get(defaultId);
          const pick = value[connection.id] ?? '';
          const off = pick === NO_MAILBOX;
          const missing = pick === '' && !fallback;
          return (
            <li key={connection.id} className={missing ? 'is-missing' : off ? 'is-off' : undefined}>
              <span>{connection.name}</span>
              <select
                className="auto-select"
                aria-label={interpolate(copy.aria, { name: connection.name })}
                value={pick}
                onChange={(event) => onChange({ ...value, [connection.id]: event.target.value })}
              >
                <option value="">
                  {fallback ? interpolate(copy.useDefault, { address: fallback.fromAddress }) : copy.noDefault}
                </option>
                {mailboxes.map((mailbox) => (
                  <option key={mailbox.id} value={mailbox.id}>
                    {mailbox.fromAddress}
                  </option>
                ))}
                <option value={NO_MAILBOX}>{copy.none}</option>
              </select>
              {missing ? <small>{interpolate(copy.missingNote, { name: connection.name })}</small> : null}
              {off ? <small>{interpolate(copy.offNote, { name: connection.name })}</small> : null}
            </li>
          );
        })}
      </ul>
      <p className="auto-fine">
        {copy.addPrompt} <Link to="/settings/mailboxes">{copy.addLink}</Link>.
      </p>
    </fieldset>
  );
}
