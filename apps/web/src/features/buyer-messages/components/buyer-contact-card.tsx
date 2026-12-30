/**
 * BuyerContactCard (#3609, mockup "Kontakt z kupującym")
 *
 * One card that shows what THIS order's channel lets the operator do: a full
 * conversation with replies and files, a message type from the channel's list,
 * a note for the buyer, an email to the buyer, or only what the channel left on the order. Every branch
 * reads the channel's capabilities from the API, never a platform name, so a
 * channel that gains messages later only changes its adapter.
 *
 * The same thread view renders in the inbox's right pane (`BuyerThreadPanel`).
 * Copy says only what the channel's API does, never what the buyer sees.
 *
 * @module apps/web/src/features/buyer-messages/components
 */
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button, Select, StatusBadge } from '@openlinker/ui';

import { ApiError } from '../../../shared/api/api-error';
import { interpolate, useFormat } from '../../../shared/i18n';
import type { BuyerContactCapabilities, BuyerMessage, BuyerThread } from '../api/buyer-messages.types';
import {
  useCheckBuyerMessagesMutation,
  useMarkBuyerThreadReadMutation,
} from '../hooks/use-buyer-message-mutations';
import { useOpenBuyerThreadQuery } from '../hooks/use-open-buyer-thread-query';
import { useOrderBuyerContactQuery } from '../hooks/use-order-buyer-contact-query';
import { describeFileTypes, formatBytes } from '../lib/reply-files';
import {
  FileGlyph,
  useCanWriteBuyerMessages as useCanWrite,
  useContactCopy as useCopy,
  type ContactCopy as Copy,
} from './buyer-contact-parts';
import { BuyerReplyForm } from './buyer-reply-form';
import { CustomerNoteForm } from './customer-note-form';
import { MessageTypeForm } from './message-type-form';
import { OrderEmailPanel } from './order-email-panel';

function OpenIn({ url, channel }: { url: string | null; channel: string }): ReactElement | null {
  const copy = useCopy();
  if (!url) return null;
  return (
    <a className="bm-out" href={url} target="_blank" rel="noreferrer">
      {interpolate(copy.openIn, { channel })}
      <span aria-hidden="true"> ↗</span>
    </a>
  );
}

/** When OpenLinker last asked the channel, and a way to ask now. */
export function CheckedLine({ caps }: { caps: BuyerContactCapabilities }): ReactElement | null {
  const copy = useCopy();
  const format = useFormat();
  const check = useCheckBuyerMessagesMutation();
  const { canWrite } = useCanWrite();
  if (!caps.readsThreads) return null;
  return (
    <span className="bm-checked bm-quiet bm-small">
      {caps.lastCheckedAt
        ? interpolate(copy.checkedAt, { time: format.time(caps.lastCheckedAt) })
        : null}
      {canWrite && (
        <>
          {caps.lastCheckedAt ? ' · ' : null}
          <button
            type="button"
            className="bm-linkbtn"
            disabled={check.isPending || check.isSuccess}
            onClick={() => check.mutate(caps.connectionId)}
          >
            {check.isPending || check.isSuccess ? copy.checkQueued : copy.checkNow}
          </button>
        </>
      )}
    </span>
  );
}

function Head({
  caps,
  channel,
  badge,
  url,
}: {
  caps: BuyerContactCapabilities;
  channel: string;
  badge?: ReactNode;
  url: string | null;
}): ReactElement {
  const copy = useCopy();
  return (
    <div className="bm-contact__head">
      <h3 className="bm-contact__title">{copy.title}</h3>
      <span className="channel-pill" data-channel={caps.platformType}>
        {channel} · {caps.connectionName}
      </span>
      {badge}
      <span className="bm-contact__spacer" />
      <CheckedLine caps={caps} />
      <OpenIn url={url} channel={channel} />
    </div>
  );
}

function Skeleton(): ReactElement {
  return (
    <div className="bm-skel" aria-busy="true">
      <span />
      <span />
      <span className="is-short" />
    </div>
  );
}

function Bubble({ m, pending }: { m: BuyerMessage; pending?: boolean }): ReactElement {
  const copy = useCopy();
  const format = useFormat();
  return (
    <li
      className={`bm-msg bm-msg--${m.author}${pending ? ' is-pending' : ''}`}
      data-testid="message"
    >
      <p className="bm-msg__text" lang="und">
        {m.text}
      </p>
      {m.attachments.map((a) => (
        <span key={`${a.externalId ?? ''}${a.fileName}`} className="bm-file">
          <FileGlyph /> {a.fileName}
          {a.sizeBytes !== null && <span className="bm-quiet">{formatBytes(a.sizeBytes)}</span>}
        </span>
      ))}
      <span className="bm-msg__meta">
        {m.author === 'buyer' ? copy.buyer : m.author === 'system' ? copy.system : pending ? copy.sending : copy.seller}
        {!pending && (
          <>
            {' · '}
            <time className="tabular" dateTime={m.createdAt}>
              {format.dateTime(m.createdAt)}
            </time>
          </>
        )}
      </span>
    </li>
  );
}

/** One opened thread: messages fetched from the channel, then the reply box. */
export function BuyerThreadPanel({
  thread,
  caps,
  channel,
  openedByOperator,
}: {
  thread: BuyerThread;
  caps: BuyerContactCapabilities;
  channel: string;
  /** True only after an operator's own action on this thread; a thread the page picked stays unread. */
  openedByOperator: boolean;
}): ReactElement {
  const copy = useCopy();
  const format = useFormat();
  const opened = useOpenBuyerThreadQuery(thread.id);
  const claim = thread.kind === 'claim';
  const { canWrite } = useCanWrite();
  const markRead = useMarkBuyerThreadReadMutation(thread.id, thread.internalOrderId);
  const { mutate: markReadMutate } = markRead;
  // Opening is a read; marking read is a write a viewer must never make. Once per thread:
  // the list row (`thread`) is refreshed after the write, so a re-opened thread is not marked again.
  const unreadOnOpen = thread.unread && opened.data?.record.unread === true;
  const askedToMark = markRead.isPending || markRead.isSuccess || markRead.isError;
  useEffect(() => {
    if (openedByOperator && canWrite && unreadOnOpen && !askedToMark) markReadMutate();
  }, [openedByOperator, canWrite, unreadOnOpen, askedToMark, markReadMutate]);

  if (opened.isPending) return <Skeleton />;
  if (opened.isError) {
    return (
      <div className="bm-contact__err">
        <p className="bm-error">{interpolate(copy.loadFailed, { channel })}</p>
        <Button tone="secondary" className="button--sm" onClick={() => void opened.refetch()}>
          {copy.retry}
        </Button>
      </div>
    );
  }
  const { messages, replyLimits, bodiesNotStored, record } = opened.data;
  const limits =
    replyLimits ?? (claim ? caps.replyLimits?.claim : caps.replyLimits?.conversation) ?? null;
  const filesHint = limits?.attachments
    ? interpolate(copy.hintFiles, {
        types: describeFileTypes(limits.attachments.mimeTypes),
        size: formatBytes(limits.attachments.maxBytes),
      })
    : null;

  return (
    <>
      {bodiesNotStored && (
        <p className="bm-limit bm-small">{interpolate(copy.bodiesNotStored, { channel })}</p>
      )}
      {claim && record.claimReplyDeadlineAt && !record.closed && (
        <p className="bm-small">
          {interpolate(copy.claimDeadline, { date: format.dateTime(record.claimReplyDeadlineAt) })}
        </p>
      )}
      <ol
        className="bm-thread"
        aria-label={record.subject ?? copy.title}
        data-testid="message-thread"
      >
        {messages.map((m) => (
          <Bubble key={m.externalMessageId} m={m} />
        ))}
      </ol>
      {record.closed ? (
        <p className="bm-limit">{copy.claimClosed}</p>
      ) : caps.reply === 'message' && limits ? (
        <BuyerReplyForm
          key={record.id}
          threadId={record.id}
          internalOrderId={record.internalOrderId}
          claim={claim}
          limits={limits}
          channel={channel}
          hint={filesHint}
        />
      ) : null}
      {claim && !record.closed && (
        <div className="bm-decision">
          <p className="bm-small">{interpolate(copy.claimDecision, { channel })}</p>
          {record.channelUrl && (
            <a className="bm-out" href={record.channelUrl} target="_blank" rel="noreferrer">
              {interpolate(copy.claimDecisionLink, { channel })}
              <span aria-hidden="true"> ↗</span>
            </a>
          )}
        </div>
      )}
    </>
  );
}

export function threadBadge(thread: BuyerThread, copy: Copy): ReactNode {
  if (thread.kind === 'claim') {
    return thread.closed ? (
      <StatusBadge tone="neutral" withDot>
        {copy.badgeClaimClosed}
      </StatusBadge>
    ) : (
      <StatusBadge tone="warning" withDot>
        {copy.badgeClaimOpen}
      </StatusBadge>
    );
  }
  return thread.unread ? (
    <StatusBadge tone="info" withDot>
      {copy.badgeNew}
    </StatusBadge>
  ) : undefined;
}

function pickThread(threads: BuyerThread[]): BuyerThread | null {
  return (
    threads.find((t) => t.kind === 'claim' && !t.closed) ??
    threads.find((t) => t.unread) ??
    threads[0] ??
    null
  );
}

export interface BuyerContactCardProps {
  internalOrderId: string;
  /** The order's channel, resolved by the page (e.g. "Allegro"). */
  channelLabel: string;
  /** The order number the buyer knows; null where the channel gives none. */
  orderNumber: string | null;
}

export function BuyerContactCard({
  internalOrderId,
  channelLabel,
  orderNumber,
}: BuyerContactCardProps): ReactElement | null {
  const copy = useCopy();
  const format = useFormat();
  const query = useOrderBuyerContactQuery(internalOrderId);
  const [chosen, setChosen] = useState<string | null>(null);
  const contact = query.data;
  const threads = useMemo(() => contact?.threads ?? [], [contact]);
  const channel = channelLabel;

  if (query.isPending) {
    return (
      <section className="bm-contact bm-contact--fixed" data-testid="contact-card" aria-busy="true">
        <div className="bm-contact__head">
          <h3 className="bm-contact__title">{copy.title}</h3>
        </div>
        <Skeleton />
      </section>
    );
  }
  // An order OpenLinker does not know has no contact to show, same as an unknown channel.
  if (query.error instanceof ApiError && query.error.code === 'BUYER_MESSAGE_ORDER_NOT_FOUND') {
    return null;
  }
  if (query.isError) {
    return (
      <section className="bm-contact" data-testid="contact-card">
        <div className="bm-contact__head">
          <h3 className="bm-contact__title">{copy.title}</h3>
        </div>
        <div className="bm-contact__err">
          <p className="bm-error">{interpolate(copy.loadFailed, { channel })}</p>
          <Button tone="secondary" className="button--sm" onClick={() => void query.refetch()}>
            {copy.retry}
          </Button>
        </div>
      </section>
    );
  }
  if (!contact?.capabilities) return null;
  const caps = contact.capabilities;

  if (caps.readsThreads && caps.accessMissing) {
    return (
      <section className="bm-contact" data-testid="contact-card">
        <Head
          caps={caps}
          channel={channel}
          url={null}
          badge={
            <StatusBadge tone="warning" withDot>
              {copy.reauthBadge}
            </StatusBadge>
          }
        />
        <p className="bm-contact__lead">
          {interpolate(copy.reauthTitle, { channel, account: caps.connectionName })}
        </p>
        <p className="bm-quiet bm-small">{copy.reauthBody}</p>
        <div>
          <Link
            className="button button--primary button--sm"
            to={`/connections/${caps.connectionId}`}
          >
            {copy.reauthAction}
          </Link>
        </div>
      </section>
    );
  }

  if (caps.readsThreads) {
    const thread = threads.find((t) => t.id === chosen) ?? pickThread(threads);
    return (
      <section
        className={`bm-contact${thread?.unread && !thread.closed ? ' bm-contact--unread' : ''}`}
        data-testid="contact-card"
      >
        <Head
          caps={caps}
          channel={channel}
          url={thread?.channelUrl ?? null}
          badge={thread ? threadBadge(thread, copy) : undefined}
        />
        {threads.length > 1 && (
          <Select
            aria-label={copy.title}
            value={thread?.id ?? ''}
            onChange={(e) => setChosen(e.target.value)}
          >
            {threads.map((t) => (
              <option key={t.id} value={t.id}>
                {(t.subject ?? copy.title) +
                  (t.lastMessageAt ? ` · ${format.dateTime(t.lastMessageAt)}` : '')}
              </option>
            ))}
          </Select>
        )}
        {thread ? (
          // The card picks a thread by itself, so showing it is not opening it. A click
          // or focus in the conversation is, and it also pins that thread.
          <div
            key={thread.id}
            className="bm-stack"
            onClickCapture={() => setChosen(thread.id)}
            onFocusCapture={() => setChosen(thread.id)}
          >
            <BuyerThreadPanel
              thread={thread}
              caps={caps}
              channel={channel}
              openedByOperator={thread.id === chosen}
            />
          </div>
        ) : (
          <p className="bm-quiet bm-small">{copy.noThreads}</p>
        )}
      </section>
    );
  }

  const quiet = caps.reply === 'none';
  return (
    <section
      className={`bm-contact${quiet ? ' bm-contact--quiet' : ''}`}
      data-testid="contact-card"
    >
      <Head caps={caps} channel={channel} url={null} />
      {caps.reply === 'message-types' ? (
        <>
          <p className="bm-limit">
            {interpolate(copy.messagesElsewhere, {
              channel,
              panel: caps.messagesPanelName ?? channel,
            })}
          </p>
          {contact.failedParts.includes('messageTypes') ? (
            <p className="bm-error">{interpolate(copy.loadFailed, { channel })}</p>
          ) : (
            <MessageTypeForm
              internalOrderId={contact.internalOrderId}
              types={contact.messageTypes ?? []}
              channel={channel}
              panel={caps.messagesPanelName ?? channel}
            />
          )}
        </>
      ) : caps.reply === 'customer-note' ? (
        <>
          <p className="bm-limit">
            {interpolate(
              contact.customerNotes?.mode === 'replace' ? copy.notesLimit : copy.customerNoteLimit,
              {
                channel,
              }
            )}
          </p>
          {contact.failedParts.includes('customerNotes') ? (
            <p className="bm-error">{interpolate(copy.loadFailed, { channel })}</p>
          ) : (
            <CustomerNoteForm
              key={contact.customerNotes?.notes[0]?.text ?? ''}
              internalOrderId={contact.internalOrderId}
              notes={contact.customerNotes}
              channel={channel}
            />
          )}
        </>
      ) : caps.reply === 'email' ? (
        contact.email ? (
          <OrderEmailPanel
            internalOrderId={contact.internalOrderId}
            connectionId={caps.connectionId}
            email={contact.email}
            channel={channel}
            orderNumber={orderNumber}
          />
        ) : (
          <div className="bm-contact__err">
            <p className="bm-error">{copy.emailLoadFailed}</p>
            <Button tone="secondary" className="button--sm" onClick={() => void query.refetch()}>
              {copy.retry}
            </Button>
          </div>
        )
      ) : (
        <p className="bm-limit">{interpolate(copy.noMessagesChannel, { channel })}</p>
      )}
      {(contact.returnComments ?? []).map((c, i) => (
        <div key={`${c.createdAt ?? ''}-${i}`} className="bm-quote">
          <span className="bm-eyebrow">
            {c.text !== '' ? copy.returnComment : copy.returnFiled}
            {c.reason ? ` · ${(copy.returnReasons as Record<string, string>)[c.reason] ?? c.reason}` : ''}
          </span>
          {c.text !== '' && <p lang="und">{c.text}</p>}
          {c.createdAt && <span className="bm-quiet bm-small tabular">{format.dateTime(c.createdAt)}</span>}
        </div>
      ))}
    </section>
  );
}

/** The inbox's right pane: one thread with its channel head, and where it belongs. */
export function BuyerThreadCard({
  thread,
  caps,
  channel,
  orderLabel,
  openedByOperator,
}: {
  thread: BuyerThread;
  caps: BuyerContactCapabilities;
  channel: string;
  /** The order number to link to, when the thread belongs to an order OpenLinker knows. */
  orderLabel: string | null;
  openedByOperator: boolean;
}): ReactElement {
  const copy = useCopy();
  return (
    <section
      className={`bm-contact${thread.unread && !thread.closed ? ' bm-contact--unread' : ''}`}
      data-testid="contact-card"
    >
      <Head
        caps={caps}
        channel={channel}
        url={thread.channelUrl}
        badge={threadBadge(thread, copy)}
      />
      {thread.offerTitle && !thread.internalOrderId ? (
        <p className="bm-small">
          <span className="bm-quiet">{copy.preSale}</span> {thread.offerTitle}
        </p>
      ) : thread.internalOrderId ? (
        <Link className="bm-out" to={`/orders/${encodeURIComponent(thread.internalOrderId)}`}>
          {interpolate(copy.orderLink, { number: orderLabel ?? thread.externalOrderId ?? '' })}
        </Link>
      ) : null}
      {caps.accessMissing ? (
        <p className="bm-limit">
          {interpolate(copy.reauthTitle, { channel, account: caps.connectionName })}
        </p>
      ) : (
        <BuyerThreadPanel
          key={thread.id}
          thread={thread}
          caps={caps}
          channel={channel}
          openedByOperator={openedByOperator}
        />
      )}
    </section>
  );
}
