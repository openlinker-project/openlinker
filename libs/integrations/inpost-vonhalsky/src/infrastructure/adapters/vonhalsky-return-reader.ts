/**
 * InPost Von Halsky Return Reader
 *
 * Every read of returns, for the order source.
 *
 * Discovery: InPost gives the return list no date filter and no promised order,
 * so `listWaiting` reads every page of the returns that wait for a decision
 * (`status=NEW`). `listForOrder` reads the returns of one order, for the
 * return feed. Core lets each return id through once, so a repeat costs
 * nothing.
 *
 * One return: the detail has the refund but not the reason. The list of the
 * order's returns has the reason but not the refund. So both are read.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { BuyerReturnComment } from '@openlinker/core/buyer-messages';
import type { IncomingReturn, ReturnFeedItem } from '@openlinker/core/returns';
import { Logger } from '@openlinker/shared/logging';

import { mapVonHalskyRecords, readVonHalskyPageTotal } from '../../domain/policies/vonhalsky-page.policy';
import type { VonHalskyReturn } from '../../domain/types/vonhalsky-return.types';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
  type VonHalskyQuery,
} from '../http/vonhalsky-http-client.interface';
import { readVonHalskyReturn, toVonHalskyIncomingReturn } from '../mappers/vonhalsky-return.mapper';
import type { VonHalskyRefundReader } from './vonhalsky-refund-reader';

const PAGE_SIZE = 30;

/** 3 000 returns that wait for a decision. The rest comes in after these are decided. */
const MAX_LIST_PAGES = 100;

/** The key is the return id, so a return found twice is synced once. */
function toFeedItems(
  rows: readonly VonHalskyReturn[],
  externalOrderId: string | null = null,
): ReturnFeedItem[] {
  const items = new Map<string, ReturnFeedItem>();
  for (const row of rows) {
    items.set(row.id, {
      externalReturnId: row.id,
      externalOrderId: row.orderId ?? externalOrderId,
      occurredAt: row.createdAt ?? '',
      eventKey: row.id,
    });
  }
  return [...items.values()];
}

export class VonHalskyReturnReader {
  private readonly logger = new Logger(VonHalskyReturnReader.name);

  constructor(
    private readonly connectionId: string,
    private readonly organizationId: string,
    private readonly client: IVonHalskyHttpClient,
    private readonly refunds: VonHalskyRefundReader,
  ) {}

  async listWaiting(): Promise<ReturnFeedItem[]> {
    return toFeedItems(await this.readList('/returns', { status: 'NEW' }));
  }

  /** Every return of one order, whatever its status. */
  async listForOrder(externalOrderId: string): Promise<ReturnFeedItem[]> {
    return toFeedItems(await this.readOrderReturns(externalOrderId), externalOrderId);
  }

  async readReturn(returnId: string): Promise<VonHalskyReturn> {
    return readVonHalskyReturn(
      await this.client.get(this.path(`/returns/${encodeURIComponent(returnId)}`)),
    );
  }

  async readIncomingReturn(returnId: string): Promise<IncomingReturn> {
    const detail = await this.readReturn(returnId);
    const listed =
      detail.orderId === null
        ? undefined
        : (await this.readOrderReturns(detail.orderId)).find((row) => row.id === detail.id);
    return toVonHalskyIncomingReturn(detail, listed ?? null, await this.readRefundedAt(detail));
  }

  async readComments(externalOrderId: string): Promise<BuyerReturnComment[]> {
    return (await this.readOrderReturns(externalOrderId))
      .filter((row) => row.description !== null || row.reasonText !== null)
      .map((row) => ({
        text: row.description ?? '',
        reason: row.reasonText,
        createdAt: row.createdAt,
      }));
  }

  private readOrderReturns(externalOrderId: string): Promise<VonHalskyReturn[]> {
    return this.readList(`/orders/${encodeURIComponent(externalOrderId)}/returns`);
  }

  /** The return shows that the money went back, and only the refund shows when. */
  private async readRefundedAt(detail: VonHalskyReturn): Promise<string | null> {
    if (detail.refundPaymentStatus !== 'REFUNDED' || detail.refundId === null) {
      return null;
    }
    return (await this.refunds.readRefund(detail.refundId)).updatedAt;
  }

  private async readList(suffix: string, filter: VonHalskyQuery = {}): Promise<VonHalskyReturn[]> {
    const returns: VonHalskyReturn[] = [];
    for (let request = 0; request < MAX_LIST_PAGES; request += 1) {
      const offset = request * PAGE_SIZE;
      const page = await this.client.get(this.path(suffix), { ...filter, limit: PAGE_SIZE, offset });
      const { records, skipped } = mapVonHalskyRecords(page, readVonHalskyReturn);
      for (const row of skipped) {
        this.logger.error(
          `An InPost Von Halsky return cannot be read and is not imported ` +
            `[connectionId=${this.connectionId}, returnId=${row.id ?? 'unknown'}]: ${row.reason}`,
        );
      }
      returns.push(...records);
      const rows = records.length + skipped.length;
      const total = readVonHalskyPageTotal(page);
      if (rows === 0 || (total === null ? rows < PAGE_SIZE : offset + rows >= total)) {
        return returns;
      }
    }
    this.logger.warn(
      `InPost Von Halsky lists more than ${MAX_LIST_PAGES * PAGE_SIZE} returns, so the rest is ` +
        `read later [connectionId=${this.connectionId}]`,
    );
    return returns;
  }

  private path(suffix: string): string {
    return vonHalskyOrganizationPath(this.organizationId, suffix, 'v2');
  }
}
