/**
 * InPost Von Halsky Refund Reader
 *
 * Every read of refunds: the refunds of one order, one refund, and the refunds
 * that changed since the last poll.
 *
 * An order does not show its refunds, and a refund does not move the order's
 * `updatedAt`. So a refund that the seller makes in the Merchant Portal reaches
 * OpenLinker only through the list of refunds.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { RefundFeedOutput, SourceRefundFeedItem } from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';

import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import { readJsonInstant } from '../../domain/policies/vonhalsky-json.policy';
import { mapVonHalskyRecords } from '../../domain/policies/vonhalsky-page.policy';
import type { VonHalskyRefund, VonHalskyRefundDetail } from '../../domain/types/vonhalsky-order.types';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
} from '../http/vonhalsky-http-client.interface';
import { readVonHalskyRefund, readVonHalskyRefundDetail } from '../mappers/vonhalsky-refund.mapper';

const PAGE_SIZE = 30;

/** One order has a handful of refunds. More pages mean that InPost ignores the filter or the offset. */
const MAX_ORDER_PAGES = 10;

/** 3 000 refunds between two polls. */
const MAX_FEED_PAGES = 100;

/** A change can become visible later than its own time. Core drops the repeats. */
const FEED_OVERLAP_MS = 10 * 60_000;

/** The position before the first refund. */
const FEED_START = new Date(0).toISOString();

export class VonHalskyRefundReader {
  private readonly logger = new Logger(VonHalskyRefundReader.name);

  constructor(
    private readonly connectionId: string,
    private readonly organizationId: string,
    private readonly client: IVonHalskyHttpClient,
  ) {}

  async readRefund(refundId: string): Promise<VonHalskyRefundDetail> {
    return readVonHalskyRefundDetail(
      await this.client.get(this.path(`/refunds/${encodeURIComponent(refundId)}`)),
    );
  }

  /**
   * Every refund of the order, each one once: a refund that changes between two
   * page reads can show up on both. A row that cannot be read, or that names no
   * order, fails the read, because it could be the one that decides.
   */
  async listOrderRefunds(externalOrderId: string): Promise<VonHalskyRefund[]> {
    const refunds = new Map<string, VonHalskyRefund>();
    for (let request = 0; request < MAX_ORDER_PAGES; request += 1) {
      const page = await this.client.get(this.path('/refunds'), {
        orderId: externalOrderId,
        limit: PAGE_SIZE,
        offset: request * PAGE_SIZE,
      });
      const { records, skipped } = mapVonHalskyRecords(page, readVonHalskyRefund);
      if (skipped.length > 0) {
        throw new VonHalskyUnreadableAnswerException(`the refund list: ${skipped[0].reason}`);
      }
      for (const refund of records) {
        if (refund.orderId === externalOrderId) {
          refunds.set(refund.id, refund);
        }
      }
      if (records.length < PAGE_SIZE) {
        return [...refunds.values()];
      }
    }
    throw new VonHalskyUnreadableAnswerException('the refund list does not end');
  }

  /**
   * The paid refunds that changed since `fromCursor`, newest first. When nothing
   * changed, the first page answers that. Without a cursor it reports nothing
   * and only takes the position of the newest refund.
   */
  async listSettledSince(fromCursor: string | null): Promise<RefundFeedOutput> {
    const watermark = fromCursor === null ? null : readJsonInstant(fromCursor);
    if (fromCursor !== null && watermark === null) {
      throw new VonHalskyUnreadableAnswerException('the saved refund position is not a date');
    }
    const since = watermark === null ? null : Date.parse(watermark) - FEED_OVERLAP_MS;
    const items: SourceRefundFeedItem[] = [];
    let newest = watermark;
    for (let request = 0; request < MAX_FEED_PAGES; request += 1) {
      const page = await this.client.get(this.path('/refunds'), {
        refundPaymentStatus: 'REFUNDED',
        sortBy: 'LAST_UPDATED',
        sortOrder: 'DESC',
        limit: PAGE_SIZE,
        offset: request * PAGE_SIZE,
      });
      const { records, skipped } = mapVonHalskyRecords(page, readVonHalskyRefund);
      for (const row of skipped) {
        this.logger.error(
          `An InPost Von Halsky refund cannot be read and is not recorded ` +
            `[connectionId=${this.connectionId}, refundId=${row.id ?? 'unknown'}]: ${row.reason}`,
        );
      }
      for (const refund of records) {
        const changedAt = refund.updatedAt ?? refund.submittedAt;
        if (changedAt === null) {
          this.logger.error(
            `The InPost Von Halsky refund ${refund.id} has no date and is not recorded ` +
              `[connectionId=${this.connectionId}]`,
          );
          continue;
        }
        if (newest === null || changedAt > newest) {
          newest = changedAt;
        }
        if (since === null || Date.parse(changedAt) < since) {
          return { items, nextCursor: newest };
        }
        if (refund.paymentStatus === 'REFUNDED') {
          items.push({
            externalRefundId: refund.id,
            externalOrderId: refund.orderId,
            occurredAt: changedAt,
          });
        }
      }
      if (records.length + skipped.length < PAGE_SIZE) {
        return { items, nextCursor: newest ?? FEED_START };
      }
    }
    // The position stays, so no refund is lost without a trace.
    throw new VonHalskyUnreadableAnswerException('the list of changed refunds does not end');
  }

  private path(suffix: string): string {
    return vonHalskyOrganizationPath(this.organizationId, suffix, 'v2');
  }
}
