/**
 * Buyer Messages Service (#3608)
 *
 * Reads, lists and answers what buyers write, for every channel, through the
 * buyer-messaging sub-capabilities of the order source adapter. What a channel
 * can do is never decided here by platform name: it is whichever guards the
 * dispatched adapter passes (D25 in #3521).
 *
 * Three rules carry the design:
 * - Bodies are PII. Only thread metadata is persisted; with `OL_STORE_PII=false`
 *   the preview and the buyer label are written as NULL and bodies are fetched
 *   from the channel each time a thread is opened (D23).
 * - Unread state on the orders list is a denormalised count on `order_records`,
 *   recomputed for every order a poll, an open or a reply touched, so the list
 *   never joins this context's table and is never a health bucket (D22).
 * - A missing channel permission (Allegro scope) is remembered per connection
 *   and shown as such, distinct from an expired sign-in (D24).
 *
 * @module libs/core/src/buyer-messages/application/services
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  CORE_ENTITY_TYPE,
  ConnectionDisabledException,
  ConnectionNotFoundException,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  CapabilityNotSupportedException,
  INTEGRATIONS_SERVICE_TOKEN,
  type IIntegrationsService,
} from '@openlinker/core/integrations';
import {
  ORDER_RECORD_SERVICE_TOKEN,
  isBuyerMessageSender,
  isBuyerReturnCommentReader,
  isBuyerThreadReader,
  isOrderCustomerNoteWriter,
  isOrderEmailReachesBuyer,
  isOrderMessageTypeSender,
  readBuyerMessagesPanelName,
  type IOrderRecordService,
  type OrderRecord,
  type OrderSourcePort,
} from '@openlinker/core/orders';
import {
  SYNC_CURSORS_SERVICE_TOKEN,
  SYNC_JOB_QUEUE_TOKEN,
  type ISyncCursorsService,
  type SyncJobQueuePort,
} from '@openlinker/core/sync';
import { getEnvBoolean } from '@openlinker/shared/config';
import { Logger } from '@openlinker/shared/logging';

import {
  BUYER_MESSAGE_THREAD_REPOSITORY_TOKEN,
  ORDER_EMAIL_SERVICE_TOKEN,
} from '../../buyer-messages.tokens';
import {
  BuyerMessageActionNotOfferedError,
  BuyerMessageOrderNotFoundError,
  BuyerMessageOrderUnreachableError,
  BuyerMessageThreadNotFoundError,
  BuyerMessagesAccessMissingError,
} from '../../domain/exceptions/buyer-message-refused.error';
import { BuyerMessageThreadRepositoryPort } from '../../domain/ports/buyer-message-thread-repository.port';
import type {
  BuyerContactCapabilities,
  BuyerInboxPage,
  BuyerInboxQuery,
  BuyerPollResult,
  BuyerReplyFile,
  BuyerReplyOutcome,
  BuyerSweepState,
  BuyerThreadRecord,
  IncomingBuyerThread,
  OpenedBuyerThread,
  OrderBuyerContact,
} from '../../domain/types/buyer-message.types';
import {
  BUYER_MESSAGES_ACCESS_MISSING_KEY,
  BUYER_MESSAGES_LAST_CHECKED_KEY,
  BUYER_MESSAGES_POLL_JOB_TYPE,
  BUYER_MESSAGES_ORPHAN_AFTER_KEY,
  BUYER_MESSAGES_SWEEP_KEY,
  BUYER_MESSAGES_WATERMARK_KEY,
} from '../../domain/types/buyer-message.types';
import type { OrderEmailRecord, SendOrderEmailInput } from '../../domain/types/order-email.types';
import type { IBuyerMessagesService } from '../interfaces/buyer-messages.service.interface';
import { IOrderEmailService } from '../interfaces/order-email.service.interface';

const PREVIEW_LENGTH = 160;
const DEFAULT_MAX_PAGES = 10;
const DEFAULT_PAGE_LIMIT = 20;
const WATERMARK_OVERLAP_MS = 10 * 60_000;
/** A sweep open longer than this is dropped and restarted: its adapter cursor may no longer be valid. */
const SWEEP_MAX_AGE_MS = 24 * 60 * 60_000;
/** How many channel orders with orphan threads one poll tries to link. */
const ORPHAN_LINK_LIMIT = 50;
/** Orphan threads quiet for longer than this are not looked up again. */
const ORPHAN_LINK_WINDOW_MS = 30 * 24 * 60 * 60_000;

@Injectable()
export class BuyerMessagesService implements IBuyerMessagesService {
  private readonly logger = new Logger(BuyerMessagesService.name);

  constructor(
    @Inject(BUYER_MESSAGE_THREAD_REPOSITORY_TOKEN)
    private readonly threads: BuyerMessageThreadRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecords: IOrderRecordService,
    @Inject(SYNC_CURSORS_SERVICE_TOKEN)
    private readonly cursors: ISyncCursorsService,
    @Inject(SYNC_JOB_QUEUE_TOKEN)
    private readonly jobQueue: SyncJobQueuePort,
    @Inject(ORDER_EMAIL_SERVICE_TOKEN)
    private readonly orderEmails: IOrderEmailService
  ) {}

  async pollConnection(
    connectionId: string,
    options: { maxPages?: number; pageLimit?: number } = {}
  ): Promise<BuyerPollResult> {
    const adapter = await this.sourceAdapter(connectionId);
    if (!adapter || !isBuyerThreadReader(adapter)) {
      return { skipped: 'no-reader', threadsSeen: 0, ordersTouched: 0 };
    }
    const storePii = getEnvBoolean('OL_STORE_PII', true);
    const touched = new Set<string>();
    const threadsLinked = await this.linkOrphans(connectionId, touched);
    // A sweep can be longer than one poll (a busy shop has more changed threads
    // than `maxPages` x `pageLimit`). It keeps its `since` and resumes from its
    // saved cursor, so every poll moves forward instead of re-reading page one.
    const sweep = await this.openSweep(connectionId);
    let cursor: string | null = sweep.cursor;
    let seen = 0;
    let completed = false;
    let refreshError: unknown = null;
    try {
      for (let page = 0; page < (options.maxPages ?? DEFAULT_MAX_PAGES); page++) {
        const out = await adapter.listBuyerThreads({
          fromCursor: cursor,
          since: sweep.since,
          limit: options.pageLimit ?? DEFAULT_PAGE_LIMIT,
        });
        for (const thread of out.threads) {
          const record = await this.persist(connectionId, thread, storePii);
          if (record.internalOrderId) touched.add(record.internalOrderId);
          seen++;
        }
        cursor = out.nextCursor;
        if (!cursor) {
          completed = true;
          break;
        }
        // Saved after every page, so a failure on a later page loses no progress.
        await this.saveSweep(connectionId, { ...sweep, cursor });
      }
    } catch (error) {
      if (error instanceof BuyerMessagesAccessMissingError) {
        await this.cursors.advanceCursor(
          connectionId,
          BUYER_MESSAGES_ACCESS_MISSING_KEY,
          new Date().toISOString()
        );
        this.logger.warn(
          `Connection ${connectionId} has no access to buyer messages: ${error.message}`
        );
        return { skipped: 'access-missing', threadsSeen: seen, ordersTouched: touched.size };
      }
      throw error;
    } finally {
      // Every upsert that landed counts, even when a later page failed. A refresh
      // that fails is only logged here, so it cannot replace the sweep's error.
      for (const orderId of touched) {
        try {
          await this.refreshOrderUnread(orderId);
        } catch (error) {
          refreshError ??= error;
          this.logger.warn(
            `Unread count of order ${orderId} was not refreshed: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    }
    // The sweep went well but a count is stale: fail the job, not report it as ok.
    if (refreshError) throw refreshError;
    await this.cursors.advanceCursor(connectionId, BUYER_MESSAGES_ACCESS_MISSING_KEY, '');
    await this.cursors.advanceCursor(
      connectionId,
      BUYER_MESSAGES_LAST_CHECKED_KEY,
      new Date().toISOString()
    );
    if (completed) {
      // Only a finished sweep moves the watermark, to when the sweep STARTED
      // minus an overlap, so a message landing during it is read again next
      // time (the upsert is idempotent).
      await this.cursors.advanceCursor(
        connectionId,
        BUYER_MESSAGES_WATERMARK_KEY,
        new Date(Date.parse(sweep.startedAt) - WATERMARK_OVERLAP_MS).toISOString()
      );
      await this.cursors.advanceCursor(connectionId, BUYER_MESSAGES_SWEEP_KEY, '');
    }
    return {
      skipped: null,
      threadsSeen: seen,
      ordersTouched: touched.size,
      threadsLinked,
      sweepCompleted: completed,
    };
  }

  async requestCheck(connectionId: string): Promise<void> {
    // One check per minute per connection is plenty: the dedupe key buckets by minute.
    const minute = new Date().toISOString().slice(0, 16);
    await this.jobQueue.enqueue({
      type: BUYER_MESSAGES_POLL_JOB_TYPE,
      connectionId,
      payload: { schemaVersion: 1 },
      options: { dedupeKey: `buyerMessages:poll:${connectionId}:${minute}` },
    });
  }

  async inbox(query: BuyerInboxQuery): Promise<BuyerInboxPage> {
    const page = await this.threads.findInbox(query);
    const orderIds = Array.from(
      new Set(page.items.map((t) => t.internalOrderId).filter((id): id is string => id !== null))
    );
    const orders = orderIds.length > 0 ? await this.orderRecords.findByIds(orderIds) : [];
    const numbers = new Map(orders.map((o) => [o.internalOrderId, o.orderNumber ?? null]));
    return {
      ...page,
      items: page.items.map((t) => ({
        ...t,
        orderNumber: t.internalOrderId ? (numbers.get(t.internalOrderId) ?? null) : null,
      })),
    };
  }

  async capabilitiesFor(connectionId: string): Promise<BuyerContactCapabilities> {
    const { connection } = await this.integrations.getAdapter(connectionId);
    const adapter = await this.sourceAdapter(connectionId);
    const [lastChecked, accessMissing] = await Promise.all([
      this.cursors.getCursor(connectionId, BUYER_MESSAGES_LAST_CHECKED_KEY),
      this.cursors.getCursor(connectionId, BUYER_MESSAGES_ACCESS_MISSING_KEY),
    ]);
    const sender = adapter && isBuyerMessageSender(adapter) ? adapter : null;
    const reply: BuyerContactCapabilities['reply'] = sender
      ? 'message'
      : adapter && isOrderMessageTypeSender(adapter)
        ? 'message-types'
        : adapter && isOrderCustomerNoteWriter(adapter)
          ? 'customer-note'
          : adapter && isOrderEmailReachesBuyer(adapter)
            ? 'email'
            : 'none';
    return {
      connectionId,
      connectionName: connection.name,
      platformType: connection.platformType,
      readsThreads: !!adapter && isBuyerThreadReader(adapter),
      reply,
      replyLimits: sender
        ? {
            conversation: sender.buyerReplyLimits('conversation'),
            claim: sender.buyerReplyLimits('claim'),
          }
        : null,
      messagesPanelName: adapter ? readBuyerMessagesPanelName(adapter) : null,
      readsReturnComments: !!adapter && isBuyerReturnCommentReader(adapter),
      accessMissing: !!accessMissing,
      lastCheckedAt: lastChecked || null,
    };
  }

  async allCapabilities(): Promise<BuyerContactCapabilities[]> {
    const sources = await this.integrations.listCapabilityAdapters<OrderSourcePort>({
      capability: 'OrderSource',
      lazy: true,
    });
    const all = await Promise.all(
      sources.map((s) =>
        this.capabilitiesFor(s.connectionId).catch((error: Error) => {
          this.logger.warn(
            `Buyer-message capabilities of connection ${s.connectionId} could not be read: ${error.message}`
          );
          return null;
        })
      )
    );
    return all.filter((c): c is BuyerContactCapabilities => c !== null);
  }

  async orderContact(internalOrderId: string): Promise<OrderBuyerContact> {
    const empty: OrderBuyerContact = {
      internalOrderId,
      capabilities: null,
      threads: [],
      customerNotes: null,
      messageTypes: null,
      returnComments: null,
      email: null,
      failedParts: [],
    };
    const order = await this.orderRecords.getOrderRecord(internalOrderId);
    if (!order) throw new BuyerMessageOrderNotFoundError(internalOrderId);
    const connectionId = order.sourceConnectionId;
    const [capabilities, externalOrderId, adapter] = await Promise.all([
      this.capabilitiesFor(connectionId).catch((error: Error) => {
        this.logger.warn(
          `Buyer-message capabilities of connection ${connectionId} could not be read: ${error.message}`
        );
        return null;
      }),
      this.externalOrderId(internalOrderId, connectionId),
      // The card still shows the stored threads when the channel is broken.
      this.sourceAdapter(connectionId).catch((error: Error) => {
        this.logger.warn(
          `Order source of connection ${connectionId} could not be built: ${error.message}`
        );
        return null;
      }),
    ]);
    // A buyer often writes before the order import maps the order; link any
    // such thread now so the card shows it without waiting for the next poll.
    if (externalOrderId) {
      const linked = await this.threads.linkOrder(connectionId, externalOrderId, internalOrderId);
      if (linked > 0) await this.refreshOrderUnread(internalOrderId);
    }
    const threads = await this.threads.findByOrder(internalOrderId);
    const result: OrderBuyerContact = { ...empty, capabilities, threads };

    const part = async <T>(
      name: OrderBuyerContact['failedParts'][number],
      run: () => Promise<T>
    ): Promise<T | null> => {
      try {
        return await run();
      } catch (error) {
        this.logger.warn(
          `Buyer contact part ${name} failed for ${internalOrderId}: ${(error as Error).message}`
        );
        result.failedParts.push(name);
        return null;
      }
    };
    if (capabilities?.reply === 'email') {
      result.email = await part('email', () => this.orderEmails.describe(order));
    }
    if (!adapter || !externalOrderId) return result;
    if (isOrderCustomerNoteWriter(adapter)) {
      result.customerNotes = await part('customerNotes', () =>
        adapter.getOrderCustomerNotes({ externalOrderId })
      );
    }
    if (isOrderMessageTypeSender(adapter)) {
      result.messageTypes = await part('messageTypes', () =>
        adapter.listOrderMessageTypes({ externalOrderId })
      );
    }
    if (isBuyerReturnCommentReader(adapter)) {
      result.returnComments = await part('returnComments', () =>
        adapter.getBuyerReturnComments({ externalOrderId })
      );
    }
    return result;
  }

  async getThread(threadId: string): Promise<OpenedBuyerThread> {
    const record = await this.requireThread(threadId);
    const adapter = await this.sourceAdapter(record.connectionId);
    if (!adapter || !isBuyerThreadReader(adapter)) {
      throw new BuyerMessagesAccessMissingError(
        record.connectionId,
        'the channel no longer reads threads'
      );
    }
    const contents = await adapter.getBuyerThread({
      externalThreadId: record.externalThreadId,
      kind: record.kind,
    });
    const sender = isBuyerMessageSender(adapter) ? adapter : null;
    return {
      record,
      messages: contents.messages,
      replyLimits: sender && !contents.thread.closed ? sender.buyerReplyLimits(record.kind) : null,
      bodiesNotStored: !getEnvBoolean('OL_STORE_PII', true),
    };
  }

  async markThreadRead(threadId: string, userId: string | null): Promise<void> {
    const record = await this.requireThread(threadId);
    await this.threads.markRead(record.id, userId, new Date());
    if (record.internalOrderId) await this.refreshOrderUnread(record.internalOrderId);
    // Reading in OpenLinker is the fact; mirroring it to the channel is best effort.
    const adapter = await this.sourceAdapter(record.connectionId);
    if (!adapter || !isBuyerThreadReader(adapter)) return;
    await adapter
      .markBuyerThreadRead({ externalThreadId: record.externalThreadId, kind: record.kind })
      .catch((error: Error) =>
        this.logger.warn(
          `Could not mark thread ${record.externalThreadId} read in the channel: ${error.message}`
        )
      );
  }

  async reply(
    threadId: string,
    input: { text: string; files: BuyerReplyFile[] },
    _userId: string
  ): Promise<BuyerReplyOutcome> {
    const record = await this.requireThread(threadId);
    const adapter = await this.sourceAdapter(record.connectionId);
    if (!adapter || !isBuyerMessageSender(adapter)) {
      throw new BuyerMessageActionNotOfferedError(record.connectionId, 'BuyerMessageSender');
    }
    // BuyerMessageRefusedError propagates with its reason code.
    const sent = await adapter.replyToBuyer({
      externalThreadId: record.externalThreadId,
      kind: record.kind,
      text: input.text,
      files: input.files,
    });
    await this.threads.recordSellerReply(
      record.id,
      sent.sentAt ? new Date(sent.sentAt) : new Date()
    );
    if (record.internalOrderId) await this.refreshOrderUnread(record.internalOrderId);
    return {
      thread: (await this.threads.findById(record.id)) ?? record,
      buyerEmailed: sent.buyerEmailed ?? null,
    };
  }

  async sendOrderMessageType(
    internalOrderId: string,
    input: {
      typeId: string;
      text: string | null;
      files: BuyerReplyFile[];
      coverage: { startDate: string; endDate: string } | null;
    }
  ): Promise<void> {
    const { adapter, externalOrderId, connectionId } = await this.requireOrderAdapter(internalOrderId);
    if (!isOrderMessageTypeSender(adapter))
      throw new BuyerMessageActionNotOfferedError(connectionId, 'OrderMessageTypeSender');
    await adapter.sendOrderMessageType({ externalOrderId, ...input });
  }

  async writeOrderCustomerNote(internalOrderId: string, text: string): Promise<void> {
    const { adapter, externalOrderId, connectionId } = await this.requireOrderAdapter(internalOrderId);
    if (!isOrderCustomerNoteWriter(adapter))
      throw new BuyerMessageActionNotOfferedError(connectionId, 'OrderCustomerNoteWriter');
    await adapter.writeOrderCustomerNote({ externalOrderId, text });
  }

  async sendOrderEmail(
    internalOrderId: string,
    input: SendOrderEmailInput,
    userId: string
  ): Promise<OrderEmailRecord> {
    const { adapter, connectionId, order } = await this.requireOrderAdapter(internalOrderId);
    if (!isOrderEmailReachesBuyer(adapter))
      throw new BuyerMessageActionNotOfferedError(connectionId, 'OrderEmailReachesBuyer');
    return this.orderEmails.send(order, input, userId);
  }

  private async persist(
    connectionId: string,
    t: IncomingBuyerThread,
    storePii: boolean
  ): Promise<BuyerThreadRecord> {
    const internalOrderId = t.externalOrderId
      ? await this.identifierMapping.getInternalId(
          CORE_ENTITY_TYPE.Order,
          t.externalOrderId,
          connectionId
        )
      : null;
    return this.threads.upsertFromSource({
      connectionId,
      externalThreadId: t.externalThreadId,
      kind: t.kind,
      internalOrderId,
      externalOrderId: t.externalOrderId,
      offerExternalId: t.offer?.externalOfferId ?? null,
      offerTitle: t.offer?.title ?? null,
      // On some channels the buyer types the subject, so it is gated like the preview.
      subject: storePii ? t.subject : null,
      buyerLabel: storePii ? t.buyerLabel : null,
      lastMessageAt: t.lastMessageAt ? new Date(t.lastMessageAt) : null,
      lastMessageAuthor: t.lastMessageAuthor,
      lastMessagePreview:
        storePii && t.lastMessagePreview ? t.lastMessagePreview.slice(0, PREVIEW_LENGTH) : null,
      unreadAtSource: t.unreadAtSource,
      claimStatus: t.claimStatus,
      claimReplyDeadlineAt: t.claimReplyDeadlineAt ? new Date(t.claimReplyDeadlineAt) : null,
      closed: t.closed,
      channelUrl: t.channelUrl,
    });
  }

  /** Link orphan threads whose order has been imported since. Adds the linked orders to `touched`. */
  private async linkOrphans(connectionId: string, touched: Set<string>): Promise<number> {
    // Walks all orphans a batch per poll, then starts over, so orders that are
    // never imported cannot keep the others out of the batch.
    const after = (await this.cursors.getCursor(connectionId, BUYER_MESSAGES_ORPHAN_AFTER_KEY)) ?? '';
    const externalOrderIds = await this.threads.findOrphanOrderIds(
      connectionId,
      new Date(Date.now() - ORPHAN_LINK_WINDOW_MS),
      ORPHAN_LINK_LIMIT,
      after
    );
    let linked = 0;
    for (const externalOrderId of externalOrderIds) {
      const internalOrderId = await this.identifierMapping.getInternalId(
        CORE_ENTITY_TYPE.Order,
        externalOrderId,
        connectionId
      );
      if (!internalOrderId) continue;
      linked += await this.threads.linkOrder(connectionId, externalOrderId, internalOrderId);
      touched.add(internalOrderId);
    }
    const next =
      externalOrderIds.length < ORPHAN_LINK_LIMIT ? '' : externalOrderIds[externalOrderIds.length - 1];
    if (next !== after) {
      await this.cursors.advanceCursor(connectionId, BUYER_MESSAGES_ORPHAN_AFTER_KEY, next);
    }
    return linked;
  }

  /** The sweep to continue: the saved one when it is fresh, else a new one from the watermark. */
  private async openSweep(
    connectionId: string
  ): Promise<{ cursor: string | null; since: string | null; startedAt: string }> {
    const saved = this.readSweep(await this.cursors.getCursor(connectionId, BUYER_MESSAGES_SWEEP_KEY));
    if (saved && Date.now() - Date.parse(saved.startedAt) < SWEEP_MAX_AGE_MS) return saved;
    if (saved) {
      this.logger.warn(
        `Buyer-message sweep of connection ${connectionId} started ${saved.startedAt} never finished; starting over.`
      );
    }
    const since =
      (await this.cursors.getCursor(connectionId, BUYER_MESSAGES_WATERMARK_KEY)) || null;
    return { cursor: null, since, startedAt: new Date().toISOString() };
  }

  private async saveSweep(connectionId: string, sweep: BuyerSweepState): Promise<void> {
    await this.cursors.advanceCursor(connectionId, BUYER_MESSAGES_SWEEP_KEY, JSON.stringify(sweep));
  }

  private readSweep(raw: string | null): BuyerSweepState | null {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<BuyerSweepState>;
      if (typeof parsed.cursor !== 'string' || typeof parsed.startedAt !== 'string') return null;
      if (Number.isNaN(Date.parse(parsed.startedAt))) return null;
      return {
        cursor: parsed.cursor,
        since: typeof parsed.since === 'string' ? parsed.since : null,
        startedAt: parsed.startedAt,
      };
    } catch {
      return null;
    }
  }

  private async refreshOrderUnread(internalOrderId: string): Promise<void> {
    const count = await this.threads.countUnreadForOrder(internalOrderId);
    await this.orderRecords.setUnreadBuyerMessages(internalOrderId, count);
  }

  private async requireThread(threadId: string): Promise<BuyerThreadRecord> {
    const record = await this.threads.findById(threadId);
    if (!record) throw new BuyerMessageThreadNotFoundError(threadId);
    return record;
  }

  private async requireOrderAdapter(internalOrderId: string): Promise<{
    adapter: OrderSourcePort;
    externalOrderId: string;
    connectionId: string;
    order: OrderRecord;
  }> {
    const order = await this.orderRecords.getOrderRecord(internalOrderId);
    if (!order) throw new BuyerMessageOrderNotFoundError(internalOrderId);
    const [adapter, externalOrderId] = await Promise.all([
      this.sourceAdapter(order.sourceConnectionId),
      this.externalOrderId(internalOrderId, order.sourceConnectionId),
    ]);
    if (!adapter || !externalOrderId) throw new BuyerMessageOrderUnreachableError(internalOrderId);
    return { adapter, externalOrderId, connectionId: order.sourceConnectionId, order };
  }

  private async externalOrderId(
    internalOrderId: string,
    connectionId: string
  ): Promise<string | null> {
    const ids = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.Order,
      internalOrderId
    );
    return ids.find((m) => m.connectionId === connectionId)?.externalId ?? null;
  }

  /**
   * The connection's order source, or null when it has none: the connection is
   * gone, switched off, or does not (or no longer) offer `OrderSource`. Any
   * other failure (credentials, a broken adapter build) propagates, so it is
   * not mistaken for a channel that reads no messages.
   */
  private async sourceAdapter(connectionId: string): Promise<OrderSourcePort | null> {
    try {
      return await this.integrations.getCapabilityAdapter<OrderSourcePort>(
        connectionId,
        'OrderSource'
      );
    } catch (error) {
      if (
        error instanceof CapabilityNotSupportedException ||
        error instanceof ConnectionNotFoundException ||
        error instanceof ConnectionDisabledException
      ) {
        return null;
      }
      throw error;
    }
  }
}
