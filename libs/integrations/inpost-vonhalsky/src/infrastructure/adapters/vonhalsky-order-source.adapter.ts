/**
 * InPost Von Halsky Order Source Adapter
 *
 * Reads the orders of one InPost store.
 *
 * Feed: `GET /orders`, sorted by `updatedAt`, from a time window that moves (see
 * the cursor policy). InPost lists only paid orders unless asked otherwise, and
 * it accepts a paid order by itself. The event stream is not used: it keeps
 * events for 72 hours, so a longer stop would lose orders.
 *
 * Statuses: `ACCEPTED` is ingested. `REFUSED`, `REJECTED` and `CANCELED` are a
 * cancellation by the source. Every other status is left out.
 *
 * Refunds: the order does not show them, so they come from the refund list. The
 * same list answers whether the seller may cancel an order.
 *
 * There is no `OrderStatusWriteback`: InPost has no call for a dispatch or for a
 * cancellation. InPost links parcels by itself, so the order is read back instead.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 * @implements {OrderSourcePort}
 */
import {
  OrderSyncStartUnavailableError,
  type ChannelParcelLink,
  type IncomingOrder,
  type MappingOption,
  type OrderCancelPreflight,
  type OrderCancelPreflightAnswer,
  type OrderFeedBootstrap,
  type OrderFeedDateBootstrap,
  type OrderFeedInput,
  type OrderFeedItem,
  type OrderFeedOutput,
  type OrderFulfillmentReadback,
  type OrderSourcePort,
  type OrderWindowInput,
  type OrderWindowPage,
  type OrderWindowReader,
  type RefundSourceReader,
  type SourceFulfillmentReadback,
  type SourceOptionsReader,
  type SourceRefundObservation,
} from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';

import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import { readJsonObject, readJsonText } from '../../domain/policies/vonhalsky-json.policy';
import {
  decideVonHalskyOrderCancel,
  isClosedVonHalskyOrderStatus,
} from '../../domain/policies/vonhalsky-order-cancel.policy';
import {
  advanceVonHalskyOrderFeed,
  completeVonHalskyOrderFeed,
  formatVonHalskyOrderFeedPosition,
  readVonHalskyOrderFeedCursor,
  startVonHalskyOrderFeedAfter,
} from '../../domain/policies/vonhalsky-order-feed-cursor.policy';
import {
  readVonHalskyWindowEnd,
  readVonHalskyWindowOffset,
  readVonHalskyWindowStart,
} from '../../domain/policies/vonhalsky-order-window.policy';
import { mapVonHalskyRecords, readVonHalskyPageTotal } from '../../domain/policies/vonhalsky-page.policy';
import {
  VonHalskyDeliveryTypeValues,
  VonHalskyOrderStatusValues,
  VonHalskyPaymentTypeValues,
  type VonHalskyDeliveryType,
  type VonHalskyOrder,
  type VonHalskyRefund,
} from '../../domain/types/vonhalsky-order.types';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
  type VonHalskyQuery,
} from '../http/vonhalsky-http-client.interface';
import {
  toVonHalskyIncomingOrder,
  VONHALSKY_DELIVERY_NAMES,
  vonHalskyTotalDifference,
} from '../mappers/vonhalsky-incoming-order.mapper';
import {
  readVonHalskyOrder,
  readVonHalskyOrderHead,
  type VonHalskyOrderHead,
} from '../mappers/vonhalsky-order.mapper';
import { readVonHalskyRefund, toVonHalskyRefundObservation } from '../mappers/vonhalsky-refund.mapper';
import { VonHalskyFulfillmentReader } from './vonhalsky-fulfillment.reader';

/** Whose labels InPost links to an order, and the method that only InPost delivers. */
export const VONHALSKY_PARCEL_LINK: ChannelParcelLink = {
  labelCarriers: ['inpost'],
  carrierOnlyDeliveryMethods: ['APM'] satisfies VonHalskyDeliveryType[],
};

/** InPost answers 400 above this page size. */
export const VONHALSKY_MAX_ORDER_PAGE = 30;

/** Bounds one call, so that a window that lies far from the start of the list cannot hold a job for minutes. */
const MAX_WINDOW_REQUESTS = 40;

/** One order has a handful of refunds. More pages mean that InPost ignores the filter or the offset. */
const MAX_REFUND_PAGES = 10;

const KNOWN_ORDER_STATUSES: ReadonlySet<string> = new Set(VonHalskyOrderStatusValues);

const PAYMENT_TYPE_NAMES: Readonly<Record<(typeof VonHalskyPaymentTypeValues)[number], string>> = {
  CARD: 'Card',
  CARD_TOKEN: 'Saved card',
  GOOGLE_PAY: 'Google Pay',
  APPLE_PAY: 'Apple Pay',
  BLIK_CODE: 'BLIK',
  BLIK_TOKEN: 'BLIK without a code',
  PAY_BY_LINK: 'Bank transfer by link',
  SHOPPING_LIMIT: 'Shopping limit',
  DEFERRED_PAYMENT: 'Pay later',
  CASH_ON_DELIVERY: 'Cash on delivery',
};

interface OrderPage {
  readonly heads: readonly VonHalskyOrderHead[];
  /** Rows that InPost sent, the unreadable ones included. */
  readonly rows: number;
  readonly hasMore: boolean;
}

export class VonHalskyOrderSourceAdapter
  implements
    OrderSourcePort,
    OrderFeedBootstrap,
    OrderFeedDateBootstrap,
    OrderWindowReader,
    SourceOptionsReader,
    RefundSourceReader,
    OrderCancelPreflight,
    OrderFulfillmentReadback
{
  /**
   * InPost links only an InPost (ShipX) label to the order, and only InPost
   * delivers to its own locker (`APM`). Core warns before a label from another
   * carrier and refuses such a carrier for the locker method.
   */
  readonly linksParcelsByItself: ChannelParcelLink = VONHALSKY_PARCEL_LINK;

  private readonly logger = new Logger(VonHalskyOrderSourceAdapter.name);

  constructor(
    private readonly connectionId: string,
    private readonly organizationId: string,
    private readonly client: IVonHalskyHttpClient,
    private readonly now: () => Date = (): Date => new Date(),
  ) {}

  async listOrderFeed(input: OrderFeedInput): Promise<OrderFeedOutput> {
    let position = readVonHalskyOrderFeedCursor(input.fromCursor);
    if (position === null) {
      throw new OrderSyncStartUnavailableError(
        `The saved order position cannot be read. Choose again where order sync starts (connection: ${this.connectionId})`,
      );
    }

    const { floor } = position;
    const items = new Map<string, OrderFeedItem>();
    let remaining = Math.max(Math.trunc(input.limit), 1);
    let nextCursor: string | null = null;
    while (nextCursor === null && remaining > 0) {
      const askedAt = this.now();
      const page = await this.readOrderPage({
        sort: 'updatedAt',
        limit: Math.min(remaining, VONHALSKY_MAX_ORDER_PAGE),
        offset: position.offset,
        updatedAtGte: position.since ?? undefined,
      });
      for (const item of this.toFeedItems(page.heads)) {
        if (input.eventTypes === undefined || input.eventTypes.includes(item.eventType)) {
          items.set(item.eventKey, item);
        }
      }
      remaining -= page.rows;
      if (page.hasMore) {
        // A row that cannot be read has no time, so the window must not move over it.
        const unreadable = new Array<null>(page.rows - page.heads.length).fill(null);
        position = advanceVonHalskyOrderFeed(position, [
          ...page.heads.map((head) => head.updatedAt),
          ...unreadable,
        ]);
      } else {
        nextCursor = completeVonHalskyOrderFeed(floor, askedAt);
      }
    }
    return {
      items: [...items.values()],
      nextCursor: nextCursor ?? formatVonHalskyOrderFeedPosition(position),
    };
  }

  async getOrder(input: { externalOrderId: string }): Promise<IncomingOrder> {
    const order = await this.readOrder(input.externalOrderId);
    const difference = vonHalskyTotalDifference(order);
    if (difference !== 0) {
      this.logger.warn(
        `The lines and the delivery of the InPost Von Halsky order ${order.id} do not add up to its ` +
          `total: ${difference.toFixed(2)} ${order.finalPrice.currency} is missing, so a sales ` +
          `document can be refused [connectionId=${this.connectionId}]`,
      );
    }
    return toVonHalskyIncomingOrder(order);
  }

  async headCursor(): Promise<string | null> {
    const page = await this.readOrderPage({ sort: '-updatedAt', limit: 1, offset: 0 });
    if (page.rows === 0) {
      return null;
    }
    if (page.heads.length === 0) {
      throw new VonHalskyUnreadableAnswerException('the newest order has no usable date');
    }
    return startVonHalskyOrderFeedAfter(page.heads[0].updatedAt);
  }

  /** The feed reads by last change, so an older order that changed after `date` also comes in. */
  cursorForDate(date: string): Promise<string> {
    const start = readVonHalskyWindowStart(date);
    return start === null
      ? Promise.reject(this.unusableDate(date))
      : Promise.resolve(new Date(start).toISOString());
  }

  /**
   * One page of orders by the date of purchase. InPost can sort by it but not
   * filter by it. `updatedAtGte` still narrows the start, because an order never
   * changes before it is placed. The end of the window is found here.
   *
   * An offset is safe in this list while an order never leaves it: a new one can
   * then only repeat a row, and the repeat has the same event key. Not confirmed on
   * Stage for an order that InPost closes (see the README, "Closed orders").
   *
   * A page can be shorter than `limit` before the walk is done, when the window
   * lies more than `MAX_WINDOW_REQUESTS` pages from the start of the list.
   */
  async listOrdersInWindow(input: OrderWindowInput): Promise<OrderWindowPage> {
    const start = input.from === undefined ? null : readVonHalskyWindowStart(input.from);
    const end = input.to === undefined ? null : readVonHalskyWindowEnd(input.to);
    if (input.from !== undefined && start === null) {
      throw this.unusableDate(input.from);
    }
    if (input.to !== undefined && end === null) {
      throw this.unusableDate(input.to);
    }
    let offset = readVonHalskyWindowOffset(input.cursor);
    if (offset === null) {
      throw new OrderSyncStartUnavailableError(
        `The position of the order import cannot be read (connection: ${this.connectionId})`,
      );
    }

    const newestFirst = input.direction === 'newest-first';
    const limit = Math.max(Math.trunc(input.limit), 1);
    const inside: VonHalskyOrderHead[] = [];
    for (let request = 0; request < MAX_WINDOW_REQUESTS && inside.length < limit; request += 1) {
      const page = await this.readOrderPage({
        sort: newestFirst ? '-createdAt' : 'createdAt',
        limit: Math.min(limit - inside.length, VONHALSKY_MAX_ORDER_PAGE),
        offset,
        updatedAtGte: start === null ? undefined : new Date(start).toISOString(),
      });
      offset += page.rows;
      let passedWindow = false;
      for (const head of page.heads) {
        const placedAt = Date.parse(head.createdAt);
        const before = start !== null && placedAt < start;
        const after = end !== null && placedAt >= end;
        if (!before && !after) {
          inside.push(head);
        }
        passedWindow ||= newestFirst ? before : after;
      }
      if (passedWindow || !page.hasMore) {
        return { items: this.toFeedItems(inside), nextCursor: null, done: true };
      }
    }
    return { items: this.toFeedItems(inside), nextCursor: String(offset), done: false };
  }

  listOrderStatuses(): Promise<MappingOption[]> {
    return Promise.resolve([
      { value: 'ACCEPTED', label: 'Accepted' },
      { value: 'REFUSED', label: 'Refused' },
      { value: 'REJECTED', label: 'Rejected' },
      { value: 'CANCELED', label: 'Cancelled' },
    ]);
  }

  async listDeliveryMethods(): Promise<MappingOption[]> {
    const answer = await this.client.get('/v2/orders/delivery-methods');
    if (!Array.isArray(answer)) {
      throw new VonHalskyUnreadableAnswerException('the delivery methods are not a list');
    }
    const names = new Map(
      answer.map((row: unknown) => {
        const source = readJsonObject(row);
        return [readJsonText(source?.code), readJsonText(source?.name)] as const;
      }),
    );
    return VonHalskyDeliveryTypeValues.filter((type) => names.has(type)).map((type) => ({
      value: type,
      label: names.get(type) ?? VONHALSKY_DELIVERY_NAMES[type],
    }));
  }

  listPaymentMethods(): Promise<MappingOption[]> {
    return Promise.resolve(
      VonHalskyPaymentTypeValues.map((value) => ({ value, label: PAYMENT_TYPE_NAMES[value] })),
    );
  }

  async listRefunds(input: { externalOrderId: string }): Promise<SourceRefundObservation[]> {
    const refunds = await this.readRefunds(input.externalOrderId);
    return refunds.flatMap((refund) => toVonHalskyRefundObservation(refund) ?? []);
  }

  async checkOrderCancel(input: { externalOrderId: string }): Promise<OrderCancelPreflightAnswer> {
    const [order, refunds] = await Promise.all([
      this.readOrder(input.externalOrderId),
      this.readRefunds(input.externalOrderId),
    ]);
    return decideVonHalskyOrderCancel(order, refunds);
  }

  readFulfillment(input: { externalOrderId: string }): Promise<SourceFulfillmentReadback> {
    return new VonHalskyFulfillmentReader(this.connectionId, this.organizationId, this.client).read(
      input.externalOrderId,
    );
  }

  private async readOrder(externalOrderId: string): Promise<VonHalskyOrder> {
    return readVonHalskyOrder(
      await this.client.get(
        vonHalskyOrganizationPath(
          this.organizationId,
          `/orders/${encodeURIComponent(externalOrderId)}`,
        ),
      ),
    );
  }

  private async readOrderPage(
    query: VonHalskyQuery & { readonly limit: number; readonly offset: number },
  ): Promise<OrderPage> {
    const page = await this.client.get(
      vonHalskyOrganizationPath(this.organizationId, '/orders'),
      query,
    );
    const { records, skipped } = mapVonHalskyRecords(page, readVonHalskyOrderHead);
    for (const row of skipped) {
      this.logger.error(
        `An InPost Von Halsky order cannot be read and is not imported ` +
          `[connectionId=${this.connectionId}, orderId=${row.id ?? 'unknown'}]: ${row.reason}`,
      );
    }
    const rows = records.length + skipped.length;
    const total = readVonHalskyPageTotal(page);
    const hasMore = rows > 0 && (total === null ? rows >= query.limit : query.offset + rows < total);
    return { heads: records, rows, hasMore };
  }

  private toFeedItems(heads: readonly VonHalskyOrderHead[]): OrderFeedItem[] {
    return heads.flatMap(({ id, status, createdAt, updatedAt }) => {
      const cancelled = isClosedVonHalskyOrderStatus(status);
      if (!cancelled && status !== 'ACCEPTED') {
        if (!KNOWN_ORDER_STATUSES.has(status)) {
          this.logger.warn(
            `Skipped the InPost Von Halsky order ${id}: this version does not know its status ` +
              `"${status}" [connectionId=${this.connectionId}]`,
          );
        }
        return [];
      }
      const changed = createdAt === updatedAt ? 'created' : 'updated';
      return [
        {
          externalOrderId: id,
          eventType: cancelled ? 'cancelled' : changed,
          occurredAt: updatedAt,
          eventKey: `${id}:${updatedAt}`,
        },
      ];
    });
  }

  /**
   * Every refund of the order, each one once: a refund that changes between two
   * page reads can show up on both. A row that cannot be read, or that names no
   * order, fails the read, because it could be the one that decides.
   */
  private async readRefunds(externalOrderId: string): Promise<VonHalskyRefund[]> {
    const refunds = new Map<string, VonHalskyRefund>();
    for (let request = 0; request < MAX_REFUND_PAGES; request += 1) {
      const offset = request * VONHALSKY_MAX_ORDER_PAGE;
      const page = await this.client.get(
        vonHalskyOrganizationPath(this.organizationId, '/refunds', 'v2'),
        { orderId: externalOrderId, limit: VONHALSKY_MAX_ORDER_PAGE, offset },
      );
      const { records, skipped } = mapVonHalskyRecords(page, readVonHalskyRefund);
      if (skipped.length > 0) {
        throw new VonHalskyUnreadableAnswerException(`the refund list: ${skipped[0].reason}`);
      }
      for (const refund of records) {
        if (refund.orderId === externalOrderId) {
          refunds.set(refund.id, refund);
        }
      }
      if (records.length < VONHALSKY_MAX_ORDER_PAGE) {
        return [...refunds.values()];
      }
    }
    throw new VonHalskyUnreadableAnswerException('the refund list does not end');
  }

  private unusableDate(date: string): OrderSyncStartUnavailableError {
    return new OrderSyncStartUnavailableError(
      `"${date}" is not a date that order sync can start from (connection: ${this.connectionId})`,
    );
  }
}
