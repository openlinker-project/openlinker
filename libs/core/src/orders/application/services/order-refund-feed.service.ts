/**
 * Order Refund Feed Service (#4695)
 *
 * A refund that the seller makes in the source's own panel must reach
 * OpenLinker. The refund observation runs with an order sync, and for some
 * sources a refund does not change the order, so nothing would start that sync.
 * This poll starts it.
 *
 * Only orders that OpenLinker already has are synced. The operator chose where
 * order sync starts, and a refund of an older order must not import it.
 *
 * The position moves only after every order sync was enqueued. The job key names
 * the refund, so a refund that is reported again starts nothing.
 *
 * The poll runs only where the refund observation is on for the connection
 * (`isRefundObservationOn`, #4767), the same decision the observation makes.
 *
 * @module application/services
 * @implements {IOrderRefundFeedService}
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
  SYNC_CURSORS_SERVICE_TOKEN,
  SYNC_JOB_QUEUE_TOKEN,
  SYNC_LOCK_TOKEN,
  type ISyncCursorsService,
  type SyncJobQueuePort,
  type SyncLockPort,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

import { isRefundFeedReader } from '../../domain/ports/capabilities/refund-feed-reader.capability';
import type { OrderSourcePort } from '../../domain/ports/order-source.port';
import { isRefundObservationOn } from '../../domain/types/refund-observation-flag.types';
import type { SourceRefundFeedItem } from '../../domain/types/source-refund-feed.types';
import type {
  IOrderRefundFeedService,
  RefundFeedPollResult,
  RefundFeedSkipReason,
} from '../interfaces/order-refund-feed.service.interface';

const LOCK_TTL_MS = 5 * 60_000;

@Injectable()
export class OrderRefundFeedService implements IOrderRefundFeedService {
  private readonly logger = new Logger(OrderRefundFeedService.name);

  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(SYNC_CURSORS_SERVICE_TOKEN)
    private readonly cursors: ISyncCursorsService,
    @Inject(SYNC_JOB_QUEUE_TOKEN)
    private readonly jobQueue: SyncJobQueuePort,
    @Inject(SYNC_LOCK_TOKEN)
    private readonly lock: SyncLockPort
  ) {}

  async pollSourceRefunds(connectionId: string, cursorKey: string): Promise<RefundFeedPollResult> {
    // #4767: the same per-connection decision as the per-order read.
    const { connection, metadata } = await this.integrations.getAdapter(connectionId);
    if (
      !isRefundObservationOn({
        config: connection.config,
        declared: metadata.refundObservationDefault,
      })
    ) {
      return skipped('observation-off');
    }
    const adapter = await this.integrations.getCapabilityAdapter<OrderSourcePort>(
      connectionId,
      'OrderSource'
    );
    if (!isRefundFeedReader(adapter)) {
      return skipped('unsupported');
    }
    const lockKey = `marketplace:refunds:poll:${connectionId}`;
    const token = await this.lock.acquire(lockKey, LOCK_TTL_MS);
    if (!token) {
      return skipped('locked');
    }
    try {
      const fromCursor = await this.cursors.getCursor(connectionId, cursorKey);
      const feed = await adapter.listRefundFeed({ fromCursor });
      const known = await this.keepKnownOrders(connectionId, feed.items);
      if (known.length > 0) {
        await this.jobQueue.enqueueBulk(known.map((item) => toOrderSync(connectionId, item)));
      }
      const { nextCursor } = feed;
      if (nextCursor !== null && nextCursor.trim() !== '' && nextCursor !== fromCursor) {
        await this.cursors.advanceCursor(connectionId, cursorKey, nextCursor);
      }
      return {
        skipped: null,
        reported: feed.items.length,
        enqueued: known.length,
        unknownOrders: feed.items.length - known.length,
      };
    } finally {
      await this.lock.release(lockKey, token);
    }
  }

  private async keepKnownOrders(
    connectionId: string,
    items: readonly SourceRefundFeedItem[]
  ): Promise<SourceRefundFeedItem[]> {
    const known: SourceRefundFeedItem[] = [];
    for (const item of items) {
      const internalOrderId = await this.identifierMapping.getInternalId(
        CORE_ENTITY_TYPE.Order,
        item.externalOrderId,
        connectionId
      );
      if (internalOrderId) {
        known.push(item);
      } else {
        this.logger.debug(
          `Refund ${item.externalRefundId} belongs to order ${item.externalOrderId}, which ` +
            `OpenLinker does not have (connection: ${connectionId})`
        );
      }
    }
    return known;
  }
}

function toOrderSync(
  connectionId: string,
  item: SourceRefundFeedItem
): Parameters<SyncJobQueuePort['enqueue']>[0] {
  const eventKey = `refund:${item.externalRefundId}`;
  return {
    type: 'marketplace.order.sync',
    connectionId,
    payload: {
      schemaVersion: 1,
      externalOrderId: item.externalOrderId,
      sourceEventId: eventKey,
      eventKey,
      eventType: 'updated',
      ...(item.occurredAt === null ? {} : { occurredAt: item.occurredAt }),
    },
    options: { dedupeKey: `marketplace:${connectionId}:order:${eventKey}` },
  };
}

function skipped(reason: RefundFeedSkipReason): RefundFeedPollResult {
  return { skipped: reason, reported: 0, enqueued: 0, unknownOrders: 0 };
}
