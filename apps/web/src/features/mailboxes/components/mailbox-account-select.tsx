/**
 * Account email mailbox (#4472)
 *
 * Which mailbox sends OpenLinker's own account emails - one setting, not a
 * kind of mailbox. Saved as soon as it changes; "Saved" shows briefly after.
 *
 * @module apps/web/src/features/mailboxes/components
 */
import { useEffect, useState, type ReactElement } from 'react';
import { DescribedSelect } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useMessages } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import type { MailboxView } from '../api/mailboxes.types';
import { useSetAccountMailboxMutation } from '../hooks/use-set-account-mailbox-mutation';

const NONE = '';

export function MailboxAccountSelect({
  mailboxes,
  accountMailboxId,
  readOnly,
}: {
  mailboxes: readonly MailboxView[];
  accountMailboxId: string | null;
  readOnly: boolean;
}): ReactElement {
  const copy = useMessages('mailboxes').account;
  const { showToast } = useToast();
  const mutation = useSetAccountMailboxMutation();
  const [value, setValue] = useState(accountMailboxId ?? NONE);
  const [saved, setSaved] = useState(false);

  useEffect(() => setValue(accountMailboxId ?? NONE), [accountMailboxId]);
  useEffect(() => {
    if (!saved) return undefined;
    const timer = window.setTimeout(() => setSaved(false), 1800);
    return () => window.clearTimeout(timer);
  }, [saved]);

  function change(next: string): void {
    const previous = value;
    setValue(next);
    setSaved(false);
    mutation.mutate(next === NONE ? null : next, {
      onSuccess: () => setSaved(true),
      onError: (error) => {
        setValue(previous);
        showToast({ tone: 'error', description: interpolate(copy.saveError, { reason: describeApiError(error, 'mailboxes') }) });
      },
    });
  }

  const options = [
    // "Not chosen" is offered only while nothing is chosen: picking it would stop account emails.
    ...(value === NONE ? [{ value: NONE, title: copy.noneTitle, description: copy.noneDescription }] : []),
    ...mailboxes.map((mailbox) => ({
      value: mailbox.id,
      title: mailbox.fromAddress,
      description: mailbox.lastTestError !== null ? interpolate(copy.notWorking, { name: mailbox.fromName }) : mailbox.fromName,
    })),
  ];

  return (
    <section className="mailboxes-account" aria-labelledby="mailboxes-account-title">
      <div className="mailboxes-account__text">
        <h2 id="mailboxes-account-title">{copy.title}</h2>
        <p>{copy.description}</p>
      </div>
      <div className="mailboxes-account__pick">
        <DescribedSelect
          aria-label={copy.aria}
          width={380}
          value={value}
          disabled={readOnly || mutation.isPending}
          onChange={change}
          options={options}
          data-testid="mailboxes-account-select"
        />
        <small className={`mailboxes-account__saved${saved ? ' is-on' : ''}`} aria-live="polite">
          {saved ? copy.saved : ''}
        </small>
      </div>
    </section>
  );
}
