/**
 * Messages in the return page aside (#4624 E4, mockup rma-v2 "Wiadomości").
 *
 * Shows the thread that belongs to this return: the claim thread keyed like
 * the return (Allegro `issue:{id}`), else the order's conversation. Reading
 * and replying go through the buyer-messages feature; nothing is stored here.
 *
 * @module apps/web/src/features/returns/components/detail
 */
import { useState, type ReactElement } from 'react';
import { Button, Textarea } from '@openlinker/ui';
import { formatDayMonth } from '../../../../shared/format/format-date';
import { describeApiError } from '../../../../shared/api/describe-api-error';
import { interpolate, useMessages } from '../../../../shared/i18n';
import { useToast } from '../../../../shared/ui/toast-provider';
import { useOpenBuyerThreadQuery, useOrderBuyerContactQuery, useReplyToBuyerMutation } from '../../../buyer-messages';

/** The aside shows the latest few; the rest open on request. */
const RECENT = 4;

interface Props {
  internalOrderId: string;
  externalReturnId: string | null;
  channel: string;
  canWrite: boolean;
}

export function ReturnMessagesCard({ internalOrderId, externalReturnId, channel, canWrite }: Props): ReactElement | null {
  const copy = useMessages('returns').messages;
  const { showToast } = useToast();
  const contact = useOrderBuyerContactQuery(internalOrderId);
  const threads = contact.data?.threads ?? [];
  const thread =
    threads.find((t) => externalReturnId !== null && t.externalThreadId === externalReturnId) ??
    threads.find((t) => t.kind === 'conversation') ??
    null;
  const opened = useOpenBuyerThreadQuery(thread?.id ?? null);
  const reply = useReplyToBuyerMutation(thread?.id ?? '', internalOrderId);
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);

  if (thread === null) return null;
  const canReply = canWrite && contact.data?.capabilities?.reply === 'message';
  const every = opened.data?.messages ?? [];
  const hidden = all ? 0 : Math.max(0, every.length - RECENT);
  const messages = every.slice(hidden);
  const who = (author: string): string =>
    author === 'seller' ? copy.you : author === 'system' ? interpolate(copy.system, { channel }) : copy.buyer;

  return (
    <section className="rv-card rv-side">
      <h2>
        {copy.title} <span className="rv-muted rv-h2-note">{channel}</span>
      </h2>
      {hidden > 0 ? (
        <button type="button" className="rv-link rv-link--quiet" onClick={() => setAll(true)}>
          {interpolate(copy.older, { count: String(hidden) })}
        </button>
      ) : null}
      {messages.length > 0 ? (
        <ol className="rv-thread">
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
          <Textarea rows={2} aria-label={copy.reply} placeholder={copy.reply} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="rv-thread__foot">
            <span />
            <Button
              tone="secondary"
              disabled={!text.trim() || reply.isPending}
              onClick={() =>
                reply.mutate(
                  { text: text.trim(), files: [] },
                  {
                    onSuccess: () => setText(''),
                    onError: (error) => showToast({ tone: 'error', description: describeApiError(error, 'returns') }),
                  },
                )
              }
            >
              {copy.send}
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}
