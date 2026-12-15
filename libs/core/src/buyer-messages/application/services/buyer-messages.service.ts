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
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  INTEGRATIONS_SERVICE_TOKEN,
  type IIntegrationsService,
} from '@openlinker/core/integrations';
import {
  ORDER_RECORD_SERVICE_TOKEN,
  isBuyerMessageSender,
  isBuyerReturnCommentReader,
  isBuyerThreadReader,
  isOrderCustomerNoteWriter,
  isOrderMessageTypeSender,
  readBuyerMessagesPanelName,
  type IOrderRecordService,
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

import { BUYER_MESSAGE_THREAD_REPOSITORY_TOKEN } from '../../buyer-messages.tokens';
import {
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
  BuyerThreadRecord,
  IncomingBuyerThread,
  OpenedBuyerThread,
  OrderBuyerContact,
} from '../../domain/types/buyer-message.types';
import {
  BUYER_MESSAGES_ACCESS_MISSING_KEY,
  BUYER_MESSAGES_LAST_CHECKED_KEY,
  BUYER_MESSAGES_POLL_JOB_TYPE,
  BUYER_MESSAGES_WATERMARK_KEY,
} from '../../domain/types/buyer-message.types';
import type { IBuyerMessagesService } from '../interfaces/buyer-messages.service.interface';

const PREVIEW_LENGTH = 160;
const DEFAULT_MAX_PAGES = 10;
const DEFAULT_PAGE_LIMIT = 20;
const WATERMARK_OVERLAP_MS = 10 * 60_000;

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
    private readonly jobQueue: SyncJobQueuePort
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
    const startedAt = Date.now();
    const since = (await this.cursors.getCursor(connectionId, BUYER_MESSAGES_WATERMARK_KEY)) || null;
    let cursor: string | null = null;
    let seen = 0;
    let completed = false;
    try {
      for (let page = 0; page < (options.maxPages ?? DEFAULT_MAX_PAGES); page++) {
        const out = await adapter.listBuyerThreads({
          fromCursor: cursor,
          since,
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
    }
    await this.cursors.advanceCursor(connectionId, BUYER_MESSAGES_ACCESS_MISSING_KEY, '');
    await this.cursors.advanceCursor(
      connectionId,
      BUYER_MESSAGES_LAST_CHECKED_KEY,
      new Date().toISOString()
    );
    // Only a finished sweep moves the watermark, overlapped so a message landing
    // during the sweep is read again next time (the upsert is idempotent).
    if (completed) {
      await this.cursors.advanceCursor(
        connectionId,
        BUYER_MESSAGES_WATERMARK_KEY,
        new Date(startedAt - WATERMARK_OVERLAP_MS).toISOString()
      );
    }
    for (const orderId of touched) await this.refreshOrderUnread(orderId);
    return { skipped: null, threadsSeen: seen, ordersTouched: touched.size };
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
      sources.map((s) => this.capabilitiesFor(s.connectionId).catch(() => null))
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
      failedParts: [],
    };
    const order = await this.orderRecords.getOrderRecord(internalOrderId);
    if (!order) return empty;
    const connectionId = order.sourceConnectionId;
    const [capabilities, threads, externalOrderId, adapter] = await Promise.all([
      this.capabilitiesFor(connectionId).catch(() => null),
      this.threads.findByOrder(internalOrderId),
      this.externalOrderId(internalOrderId, connectionId),
      this.sourceAdapter(connectionId),
    ]);
    const result: OrderBuyerContact = { ...empty, capabilities, threads };
    if (!adapter || !externalOrderId) return result;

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

  async openThread(threadId: string, userId: string | null): Promise<OpenedBuyerThread> {
    const record = await this.requireThread(threadId);
    const adapter = await this.sourceAdapter(record.connectionId);
    if (!adapter || !isBuyerThreadReader(adapter)) {
      throw new BuyerMessagesAccessMissingError(
        record.connectionId,
        'the channel no longer reads threads'
      );
    }
    const ref = { externalThreadId: record.externalThreadId, kind: record.kind };
    const contents = await adapter.getBuyerThread(ref);
    await this.threads.markRead(record.id, userId, new Date());
    // Reading in OpenLinker is the fact; mirroring it to the channel is best effort.
    await adapter
      .markBuyerThreadRead(ref)
      .catch((error: Error) =>
        this.logger.warn(
          `Could not mark thread ${record.externalThreadId} read in the channel: ${error.message}`
        )
      );
    if (record.internalOrderId) await this.refreshOrderUnread(record.internalOrderId);
    const sender = isBuyerMessageSender(adapter) ? adapter : null;
    return {
      record: {
        ...record,
        unread: false,
        awaitingReply: !record.closed && record.lastMessageAuthor === 'buyer',
      },
      messages: contents.messages,
      replyLimits: sender && !contents.thread.closed ? sender.buyerReplyLimits(record.kind) : null,
      bodiesNotStored: !getEnvBoolean('OL_STORE_PII', true),
    };
  }

  async reply(
    threadId: string,
    input: { text: string; files: BuyerReplyFile[] },
    _userId: string
  ): Promise<BuyerReplyOutcome> {
    const record = await this.requireThread(threadId);
    const adapter = await this.sourceAdapter(record.connectionId);
    if (!adapter || !isBuyerMessageSender(adapter)) {
      throw new BuyerMessagesAccessMissingError(
        record.connectionId,
        'the channel takes no replies'
      );
    }
    // BuyerMessageRefusedError propagates with the channel's own reason.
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
    const { adapter, externalOrderId } = await this.requireOrderAdapter(internalOrderId);
    if (!isOrderMessageTypeSender(adapter))
      throw new Error('This channel offers no message types.');
    await adapter.sendOrderMessageType({ externalOrderId, ...input });
  }

  async writeOrderCustomerNote(internalOrderId: string, text: string): Promise<void> {
    const { adapter, externalOrderId } = await this.requireOrderAdapter(internalOrderId);
    if (!isOrderCustomerNoteWriter(adapter))
      throw new Error('This channel takes no customer note.');
    await adapter.writeOrderCustomerNote({ externalOrderId, text });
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
      subject: t.subject,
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

  private async refreshOrderUnread(internalOrderId: string): Promise<void> {
    const count = await this.threads.countUnreadForOrder(internalOrderId);
    await this.orderRecords.setUnreadBuyerMessages(internalOrderId, count);
  }

  private async requireThread(threadId: string): Promise<BuyerThreadRecord> {
    const record = await this.threads.findById(threadId);
    if (!record) throw new BuyerMessageThreadNotFoundError(threadId);
    return record;
  }

  private async requireOrderAdapter(
    internalOrderId: string
  ): Promise<{ adapter: OrderSourcePort; externalOrderId: string }> {
    const order = await this.orderRecords.getOrderRecord(internalOrderId);
    if (!order) throw new Error(`Order not found: ${internalOrderId}`);
    const [adapter, externalOrderId] = await Promise.all([
      this.sourceAdapter(order.sourceConnectionId),
      this.externalOrderId(internalOrderId, order.sourceConnectionId),
    ]);
    if (!adapter || !externalOrderId)
      throw new Error(`The order's channel cannot be reached for ${internalOrderId}`);
    return { adapter, externalOrderId };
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

  private async sourceAdapter(connectionId: string): Promise<OrderSourcePort | null> {
    try {
      return await this.integrations.getCapabilityAdapter<OrderSourcePort>(
        connectionId,
        'OrderSource'
      );
    } catch {
      return null;
    }
  }
}
