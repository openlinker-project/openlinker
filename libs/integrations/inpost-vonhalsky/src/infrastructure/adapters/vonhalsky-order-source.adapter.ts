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
 * Returns: the readers beside this file do the work. This class never pays a
 * buyer back. Only `VonHalskyRefundingOrderSourceAdapter` can.
 *
 * There is no `OrderStatusWriteback`: InPost has no call for a dispatch or for a
 * cancellation.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 * @implements {OrderSourcePort}
 */
import type { BuyerReturnComment } from '@openlinker/core/buyer-messages';
import {
  OrderSyncStartUnavailableError,
  type BuyerReturnCommentReader,
  type ComplaintDecisionCommand,
  type ComplaintRejectReason,
  type ComplaintResponder,
  type IncomingOrder,
  type MappingOption,
  type OrderCancelPreflight,
  type OrderCancelPreflightAnswer,
  type OrderFeedBootstrap,
  type OrderFeedDateBootstrap,
  type OrderFeedInput,
  type OrderFeedItem,
  type OrderFeedOutput,
  type OrderSourcePort,
  type OrderWindowInput,
  type OrderWindowPage,
  type OrderWindowReader,
  type RefundFeedInput,
  type RefundFeedOutput,
  type RefundFeedReader,
  type RefundPaymentReader,
  type RefundSourceReader,
  type ReturnDecliner,
  type ReturnSourceReader,
  type SourceOptionsReader,
  type SourceRefundObservation,
  type SourceRefundPayment,
  type SourceRefundPaymentQuery,
} from '@openlinker/core/orders';
import {
  ComplaintRefusedByChannelError,
  ReturnDeclineRejectedBySourceError,
  type IncomingReturn,
  type ReturnDeclineCommand,
  type ReturnDeclineResult,
  type ReturnFeedItem,
  type ReturnFeedOutput,
} from '@openlinker/core/returns';
import { Logger } from '@openlinker/shared/logging';

import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import { parseVonHalskyClaimId } from '../../domain/policies/vonhalsky-claim-id.policy';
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
import { VONHALSKY_RETURN_REJECT_CODES } from '../../domain/policies/vonhalsky-reject-reason.policy';
import {
  VonHalskyDeliveryTypeValues,
  VonHalskyOrderStatusValues,
  VonHalskyPaymentTypeValues,
  type VonHalskyOrder,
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
import { toVonHalskyRefundObservation } from '../mappers/vonhalsky-refund.mapper';
import { VONHALSKY_FINISHED_CLAIM_STATUSES } from '../mappers/vonhalsky-claim.mapper';
import { VONHALSKY_FINISHED_RETURN_STATUSES } from '../mappers/vonhalsky-return.mapper';
import { VonHalskyClaimDecider, type PayVonHalskyClaim } from './vonhalsky-claim-decider';
import { VonHalskyClaimReader } from './vonhalsky-claim-reader';
import { readVonHalskyRefundPayment } from './vonhalsky-refund-payments';
import { VonHalskyRefundReader } from './vonhalsky-refund-reader';
import { VonHalskyReturnDecliner } from './vonhalsky-return-decliner';
import { VonHalskyReturnReader } from './vonhalsky-return-reader';

/** InPost answers 400 above this page size. */
export const VONHALSKY_MAX_ORDER_PAGE = 30;

/** Bounds one call, so that a window that lies far from the start of the list cannot hold a job for minutes. */
const MAX_WINDOW_REQUESTS = 40;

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
    RefundFeedReader,
    RefundPaymentReader,
    ReturnSourceReader,
    ReturnDecliner,
    BuyerReturnCommentReader,
    ComplaintResponder,
    OrderCancelPreflight
{
  readonly terminalRawStatuses = [
    ...new Set([...VONHALSKY_FINISHED_RETURN_STATUSES, ...VONHALSKY_FINISHED_CLAIM_STATUSES]),
  ];
  readonly declineReasonCodes = VONHALSKY_RETURN_REJECT_CODES;
  /** InPost's list can change, so it is read when an operator needs it. */
  readonly complaintRejectReasons: readonly string[] = [];

  protected readonly refunds: VonHalskyRefundReader;
  protected readonly returns: VonHalskyReturnReader;
  protected readonly claims: VonHalskyClaimReader;
  /** Set only by the class that may send refunds. */
  protected readonly payClaim: PayVonHalskyClaim | null = null;
  private readonly logger = new Logger(VonHalskyOrderSourceAdapter.name);

  constructor(
    protected readonly connectionId: string,
    protected readonly organizationId: string,
    protected readonly client: IVonHalskyHttpClient,
    private readonly now: () => Date = (): Date => new Date(),
  ) {
    this.refunds = new VonHalskyRefundReader(connectionId, organizationId, client);
    this.returns = new VonHalskyReturnReader(connectionId, organizationId, client, this.refunds);
    this.claims = new VonHalskyClaimReader(connectionId, organizationId, client, this.refunds);
  }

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
    const refunds = await this.refunds.listOrderRefunds(input.externalOrderId);
    return refunds.flatMap((refund) => toVonHalskyRefundObservation(refund) ?? []);
  }

  async checkOrderCancel(input: { externalOrderId: string }): Promise<OrderCancelPreflightAnswer> {
    const [order, refunds] = await Promise.all([
      this.readOrder(input.externalOrderId),
      this.refunds.listOrderRefunds(input.externalOrderId),
    ]);
    return decideVonHalskyOrderCancel(order, refunds);
  }

  listRefundFeed(input: RefundFeedInput): Promise<RefundFeedOutput> {
    return this.refunds.listSettledSince(input.fromCursor);
  }

  readRefundPayment(query: SourceRefundPaymentQuery): Promise<SourceRefundPayment | null> {
    return readVonHalskyRefundPayment(query, this.returns, this.claims, this.refunds);
  }

  async listReturnFeed(): Promise<ReturnFeedOutput> {
    const items = await this.returns.listWaiting();
    return { items: [...items, ...(await this.listWaitingClaims())], nextCursor: null };
  }

  getReturn(input: { externalReturnId: string }): Promise<IncomingReturn> {
    const claim = parseVonHalskyClaimId(input.externalReturnId);
    return claim === null
      ? this.returns.readIncomingReturn(input.externalReturnId)
      : this.claims.readIncomingReturn(claim);
  }

  declineReturn(command: ReturnDeclineCommand): Promise<ReturnDeclineResult> {
    if (parseVonHalskyClaimId(command.externalReturnId) !== null) {
      return Promise.reject(
        new ReturnDeclineRejectedBySourceError(
          command.externalReturnId,
          'This is a claim. Reject it with a decision about the claim',
        ),
      );
    }
    return new VonHalskyReturnDecliner(this.organizationId, this.client, this.returns).declineReturn(
      command,
    );
  }

  async listComplaintRejectReasons(): Promise<ComplaintRejectReason[]> {
    return (await this.claimDecider().listRejectReasons()).map(({ code, description }) => ({
      code,
      label: description ?? code,
    }));
  }

  /** The manifest says that InPost has no such question, so the UI does not ask it. */
  answerComplaintItemReturn(): Promise<void> {
    return Promise.reject(
      new ComplaintRefusedByChannelError(
        'InPost cannot ask the buyer to send the item back. Write to the buyer, and then decide the claim',
      ),
    );
  }

  decideComplaint(command: ComplaintDecisionCommand): Promise<void> {
    return this.claimDecider().decide(command);
  }

  getBuyerReturnComments(input: { externalOrderId: string }): Promise<BuyerReturnComment[]> {
    return this.returns.readComments(input.externalOrderId);
  }

  private claimDecider(): VonHalskyClaimDecider {
    return new VonHalskyClaimDecider(this.organizationId, this.client, this.claims, this.payClaim);
  }

  /** The claims are a second list. When only that one fails, the returns still come in. */
  private async listWaitingClaims(): Promise<ReturnFeedItem[]> {
    try {
      return await this.claims.listWaiting();
    } catch (error) {
      this.logger.error(
        `The InPost Von Halsky claims cannot be read, and the next poll tries again ` +
          `[connectionId=${this.connectionId}]: ${error instanceof Error ? error.message : String(error)}`,
      );
      return [];
    }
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

  private unusableDate(date: string): OrderSyncStartUnavailableError {
    return new OrderSyncStartUnavailableError(
      `"${date}" is not a date that order sync can start from (connection: ${this.connectionId})`,
    );
  }
}
