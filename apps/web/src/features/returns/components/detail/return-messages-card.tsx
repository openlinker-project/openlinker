/**
 * Messages in the return page aside (#4624 E4, mockup rma-v2 "Wiadomości").
 *
 * Shows the thread that belongs to this return: the claim thread keyed like
 * the return (Allegro `issue:{id}`), else the order's conversation. The dispute
 * variant never falls back to the conversation: an answer to a dispute must not
 * land in an unrelated thread, so it says the dispute has not arrived instead. Reading
 * and replying go through the buyer-messages feature; nothing is stored here.
 *
 * @module apps/web/src/features/returns/components/detail
 */
import { useState, type ReactElement } from 'react';
import { Button, Textarea } from '@openlinker/ui';
import { formatDayMonth } from '../../../../shared/format/format-date';
import { describeApiError } from '../../../../shared/api/describe-api-error';
import { interpolate, useMessages, usePlural } from '../../../../shared/i18n';
import { useToast } from '../../../../shared/ui/toast-provider';
import {
  useOpenBuyerThreadQuery,
  useOrderBuyerContactQuery,
  useReplyToBuyerMutation,
} from '../../../buyer-messages';

/** The aside shows the latest few; the rest open on request. */
const RECENT = 4;

interface Props {
  internalOrderId: string;
  externalReturnId: string | null;
  channel: string;
  canWrite: boolean;
  /**
   * `dispute` puts the thread in the main column as the thing to do (#4624 E4):
   * the buyer escalated a refused return and the channel waits for an answer.
   */
  variant?: 'main' | 'dispute';
  /** Fixed clock for the deadline, for tests. */
  now?: Date;
}

const DAY_MS = 86_400_000;

export function ReturnMessagesCard({
  internalOrderId,
  externalReturnId,
  channel,
  canWrite,
  variant = 'main',
  now = new Date(),
}: Props): ReactElement | null {
  const copy = useMessages('returns').messages;
  const plural = usePlural();
  const { showToast } = useToast();
  const contact = useOrderBuyerContactQuery(internalOrderId);
  const threads = contact.data?.threads ?? [];
  const own =
    threads.find((t) => externalReturnId !== null && t.externalThreadId === externalReturnId) ??
    null;
  const thread =
    variant === 'dispute'
      ? own ?? threads.find((t) => t.kind === 'claim') ?? null
      : own ?? threads.find((t) => t.kind === 'conversation') ?? null;
  const opened = useOpenBuyerThreadQuery(thread?.id ?? null);
  const reply = useReplyToBuyerMutation(thread?.id ?? '', internalOrderId);
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);

  if (thread === null) {
    if (variant !== 'dispute' || contact.isPending) return null;
    return (
      <section className="rv-card rv-now" aria-labelledby="rv-disp-t">
        <header className="rv-now__head">
          <h2 id="rv-disp-t">{copy.dispute.title}</h2>
        </header>
        <p className="rv-muted">{interpolate(copy.dispute.missing, { channel })}</p>
      </section>
    );
  }
  const canReply = canWrite && contact.data?.capabilities?.reply === 'message';
  const every = opened.data?.messages ?? [];
  const hidden = all ? 0 : Math.max(0, every.length - RECENT);
  const messages = every.slice(hidden);
  const who = (author: string): string =>
    author === 'seller'
      ? copy.you
      : author === 'system'
        ? interpolate(copy.system, { channel })
        : copy.buyer;

  const send = (): void =>
    reply.mutate(
      { text: text.trim(), files: [] },
      {
        onSuccess: () => setText(''),
        onError: (error) =>
          showToast({ tone: 'error', description: describeApiError(error, 'returns') }),
      }
    );

  if (variant === 'dispute') {
    const deadline = thread.claimReplyDeadlineAt;
    const left = deadline
      ? Math.ceil((new Date(deadline).getTime() - now.getTime()) / DAY_MS)
      : null;
    return (
      <section className="rv-card rv-now" aria-labelledby="rv-disp-t">
        <header className="rv-now__head">
          <h2 id="rv-disp-t">{copy.dispute.title}</h2>
          {deadline && left !== null ? (
            <span className={left <= 3 ? 'rv-due rv-due--urgent' : 'rv-due'}>
              {left > 0
                ? plural(left, copy.dispute.due, { date: formatDayMonth(deadline), days: left })
                : interpolate(copy.dispute.dueToday, { date: formatDayMonth(deadline) })}
            </span>
          ) : null}
        </header>
        {deadline ? (
          <p className="rv-after-line">
            {interpolate(copy.dispute.after, { date: formatDayMonth(deadline), channel })}
          </p>
        ) : null}
        {every.length > 0 ? (
          <ol className="rv-thread rv-thread--wide">
            {every.map((m) => (
              <li key={m.externalMessageId} data-mine={m.author === 'seller' || undefined}>
                <small>
                  {who(m.author)}, {formatDayMonth(m.createdAt)}
                </small>
                <p>{m.text}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="rv-muted">{opened.isPending ? copy.loading : copy.empty}</p>
        )}
        {canReply ? (
          <>
            <label className="rv-field">
              <span>{copy.reply}</span>
              <Textarea
                rows={3}
                placeholder={copy.reply}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <footer className="rv-now__foot rv-now__foot--end">
              <Button tone="primary" disabled={!text.trim() || reply.isPending} onClick={send}>
                {copy.dispute.send}
              </Button>
            </footer>
          </>
        ) : null}
      </section>
    );
  }

  return (
    <section className="rv-card rv-sec">
      <h2>
        {copy.title} <span className="rv-muted rv-h2-note">{channel}</span>
      </h2>
      {hidden > 0 ? (
        <button type="button" className="rv-link rv-link--quiet" onClick={() => setAll(true)}>
          {interpolate(copy.older, { count: String(hidden) })}
        </button>
      ) : null}
      {messages.length > 0 ? (
        <ol className="rv-thread rv-thread--wide">
          {messages.map((m) => (
            <li key={m.externalMessageId} data-mine={m.author === 'seller' || undefined}>
              <small>
                {who(m.author)}, {formatDayMonth(m.createdAt)}
              </small>
              <p>{m.text}</p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="rv-muted">{opened.isPending ? copy.loading : copy.empty}</p>
      )}
      {canReply ? (
        <>
          <Textarea
            rows={2}
            aria-label={copy.reply}
            placeholder={copy.reply}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="rv-thread__foot">
            <span />
            <Button tone="secondary" disabled={!text.trim() || reply.isPending} onClick={send}>
              {copy.send}
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}
