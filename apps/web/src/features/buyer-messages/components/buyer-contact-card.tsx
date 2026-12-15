/**
 * BuyerContactCard (#3609, mockup "Kontakt z kupującym")
 *
 * One card that shows what THIS order's channel lets the operator do: a full
 * conversation with replies and files, a message type from the channel's list,
 * a note for the buyer, or only what the channel left on the order. Every branch
 * reads the channel's capabilities from the API, never a platform name, so a
 * channel that gains messages later only changes its adapter.
 *
 * The same thread view renders in the inbox's right pane (`BuyerThreadPanel`).
 * Copy says only what the channel's API does, never what the buyer sees.
 *
 * @module apps/web/src/features/buyer-messages/components
 */
import { useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button, Select, StatusBadge, Textarea } from '@openlinker/ui';

import { ApiError } from '../../../shared/api/api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import { useDemoMode } from '../../system';
import type {
  BuyerContactCapabilities,
  BuyerMessage,
  BuyerReplyLimits,
  BuyerThread,
  OrderBuyerContact,
} from '../api/buyer-messages.types';
import {
  useCheckBuyerMessagesMutation,
  useReplyToBuyerMutation,
  useSendOrderMessageTypeMutation,
  useWriteCustomerNoteMutation,
} from '../hooks/use-buyer-message-mutations';
import { useOpenBuyerThreadQuery } from '../hooks/use-open-buyer-thread-query';
import { useOrderBuyerContactQuery } from '../hooks/use-order-buyer-contact-query';
import { describeFileTypes, findFileProblem, formatBytes } from '../lib/reply-files';

type Copy = ReturnType<typeof useMessages<'buyer-messages'>>['contact'];

function useCopy(): Copy {
  return useMessages('buyer-messages').contact;
}

function useCanWrite(): { canWrite: boolean; visible: boolean } {
  const demoMode = useDemoMode();
  return useWriteAccess('orders:write', demoMode);
}

function FileGlyph(): ReactElement {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 1h4l2 2v8H3z" fill="none" stroke="currentColor" />
    </svg>
  );
}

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
        {m.author === 'buyer' ? copy.buyer : pending ? copy.sending : copy.seller}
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

function Composer({
  threadId,
  internalOrderId,
  claim,
  limits,
  channel,
  hint,
}: {
  threadId: string;
  internalOrderId: string | null;
  claim: boolean;
  limits: BuyerReplyLimits;
  channel: string;
  hint: ReactNode;
}): ReactElement {
  const copy = useCopy();
  const { canWrite } = useCanWrite();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const reply = useReplyToBuyerMutation(threadId, internalOrderId);
  const fileProblem = findFileProblem(files, limits.attachments);
  const locked = !canWrite || reply.isPending;

  const send = (): void => {
    reply.mutate(
      { text: text.trim(), files },
      {
        onSuccess: () => {
          setText('');
          setFiles([]);
        },
      }
    );
  };

  let foot: ReactNode;
  if (reply.isError) {
    const err = reply.error;
    foot = (
      <p className="bm-error" role="alert">
        {err instanceof ApiError && err.code === 'BUYER_MESSAGE_REFUSED' && err.providerMessage
          ? interpolate(copy.refused, { channel, reason: err.providerMessage })
          : copy.sendFailed}
      </p>
    );
  } else if (fileProblem && limits.attachments) {
    foot = (
      <p className="bm-error" role="alert">
        {fileProblem.kind === 'too-many'
          ? interpolate(copy.tooManyFiles, { count: String(limits.attachments.maxCount) })
          : interpolate(copy.fileRejected, {
              channel,
              file: fileProblem.file,
              types: describeFileTypes(limits.attachments.mimeTypes),
              size: formatBytes(limits.attachments.maxBytes),
            })}
      </p>
    );
  } else if (reply.data?.buyerEmailed === false && text === '' && files.length === 0) {
    foot = (
      <p className="bm-warning" role="status">
        {interpolate(copy.buyerNotEmailed, { channel })}
      </p>
    );
  } else if (!canWrite) {
    foot = <p className="bm-quiet bm-small">{copy.viewer}</p>;
  } else {
    foot = <p className="bm-quiet bm-small">{hint}</p>;
  }

  const id = `bm-reply-${threadId}`;
  return (
    <div className="bm-composer" data-testid="message-composer">
      <label className="bm-composer__label" htmlFor={id}>
        {claim ? copy.claimReplyLabel : copy.replyLabel}
      </label>
      <Textarea
        id={id}
        rows={3}
        value={text}
        maxLength={limits.maxTextLength}
        placeholder={copy.placeholder}
        disabled={locked}
        invalid={reply.isError}
        onChange={(e) => setText(e.target.value)}
      />
      {files.length > 0 && (
        <div className="bm-files">
          {files.map((f, i) => (
            <span
              key={`${f.name}-${i}`}
              className={`bm-file${fileProblem?.kind === 'rejected' && fileProblem.file === f.name ? ' bm-file--bad' : ''}`}
            >
              <FileGlyph /> {f.name} <span className="bm-quiet">{formatBytes(f.size)}</span>{' '}
              <button
                type="button"
                className="bm-linkbtn"
                disabled={locked}
                onClick={() => setFiles((all) => all.filter((_, j) => j !== i))}
              >
                {copy.removeFile}
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="bm-composer__row">
        {limits.attachments ? (
          <>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              accept={limits.attachments.mimeTypes.join(',')}
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                setFiles((all) => [...all, ...picked]);
                e.target.value = '';
              }}
            />
            <Button
              tone="ghost"
              className="button--sm"
              disabled={locked}
              onClick={() => fileInput.current?.click()}
            >
              {copy.addFile}
            </Button>
          </>
        ) : (
          <span className="bm-quiet bm-small">{copy.noFiles}</span>
        )}
        <span className="bm-quiet bm-small tabular bm-composer__count">
          {text.length} / {limits.maxTextLength}
        </span>
        <Button
          tone="primary"
          className="button--sm"
          disabled={locked || text.trim() === '' || fileProblem !== null}
          onClick={send}
        >
          {reply.isPending ? copy.sending : copy.send}
        </Button>
      </div>
      <div className="bm-composer__foot">{foot}</div>
    </div>
  );
}

/** One opened thread: messages fetched from the channel, then the reply box. */
export function BuyerThreadPanel({
  thread,
  caps,
  channel,
}: {
  thread: BuyerThread;
  caps: BuyerContactCapabilities;
  channel: string;
}): ReactElement {
  const copy = useCopy();
  const format = useFormat();
  const opened = useOpenBuyerThreadQuery(thread.id);
  const claim = thread.kind === 'claim';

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
        <Composer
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

function MessageTypes({
  contact,
  channel,
  panel,
}: {
  contact: OrderBuyerContact;
  channel: string;
  /** Where the channel keeps the messages it does not pass on. */
  panel: string;
}): ReactElement {
  const copy = useCopy();
  const { canWrite } = useCanWrite();
  const [typeId, setTypeId] = useState('');
  const [text, setText] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const send = useSendOrderMessageTypeMutation(contact.internalOrderId);
  const types = contact.messageTypes ?? [];
  const t = types.find((x) => x.id === typeId);
  // OpenLinker sends no files to the channel, so a type that needs one is sent in the channel's panel.
  const needsFile = (t?.files?.minCount ?? 0) > 0;
  const ready = Boolean(t) && !needsFile && (!t?.needsCoverageDates || (start !== '' && end !== ''));
  const typeName = (id: string): string => (copy.messageTypeNames as Record<string, string>)[id] ?? id;
  if (types.length === 0)
    return <p className="bm-quiet bm-small">{interpolate(copy.noMessageTypes, { channel })}</p>;
  return (
    <div className="bm-composer" data-testid="message-composer">
      <label className="bm-composer__label" htmlFor="bm-type">
        {copy.messageTypeLabel}
      </label>
      <Select
        id="bm-type"
        value={typeId}
        disabled={!canWrite}
        onChange={(e) => setTypeId(e.target.value)}
      >
        <option value="">{interpolate(copy.messageTypePlaceholder, { channel })}</option>
        {types.map((x) => (
          <option key={x.id} value={x.id}>
            {typeName(x.id)}
          </option>
        ))}
      </Select>
      <div className="bm-type-slot">
        {t?.text && (
          <Textarea
            rows={3}
            maxLength={t.text.maxLength}
            value={text}
            disabled={!canWrite}
            placeholder={copy.messageTypeText}
            aria-label={copy.messageTypeText}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        {t?.needsCoverageDates && (
          <div className="bm-composer__row">
            <label className="bm-small">
              {copy.coverageStart}{' '}
              <input
                type="date"
                value={start}
                disabled={!canWrite}
                onChange={(e) => setStart(e.target.value)}
              />
            </label>
            <label className="bm-small">
              {copy.coverageEnd}{' '}
              <input
                type="date"
                value={end}
                disabled={!canWrite}
                onChange={(e) => setEnd(e.target.value)}
              />
            </label>
          </div>
        )}
        {needsFile && (
          <p className="bm-quiet bm-small">{interpolate(copy.messageTypeNeedsFile, { panel })}</p>
        )}
        {!t && (
          <p className="bm-quiet bm-small">{interpolate(copy.messageTypeHint, { channel })}</p>
        )}
      </div>
      <div className="bm-composer__row">
        <span className="bm-composer__count" />
        <Button
          tone="primary"
          className="button--sm"
          disabled={!ready || !canWrite || send.isPending}
          onClick={() =>
            send.mutate({
              typeId,
              text: text.trim() || null,
              files: [],
              coverage: t?.needsCoverageDates ? { startDate: start, endDate: end } : null,
            })
          }
        >
          {send.isPending ? copy.sending : interpolate(copy.sendVia, { channel })}
        </Button>
      </div>
      <div className="bm-composer__foot">
        {send.isError ? (
          <p className="bm-error" role="alert">
            {send.error instanceof ApiError && send.error.providerMessage
              ? interpolate(copy.refused, { channel, reason: send.error.providerMessage })
              : copy.sendFailed}
          </p>
        ) : send.isSuccess ? (
          <p className="bm-quiet bm-small">{interpolate(copy.messageTypeSent, { channel })}</p>
        ) : !canWrite ? (
          <p className="bm-quiet bm-small">{copy.viewer}</p>
        ) : null}
      </div>
    </div>
  );
}

function CustomerNote({
  contact,
  channel,
}: {
  contact: OrderBuyerContact;
  channel: string;
}): ReactElement {
  const copy = useCopy();
  const format = useFormat();
  const { canWrite } = useCanWrite();
  const notes = contact.customerNotes;
  const replace = notes?.mode === 'replace';
  const current = replace ? notes?.notes[0]?.text ?? '' : '';
  const [text, setText] = useState(current);
  const save = useWriteCustomerNoteMutation(contact.internalOrderId);
  const dirty = replace ? text !== current : text.trim() !== '';
  return (
    <>
      {!replace && notes && notes.notes.length > 0 && (
        <ul className="bm-sent">
          {notes.notes.map((n, i) => (
            <li key={`${n.createdAt ?? ''}-${i}`}>
              <span lang="und">{n.text}</span>
              {n.createdAt && (
                <span className="bm-quiet bm-small tabular">
                  {interpolate(copy.savedAt, { date: format.dateTime(n.createdAt) })}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="bm-composer" data-testid="message-composer">
        <label className="bm-composer__label" htmlFor="bm-note">
          {replace ? copy.publicNoteLabel : copy.customerNoteLabel}
        </label>
        <Textarea
          id="bm-note"
          rows={replace ? 2 : 3}
          value={text}
          maxLength={5000}
          disabled={!canWrite || save.isPending}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="bm-composer__row">
          <span className="bm-quiet bm-small">
            {interpolate(replace ? copy.publicNoteHint : copy.customerNoteHint, { channel })}
          </span>
          <span className="bm-composer__count" />
          <Button
            tone={replace ? 'secondary' : 'primary'}
            className="button--sm"
            disabled={!canWrite || !dirty || save.isPending}
            onClick={() =>
              save.mutate(text.trim(), { onSuccess: () => (replace ? undefined : setText('')) })
            }
          >
            {replace ? interpolate(copy.saveInChannel, { channel }) : copy.saveNote}
          </Button>
        </div>
        <div className="bm-composer__foot">
          {save.isError ? (
            <p className="bm-error" role="alert">
              {interpolate(copy.saveFailed, { channel })}
            </p>
          ) : save.isSuccess ? (
            <p className="bm-quiet bm-small">{interpolate(copy.saved, { channel })}</p>
          ) : !canWrite ? (
            <p className="bm-quiet bm-small">{copy.viewer}</p>
          ) : null}
        </div>
      </div>
      {replace && notes?.privateNote && (
        <div className="bm-quote">
          <span className="bm-eyebrow">{copy.privateNote}</span>
          <p>{notes.privateNote}</p>
          <span className="bm-quiet bm-small">{copy.readOnly}</span>
        </div>
      )}
    </>
  );
}

export interface BuyerContactCardProps {
  internalOrderId: string;
  /** The order's channel, resolved by the page (e.g. "Allegro"). */
  channelLabel: string;
}

export function BuyerContactCard({
  internalOrderId,
  channelLabel,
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
          <BuyerThreadPanel key={thread.id} thread={thread} caps={caps} channel={channel} />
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
            <MessageTypes contact={contact} channel={channel} panel={caps.messagesPanelName ?? channel} />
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
            <CustomerNote
              key={contact.customerNotes?.notes[0]?.text ?? ''}
              contact={contact}
              channel={channel}
            />
          )}
        </>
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
}: {
  thread: BuyerThread;
  caps: BuyerContactCapabilities;
  channel: string;
  /** The order number to link to, when the thread belongs to an order OpenLinker knows. */
  orderLabel: string | null;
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
        <BuyerThreadPanel key={thread.id} thread={thread} caps={caps} channel={channel} />
      )}
    </section>
  );
}
