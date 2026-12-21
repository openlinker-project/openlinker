/**
 * Allegro Buyer Messaging (#3608)
 *
 * Message Center threads (`/messaging/threads`, public.v1) and claims and
 * disputes (`/sale/issues`, beta.v1), behind the neutral `BuyerThreadReader`
 * and `BuyerMessageSender` capabilities. Field names follow
 * developer.allegro.pl/swagger.yaml as fetched on 2026-12-14.
 *
 * Two thread families, one id space for core: a claim's external id is
 * prefixed `issue:` so `getBuyerThread` knows which API to call without a
 * second column.
 *
 * Change detection: the thread list carries `lastMessageDateTime` and is
 * newest-first, so a sweep stops at the first thread older than `since`. Each
 * changed thread costs one extra read (its latest message) to learn the order,
 * the author and the preview; an unchanged thread costs nothing.
 *
 * A 403 means the app has no `allegro:api:messaging` / `allegro:api:disputes`
 * scope for this seller: raised as `BuyerMessagesAccessMissingError`, never as
 * an expired sign-in (D24). Any other 4xx on a reply is the channel refusing
 * it, carried verbatim.
 *
 * @module libs/integrations/allegro/src/infrastructure/adapters
 */
import {
  BuyerMessageRefusedError,
  BuyerMessagesAccessMissingError,
  type BuyerReplyCommand,
  type BuyerReplyFile,
  type BuyerReplyLimits,
  type BuyerReplyResult,
  type BuyerThreadContents,
  type BuyerThreadFeedInput,
  type BuyerThreadFeedOutput,
  type BuyerThreadKind,
  type BuyerThreadRef,
  type IncomingBuyerMessage,
  type IncomingBuyerThread,
} from '@openlinker/core/buyer-messages';

import { AllegroApiException } from '../../domain/exceptions/allegro-api.exception';
import { getAllegroSalesCenterOrderUrl } from '../http/allegro-hosts';
import type { IAllegroHttpClient } from '../http/allegro-http-client.interface';

const PUBLIC_V1 = 'application/vnd.allegro.public.v1+json';
const BETA_V1 = 'application/vnd.allegro.beta.v1+json';
const ISSUE_PREFIX = 'issue:';
const PAGE = 20;
/** First sweep with no watermark looks this far back. */
const FIRST_SWEEP_DAYS = 30;
const PREVIEW = 160;

const ATTACHMENT_TYPES = ['application/pdf', 'image/png', 'image/gif', 'image/bmp', 'image/tiff', 'image/jpeg'];
const CONVERSATION_LIMITS: BuyerReplyLimits = {
  maxTextLength: 2000,
  attachments: { maxCount: 5, maxBytes: 5 * 1024 * 1024, mimeTypes: ATTACHMENT_TYPES },
};
const CLAIM_LIMITS: BuyerReplyLimits = {
  maxTextLength: 20000,
  attachments: { maxCount: 5, maxBytes: 2 * 1024 * 1024, mimeTypes: ATTACHMENT_TYPES },
};
const CLOSED_ISSUE_STATUSES = ['DISPUTE_CLOSED', 'CLAIM_ACCEPTED', 'CLAIM_REJECTED'];

interface AllegroThread {
  id: string;
  read: boolean;
  lastMessageDateTime?: string;
  interlocutor?: { login: string };
}
interface AllegroMessage {
  id: string;
  createdAt: string;
  text: string;
  subject?: string;
  type: 'ASK_QUESTION' | 'MAIL' | 'MESSAGE_CENTER';
  author: { login: string; isInterlocutor: boolean };
  relatesTo: { offer?: { id: string }; order?: { id: string } };
  attachments: Array<{ fileName: string; mimeType?: string; url?: string; status: string }>;
}
interface AllegroIssue {
  id: string;
  type?: 'DISPUTE' | 'CLAIM';
  subject?: string;
  openedDate?: string;
  decisionDueDate?: string;
  buyer?: { login?: string };
  checkoutForm?: { id?: string };
  currentState?: { status?: string; chatActive?: boolean; statusDueDate?: string };
  chat?: { lastMessage?: { createdAt?: string } };
}
interface AllegroIssueMessage {
  id: string;
  text?: string;
  createdAt?: string;
  author?: { login?: string; role?: string };
  attachments?: Array<{ fileName?: string; url?: string }>;
}

/** Cursor across one sweep: which family and which offset come next. */
interface SweepCursor {
  family: 'threads' | 'issues';
  offset: number;
}

export class AllegroBuyerMessaging {
  constructor(
    private readonly connectionId: string,
    private readonly http: IAllegroHttpClient,
    private readonly environment: string
  ) {}

  async listBuyerThreads(input: BuyerThreadFeedInput): Promise<BuyerThreadFeedOutput> {
    const cursor = this.readCursor(input.fromCursor);
    const since = input.since ? Date.parse(input.since) : Date.now() - FIRST_SWEEP_DAYS * 86_400_000;
    return this.guard(async () =>
      cursor.family === 'threads' ? this.threadPage(cursor.offset, since) : this.issuePage(cursor.offset, since)
    );
  }

  async getBuyerThread(ref: BuyerThreadRef): Promise<BuyerThreadContents> {
    return this.guard(async () => {
      if (ref.externalThreadId.startsWith(ISSUE_PREFIX)) {
        const id = ref.externalThreadId.slice(ISSUE_PREFIX.length);
        const [issue, chat] = await Promise.all([
          this.http.get<AllegroIssue>(`/sale/issues/${encodeURIComponent(id)}`, { headers: { Accept: BETA_V1 } }),
          this.http.get<{ chat?: AllegroIssueMessage[] }>(`/sale/issues/${encodeURIComponent(id)}/chat`, {
            headers: { Accept: BETA_V1 },
            queryParams: { limit: 100 },
          }),
        ]);
        const messages = (chat.data.chat ?? []).map((m) => this.issueMessage(m));
        messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        return { thread: this.issueThread(issue.data, messages.at(-1) ?? null), messages };
      }
      const id = encodeURIComponent(ref.externalThreadId);
      const [thread, list] = await Promise.all([
        this.http.get<AllegroThread>(`/messaging/threads/${id}`, { headers: { Accept: PUBLIC_V1 } }),
        this.http.get<{ messages: AllegroMessage[] }>(`/messaging/threads/${id}/messages`, {
          headers: { Accept: PUBLIC_V1 },
          queryParams: { limit: 20 },
        }),
      ]);
      const raw = [...list.data.messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return { thread: this.messageThread(thread.data, raw.at(-1) ?? null, raw[0] ?? null), messages: raw.map((m) => this.message(m)) };
    });
  }

  async markBuyerThreadRead(ref: BuyerThreadRef): Promise<void> {
    // Claims have no read flag in the API.
    if (ref.externalThreadId.startsWith(ISSUE_PREFIX)) return;
    await this.guard(() =>
      this.http.put(`/messaging/threads/${encodeURIComponent(ref.externalThreadId)}/read`, { read: true }, {
        headers: { Accept: PUBLIC_V1, 'Content-Type': PUBLIC_V1 },
      })
    );
  }

  buyerReplyLimits(kind: BuyerThreadKind): BuyerReplyLimits {
    return kind === 'claim' ? CLAIM_LIMITS : CONVERSATION_LIMITS;
  }

  async replyToBuyer(command: BuyerReplyCommand): Promise<BuyerReplyResult> {
    const limits = this.buyerReplyLimits(command.kind);
    if (command.text.length > limits.maxTextLength) {
      throw new BuyerMessageRefusedError('text-too-long');
    }
    return this.guard(
      async () => {
        if (command.externalThreadId.startsWith(ISSUE_PREFIX)) {
          const id = command.externalThreadId.slice(ISSUE_PREFIX.length);
          const attachments = await this.upload(command.files, '/sale/issues/attachments', 'fileName', BETA_V1);
          const res = await this.http.post<AllegroIssueMessage>(
            `/sale/issues/${encodeURIComponent(id)}/message`,
            { text: command.text, type: 'REGULAR', ...(attachments.length ? { attachments } : {}) },
            { headers: { Accept: BETA_V1, 'Content-Type': BETA_V1 } }
          );
          return { externalMessageId: res.data?.id ?? null, sentAt: res.data?.createdAt ?? null };
        }
        const attachments = await this.upload(command.files, '/messaging/message-attachments', 'filename', PUBLIC_V1);
        const res = await this.http.post<AllegroMessage>(
          `/messaging/threads/${encodeURIComponent(command.externalThreadId)}/messages`,
          { text: command.text, ...(attachments.length ? { attachments } : {}) },
          { headers: { Accept: PUBLIC_V1, 'Content-Type': PUBLIC_V1 } }
        );
        return { externalMessageId: res.data?.id ?? null, sentAt: res.data?.createdAt ?? null };
      },
      { refusalIsChannelReason: true }
    );
  }

  private async threadPage(offset: number, since: number): Promise<BuyerThreadFeedOutput> {
    const res = await this.http.get<{ threads: AllegroThread[] }>('/messaging/threads', {
      headers: { Accept: PUBLIC_V1 },
      queryParams: { limit: PAGE, offset },
    });
    const threads: IncomingBuyerThread[] = [];
    let reachedOld = false;
    for (const t of res.data.threads ?? []) {
      const at = t.lastMessageDateTime ? Date.parse(t.lastMessageDateTime) : 0;
      if (at && at < since) {
        reachedOld = true;
        break;
      }
      const latest = await this.http.get<{ messages: AllegroMessage[] }>(
        `/messaging/threads/${encodeURIComponent(t.id)}/messages`,
        { headers: { Accept: PUBLIC_V1 }, queryParams: { limit: 1 } }
      );
      const last = latest.data.messages?.[0] ?? null;
      threads.push(this.messageThread(t, last, last));
    }
    const more = !reachedOld && (res.data.threads?.length ?? 0) === PAGE;
    return {
      threads,
      nextCursor: JSON.stringify(more ? { family: 'threads', offset: offset + PAGE } : { family: 'issues', offset: 0 }),
    };
  }

  private async issuePage(offset: number, since: number): Promise<BuyerThreadFeedOutput> {
    const limit = 50;
    const res = await this.http.get<{ issues?: AllegroIssue[] }>('/sale/issues', {
      headers: { Accept: BETA_V1 },
      queryParams: { limit, offset },
    });
    const issues = res.data.issues ?? [];
    const changed = issues.filter((i) => {
      const at = Date.parse(i.chat?.lastMessage?.createdAt ?? i.openedDate ?? '');
      return Number.isNaN(at) || at >= since;
    });
    return {
      threads: changed.map((i) => this.issueThread(i, null)),
      nextCursor: issues.length === limit ? JSON.stringify({ family: 'issues', offset: offset + limit }) : null,
    };
  }

  private messageThread(t: AllegroThread, last: AllegroMessage | null, first: AllegroMessage | null): IncomingBuyerThread {
    const offerId = last?.relatesTo?.offer?.id ?? first?.relatesTo?.offer?.id ?? null;
    const orderId = last?.relatesTo?.order?.id ?? first?.relatesTo?.order?.id ?? null;
    return {
      externalThreadId: t.id,
      kind: 'conversation',
      externalOrderId: orderId,
      // A question with no order is a pre-sale question about an offer.
      offer: !orderId && offerId ? { externalOfferId: offerId, title: null } : null,
      subject: first?.subject ?? last?.subject ?? null,
      buyerLabel: t.interlocutor?.login ?? null,
      lastMessageAt: t.lastMessageDateTime ?? last?.createdAt ?? null,
      lastMessageAuthor: last ? (last.author.isInterlocutor ? 'buyer' : 'seller') : null,
      lastMessagePreview: last?.text ? last.text.slice(0, PREVIEW) : null,
      unreadAtSource: !t.read,
      claimStatus: null,
      claimReplyDeadlineAt: null,
      closed: false,
      // The order page in the sales center is the one deep link verified in this repo (#1713).
      channelUrl: orderId ? getAllegroSalesCenterOrderUrl(this.environment, orderId) : null,
    };
  }

  private issueThread(i: AllegroIssue, last: IncomingBuyerMessage | null): IncomingBuyerThread {
    const status = i.currentState?.status ?? null;
    return {
      externalThreadId: `${ISSUE_PREFIX}${i.id}`,
      kind: 'claim',
      externalOrderId: i.checkoutForm?.id ?? null,
      offer: null,
      subject: i.subject ?? null,
      buyerLabel: i.buyer?.login ?? null,
      lastMessageAt: last?.createdAt ?? i.chat?.lastMessage?.createdAt ?? i.openedDate ?? null,
      lastMessageAuthor: last?.author ?? null,
      lastMessagePreview: last?.text ? last.text.slice(0, PREVIEW) : null,
      // The issue list carries no read flag; an open claim with a decision pending counts as unread until opened.
      unreadAtSource: !!status && !CLOSED_ISSUE_STATUSES.includes(status),
      claimStatus: status,
      claimReplyDeadlineAt: i.currentState?.statusDueDate ?? i.decisionDueDate ?? null,
      closed: (!!status && CLOSED_ISSUE_STATUSES.includes(status)) || i.currentState?.chatActive === false,
      channelUrl: i.checkoutForm?.id ? getAllegroSalesCenterOrderUrl(this.environment, i.checkoutForm.id) : null,
    };
  }

  private message(m: AllegroMessage): IncomingBuyerMessage {
    return {
      externalMessageId: m.id,
      author: m.author.isInterlocutor ? 'buyer' : 'seller',
      text: m.text,
      createdAt: m.createdAt,
      attachments: (m.attachments ?? []).map((a) => ({
        externalId: a.url ?? null,
        fileName: a.fileName,
        sizeBytes: null,
        mimeType: a.mimeType ?? null,
      })),
    };
  }

  private issueMessage(m: AllegroIssueMessage): IncomingBuyerMessage {
    return {
      externalMessageId: m.id,
      // Allegro writes its own notes into the claim chat (deadlines, the problem
      // summary); those are neither party (#4624 live run).
      author: m.author?.role === 'BUYER' ? 'buyer' : m.author?.role === 'SELLER' ? 'seller' : 'system',
      text: m.text ?? '',
      createdAt: m.createdAt ?? '',
      attachments: (m.attachments ?? []).map((a) => ({
        externalId: a.url ?? null,
        fileName: a.fileName ?? 'plik',
        sizeBytes: null,
        mimeType: null,
      })),
    };
  }

  /** Declare, then upload, each file; returns the attachment ids to send. */
  private async upload(
    files: BuyerReplyFile[],
    path: string,
    nameField: 'filename' | 'fileName',
    media: string
  ): Promise<Array<{ id: string }>> {
    const ids: Array<{ id: string }> = [];
    for (const f of files) {
      const declared = await this.http.post<{ id: string }>(
        path,
        { [nameField]: f.fileName, size: f.content.byteLength },
        { headers: { Accept: media, 'Content-Type': media } }
      );
      await this.http.putBinary(`${path}/${encodeURIComponent(declared.data.id)}`, f.mimeType, f.content, {
        headers: { Accept: media },
      });
      ids.push({ id: declared.data.id });
    }
    return ids;
  }

  private readCursor(raw: string | null): SweepCursor {
    if (!raw) return { family: 'threads', offset: 0 };
    try {
      const c = JSON.parse(raw) as Partial<SweepCursor>;
      if ((c.family === 'threads' || c.family === 'issues') && typeof c.offset === 'number') {
        return { family: c.family, offset: c.offset };
      }
    } catch {
      // fall through: an unreadable cursor starts the sweep again
    }
    return { family: 'threads', offset: 0 };
  }

  private async guard<T>(run: () => Promise<T>, opts: { refusalIsChannelReason?: boolean } = {}): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof AllegroApiException && error.statusCode === 403) {
        throw new BuyerMessagesAccessMissingError(this.connectionId, error.allegroErrors?.[0]?.message);
      }
      if (
        opts.refusalIsChannelReason &&
        error instanceof AllegroApiException &&
        error.statusCode !== undefined &&
        error.statusCode >= 400 &&
        error.statusCode < 500
      ) {
        const e = error.allegroErrors?.[0];
        throw new BuyerMessageRefusedError('channel-refused', e?.userMessage || e?.message || error.message);
      }
      throw error;
    }
  }
}
