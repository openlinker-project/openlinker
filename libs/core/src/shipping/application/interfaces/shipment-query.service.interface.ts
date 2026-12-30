/**
 * Shipment Query Service Interface
 *
 * Read seam for the shipment HTTP API (#846). Exists so the API controller
 * depends on an `I*Service` rather than `ShipmentRepositoryPort` directly —
 * the `*RepositoryPort` cross-context import is banned in `apps/**`
 * (`scripts/check-cross-context-imports.mjs`). Keeps shipment persistence
 * intra-context; the controller sees only this interface.
 *
 * @module libs/core/src/shipping/application/interfaces
 */

import type { Shipment } from '../../domain/entities/shipment.entity';
import type { ShipmentDirection } from '../../domain/types/shipment-direction.types';
import type {
  PaginatedShipments,
  ShipmentFilters,
  ShipmentPagination,
  ShipmentSummary,
  ShipmentSummaryOptions,
} from '../../domain/types/shipment-query.types';

export interface IShipmentQueryService {
  /** Filtered, paginated list across all orders/connections (most-recent first). */
  list(filters: ShipmentFilters, pagination: ShipmentPagination): Promise<PaginatedShipments>;

  /**
   * The list's counts for the same filters (#4043): per status, processor,
   * method and connection (each with its own axis removed), stuck tracking
   * relays, shipments still to send, and the largest shared failure causes
   * across every page.
   */
  summarize(filters: ShipmentFilters, options: ShipmentSummaryOptions): Promise<ShipmentSummary>;

  /** Single shipment by internal id, or null when absent. */
  getById(id: string): Promise<Shipment | null>;

  /**
   * Most-recent non-terminal shipment for an order, or null. Serves the
   * order-detail "Shipment" panel from the domain's own "active" definition
   * (`TerminalShipmentStatusValues`) so the FE doesn't re-derive it.
   */
  getActiveByOrderId(orderId: string): Promise<Shipment | null>;

  /**
   * EVERY outbound shipment of an order, terminal ones included (#3540).
   *
   * Distinct from {@link getActiveByOrderId}, which returns only the latest
   * non-terminal row: an operator cancel must void each outstanding label and a
   * split order can carry several. Outbound only (#2373) - a return label is not
   * something the buyer's order cancellation voids.
   */
  getOutboundByOrderId(orderId: string): Promise<readonly Shipment[]>;

  /**
   * {@link getOutboundByOrderId} for a whole page of orders, in ONE query
   * (#4662). An order with no shipment is absent from the map.
   */
  getOutboundByOrderIds(orderIds: readonly string[]): Promise<Map<string, Shipment[]>>;

  /**
   * Outbound shipments for a page of `FulfillmentWork` ids, keyed by work id
   * (#2418) — the first read of the `shipments.fulfillmentWorkId` link #2402
   * persisted. Three pack-bench answers come off it: whether a parcel has
   * already shipped (the reopen refusal), the label state, and which packed
   * works are still unlabelled.
   *
   * ONE query for the whole page, never one per work — batched BEFORE any
   * loop, the `getEarliestOrderDateByConnection` (#2083) precedent, which the
   * `listActiveHoldsForWorks` worklist read already follows one context over.
   *
   * A work with no shipment is ABSENT from the map rather than present with an
   * empty array, so a caller must default (`?? []`). Same convention as
   * `listActiveHoldsForWorks`; absence here means "no outbound parcel", never
   * "the read failed".
   *
   * `direction` is REQUIRED, and the scoping is load-bearing: since #2373 a
   * return label shares this table and may name the same work, so an unscoped
   * read would let an inbound row answer "this parcel shipped". Bench callers
   * pass `'outbound'`.
   */
  findByFulfillmentWorkIds(
    workIds: readonly string[],
    direction: ShipmentDirection,
  ): Promise<Map<string, Shipment[]>>;

  /**
   * The tracking number of the order's newest OUTBOUND shipment that carries one
   * (#3553), or `null` when no shipment exists or none has a number yet. Feeds
   * the `{shipment.tracking}` automation merge field, which renders its own
   * fallback for `null`.
   *
   * Outbound only, for the reason given on {@link findByFulfillmentWorkIds}: a
   * return label shares the table and must never answer "where is my parcel".
   * A `cancelled` or `failed` shipment is skipped, since its number names a
   * parcel that never left; a `delivered` one still answers.
   */
  getLatestOutboundTrackingNumber(orderId: string): Promise<string | null>;

  /**
   * Did this order's goods already leave the building — i.e. has any of its
   * shipments claimed `Shipment.reservationConsumedAt` (#2347)?
   *
   * A DURABLE FACT, never an inference from reservation status. Asking the
   * ledger instead cannot answer it: `listHeldByOrderRecordId` returns only
   * `held` rows, so "consumed", "expired" and "never reserved" are one and the
   * same empty answer. The marker is the only thing that distinguishes them,
   * which is why the cancellation sequence (#2348) keys on it to decide not to
   * restore an order that already shipped.
   *
   * `true` when ANY shipment on the order carries the marker. Partial dispatch
   * is not modelled (`shipments` carries no line composition), so the
   * conservative reading is the one that cannot oversell.
   *
   * Folding over `findByOrderId` is DELIBERATE at today's
   * shipments-per-order cardinality — a handful of rows, already indexed by
   * `orderId`. Turning it into a repository `EXISTS` query would be a
   * `ShipmentRepositoryPort` change, which is a wider blast radius than this
   * read is worth; do not "optimise" it without noticing that cost.
   */
  hasConsumedReservations(orderId: string): Promise<boolean>;
}
