/**
 * Order Ingestion Service Interface
 *
 * Defines the contract for marketplace order ingestion (cursor-based) and
 * order hydration + routing.
 *
 * @module libs/core/src/orders/application/interfaces
 */

import type { OrderFeedEventType } from '@openlinker/core/orders';
import type { MarketplaceOrdersImportPayloadV1 } from '@openlinker/core/sync';
import type { FulfillmentBlock } from '@openlinker/core/fulfillment';
import type { OrderSyncRequest, OrderSyncResult } from './order-sync.service.interface';
import type { FulfillmentRoutingSkipReason } from '../../domain/types/fulfillment-routing-eligibility.types';

export interface OrderIngestionOptions {
  cursorKey: string;
  limit: number;
  eventTypes?: OrderFeedEventType[];
}

export interface OrderIngestionResult {
  fetched: number;
  enqueued: number;
  nextCursor: string | null;
  committed: boolean;
  skippedDueToLock: boolean;
}

export interface OrderImportPageResult {
  fetched: number;
  enqueued: number;
  /** True when this page was the last one of the run. */
  done: boolean;
  /** Another import page held the connection's import lock; the caller should retry. */
  skippedDueToLock: boolean;
}

/**
 * Why an operator's "send to packing" (#4463) did not route the order. Nothing
 * was written for any of these except a skip reason, which is persisted because
 * it is the current, true answer to "why is this order not on the pack bench?".
 */
export const SendOrderToPackingRefusalValues = [
  /** The order is cancelled. */
  'order-cancelled',
  /** The order already shipped, so there is nothing left to pack. */
  'order-shipped',
  /** The order still waits for product mapping; its snapshot cannot be routed. */
  'order-not-ready',
  /** The order is held for a fraud review (#3597); release the hold first. */
  'order-in-fraud-review',
  /**
   * Nobody routes orders: no connection claims the sourcing authority, the
   * claim is ambiguous, or the claimant has no router wired.
   */
  'no-router',
  /** The routing rules could not be read, so whether another system ships it is unknown. */
  'routing-unknown',
] as const;

export type SendOrderToPackingRefusal = (typeof SendOrderToPackingRefusalValues)[number];

/**
 * The outcome of re-running the ingestion routing path for an order that was
 * already ingested (#4463). Never silent: every arm says what happened.
 */
export type SendOrderToPackingResult =
  /** Work was created; each id is a `FulfillmentWork` now offered to its holder. */
  | { readonly status: 'routed'; readonly workIds: readonly string[] }
  /** The order already has non-cancelled work. Nothing was created. */
  | { readonly status: 'already-routed' }
  /** Routing ran and held the order; the block is persisted and says why. */
  | { readonly status: 'held'; readonly block: FulfillmentBlock }
  /** OpenLinker deliberately leaves this order on today's path (#3455). */
  | { readonly status: 'skipped'; readonly reason: FulfillmentRoutingSkipReason }
  | { readonly status: 'refused'; readonly reason: SendOrderToPackingRefusal }
  | { readonly status: 'order-not-found' };

export interface SendOrderToPackingOptions {
  /**
   * The operator confirms they will not pack this order in the shop that
   * already has it (#4463). Lifts ONLY the `mirrored-before-routing` skip, the
   * guard against a second shipment: every other skip and refusal still applies.
   * A taken-over order publishes no hold and enqueues no sale decrement: the
   * shop's own order flow already lowered its stock.
   */
  readonly takeOverFromShop?: boolean;
  /** Who asked; logged when the take-over lifts the guard. */
  readonly actorUserId?: string;
}

export interface IOrderIngestionService {
  /**
   * Re-run the SAME routing path ingestion runs, for an order that was already
   * ingested (#4463): the skip rules, router selection, `route()`, the dispatch
   * and sale-decrement enqueues and the persisted block / skip outcome. Never
   * mirrors the order to destinations; an order routing does not take stays
   * where it is. Never throws for a modelled outcome.
   */
  sendOrderToPacking(
    internalOrderId: string,
    options?: SendOrderToPackingOptions
  ): Promise<SendOrderToPackingResult>;


  /**
   * Read ONE page of an order import over a date window (newest-first history,
   * or a range the operator asked for), enqueue the orders it holds, and - when
   * the source says there is more - enqueue the next page. Never reads or moves
   * the live feed cursor (#4228).
   *
   * @throws OrderSyncStartUnavailableError when the source cannot read a window.
   */
  importOrderWindow(
    connectionId: string,
    payload: MarketplaceOrdersImportPayloadV1
  ): Promise<OrderImportPageResult>;

  /**
   * Poll marketplace feed, enqueue downstream sync jobs, and commit cursor safely.
   */
  ingestOrders(connectionId: string, options: OrderIngestionOptions): Promise<OrderIngestionResult>;

  /**
   * Hydrate a marketplace order and route it to destination processor(s).
   *
   * `eventType === 'cancelled'` routes through the lifecycle relay (propagate the
   * cancel to destinations) instead of the create/update path (#1158 / #1132).
   */
  syncOrderFromSource(
    connectionId: string,
    externalOrderId: string,
    sourceEventId?: string,
    eventType?: OrderFeedEventType,
    deferralBudget?: OrderSyncRequest['deferralBudget']
  ): Promise<OrderSyncResult[]>;
}
