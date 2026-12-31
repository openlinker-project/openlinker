/**
 * OrderEmailPanel (#4735): for a channel that has no messages but forwards mail
 * sent to the order's address. Shows what was sent and a form for the next
 * email. The buyer's answer goes to the shop's mailbox, never to OpenLinker,
 * so the form names that address.
 *
 * @module apps/web/src/features/buyer-messages/components
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useMemo, useRef, type ReactElement, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { Button, Input, Textarea } from '@openlinker/ui';

import { ApiError } from '../../../shared/api/api-error';
import { interpolate, useFormat } from '../../../shared/i18n';
import type { OrderEmail, OrderEmailContact } from '../api/buyer-messages.types';
import { useSendOrderEmailMutation } from '../hooks/use-buyer-message-mutations';
import { describeSendFailure } from '../lib/refusal-message';
import { createRequestId } from '../lib/request-id';
import { useCanWriteBuyerMessages, useContactCopy } from './buyer-contact-parts';

interface EmailValues {
  subject: string;
  text: string;
}

export interface OrderEmailPanelProps {
  internalOrderId: string;
  connectionId: string;
  email: OrderEmailContact;
  channel: string;
  orderNumber: string | null;
}

export function OrderEmailPanel({
  internalOrderId,
  connectionId,
  email,
  channel,
  orderNumber,
}: OrderEmailPanelProps): ReactElement {
  const copy = useContactCopy();
  return (
    <>
      <p className="bm-limit">{copy.emailLimit}</p>
      {email.emails.length > 0 && <SentEmails emails={email.emails} />}
      {email.availability === 'ready' ? (
        <OrderEmailForm
          internalOrderId={internalOrderId}
          email={email}
          channel={channel}
          orderNumber={orderNumber}
        />
      ) : email.availability === 'no-mailbox' ? (
        <p className="bm-limit" data-testid="email-unavailable">
          {copy.emailNoMailbox}{' '}
          <Link to={`/connections/${connectionId}`}>{copy.emailNoMailboxLink}</Link>
        </p>
      ) : (
        <p className="bm-limit" data-testid="email-unavailable">
          {copy.emailNoAddress}
        </p>
      )}
    </>
  );
}

function SentEmails({ emails }: { emails: OrderEmail[] }): ReactElement {
  const copy = useContactCopy();
  const format = useFormat();
  // The API lists newest first; a conversation reads downwards.
  const oldestFirst = [...emails].reverse();
  return (
    <ol className="bm-thread" aria-label={copy.emailSentList} data-testid="message-thread">
      {oldestFirst.map((e) => (
        <li key={e.id} className="bm-msg bm-msg--seller" data-testid="message">
          {e.subject !== null && (
            <strong className="bm-msg__text" lang="und">
              {e.subject}
            </strong>
          )}
          {e.text !== null ? (
            <p className="bm-msg__text" lang="und">
              {e.text}
            </p>
          ) : (
            <p className="bm-quiet bm-small">{copy.emailTextNotKept}</p>
          )}
          {e.status !== 'sent' && (
            <span className={e.status === 'failed' ? 'bm-error' : 'bm-warning'}>
              {e.status === 'failed' ? copy.emailFailed : copy.emailUnknown}
            </span>
          )}
          <span className="bm-msg__meta">
            {e.sentByName ?? copy.seller}
            {' · '}
            <time className="tabular" dateTime={e.createdAt}>
              {format.dateTime(e.createdAt)}
            </time>
          </span>
        </li>
      ))}
    </ol>
  );
}

function OrderEmailForm({
  internalOrderId,
  email,
  channel,
  orderNumber,
}: Omit<OrderEmailPanelProps, 'connectionId'>): ReactElement {
  const copy = useContactCopy();
  const { canWrite } = useCanWriteBuyerMessages();
  const { maxSubjectLength, maxTextLength } = email;
  const schema = useMemo(
    () =>
      z.object({
        subject: z.string().trim().min(1).max(maxSubjectLength),
        text: z.string().trim().min(1).max(maxTextLength),
      }),
    [maxSubjectLength, maxTextLength]
  );
  const defaults: EmailValues = {
    subject: orderNumber ? interpolate(copy.emailSubjectDefault, { number: orderNumber }) : '',
    text: '',
  };
  const form = useForm<EmailValues>({ defaultValues: defaults, resolver: zodResolver(schema) });
  const send = useSendOrderEmailMutation(internalOrderId);
  // `isPending` disables the button only after a render; a double click is faster.
  const sending = useRef(false);
  /** The request whose answer never came. The same email again is the same request. */
  const unanswered = useRef<(EmailValues & { requestId: string }) | null>(null);
  const subject = form.watch('subject');
  const text = form.watch('text');
  const locked = !canWrite || send.isPending;

  const onSubmit = form.handleSubmit((values) => {
    if (sending.current) return;
    sending.current = true;
    const last = unanswered.current;
    const requestId =
      last && last.subject === values.subject && last.text === values.text
        ? last.requestId
        : createRequestId();
    unanswered.current = { ...values, requestId };
    send.mutate(
      { requestId, ...values },
      {
        onSuccess: () => {
          unanswered.current = null;
          form.reset(defaults);
        },
        onError: (error) => {
          // The server answered, so this request is settled and a new press is a new email.
          if (error instanceof ApiError && error.code === 'BUYER_MESSAGE_REFUSED') {
            unanswered.current = null;
          }
        },
        onSettled: () => {
          sending.current = false;
        },
      }
    );
  });

  let foot: ReactNode;
  if (send.isError) {
    foot = (
      <p className="bm-error" role="alert">
        {describeSendFailure(send.error, channel, copy, copy.emailNoAnswer)}
      </p>
    );
  } else if (!canWrite) {
    foot = <p className="bm-quiet bm-small">{copy.viewer}</p>;
  } else {
    foot = (
      <p className="bm-quiet bm-small">
        {send.isSuccess && text === '' && <span role="status">{copy.emailSent} </span>}
        {email.answersGoTo &&
          interpolate(copy.emailAnswersGoTo, { address: email.answersGoTo })}
      </p>
    );
  }

  return (
    <form
      className="bm-composer"
      data-testid="message-composer"
      onSubmit={(e) => void onSubmit(e)}
      noValidate
    >
      <label className="bm-composer__label" htmlFor="bm-email-subject">
        {copy.emailSubjectLabel}
      </label>
      <Input
        id="bm-email-subject"
        maxLength={maxSubjectLength}
        disabled={locked}
        {...form.register('subject')}
      />
      <label className="bm-composer__label" htmlFor="bm-email-text">
        {copy.emailTextLabel}
      </label>
      <Textarea
        id="bm-email-text"
        rows={4}
        maxLength={maxTextLength}
        placeholder={copy.placeholder}
        disabled={locked}
        invalid={send.isError}
        {...form.register('text')}
      />
      <div className="bm-composer__row">
        <span className="bm-quiet bm-small tabular bm-composer__count">
          {text.length} / {maxTextLength}
        </span>
        <Button
          type="submit"
          tone="primary"
          className="button--sm"
          disabled={locked || subject.trim() === '' || text.trim() === ''}
        >
          {send.isPending ? copy.sending : copy.emailSend}
        </Button>
      </div>
      <div className="bm-composer__foot">{foot}</div>
    </form>
  );
}
