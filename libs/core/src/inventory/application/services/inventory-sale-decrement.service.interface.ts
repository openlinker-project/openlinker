/**
 * Inventory Sale Decrement Service Interface (#3453)
 *
 * Lowers a routed work's sold quantities in the product master that owns each
 * line, exactly once per line.
 *
 * The work and the order arrive as ARGUMENTS: `inventory` must not import
 * `orders` (`OrdersModule` imports `InventoryModule`, so the edge back would
 * close a module cycle) nor reach into `fulfillment`'s tables. The worker handler
 * composes both reads, the #3171 precedent. The order's attention verdict is
 * likewise REPORTED rather than written — the handler writes it through
 * `IOrderRecordService`.
 *
 * @module libs/core/src/inventory/application/services
 */
import type {
  InventorySaleDecrementReason,
  InventorySaleDecrementStatus,
  SaleDecrementAttention,
} from '../../domain/types/inventory-sale-decrement.types';

/** One sold work line. */
export interface SaleDecrementLineInput {
  readonly orderLineId: string;
  readonly productId: string;
  /** `null` for a product-level line (no variant). */
  readonly productVariantId: string | null;
  /** Units sold — always positive; the service negates it for the write. */
  readonly quantity: number;
  /**
   * Ledger reason the decrement is recorded under (#3939). Absent means `sale`;
   * the worker sets `gift` for a line that is a gift, so stock history tells a
   * free unit from a sold one. The decrement itself is identical.
   */
  readonly movementReason?: 'sale' | 'gift';
  /**
   * Set on a COMPONENT line of a bundle expanded by OpenLinker: the bundle's own
   * product. A storefront sale of that bundle lowered the bundle product in the
   * shop, not this component, so the source-is-owner skip applies only when the
   * shop itself composes the bundle natively (it then took the components out).
   */
  readonly bundleProductId?: string;
}

export interface DecrementForWorkInput {
  readonly orderId: string;
  readonly workId: string;
  /**
   * The connection the order was ingested through. A line whose owner IS this
   * connection is skipped: a storefront order already lowered its own shop's
   * stock, and lowering it again would count one sale twice.
   */
  readonly orderSourceConnectionId: string;
  /**
   * Product masters the order was already created in before it was routed. A
   * line one of them owns is skipped for the same reason as the source's own:
   * that master lowered its stock when it took the order (#4540).
   */
  readonly ownersHoldingOrder?: readonly string[];
  /**
   * Connections whose own stock moved for the COMMERCIAL line of this order - the
   * storefront that sold it, or the destination the order was mirrored into.
   * A bundle COMPONENT owned by one of them is lowered unless that connection
   * composes the bundle natively (`bundleProductId`). Defaults to the order
   * source. A holder in `ownersHoldingOrder` but not here keeps the plain skip:
   * the path that mirrored the order into it already lowered its components.
   */
  readonly bundleLineOwners?: readonly string[];
  /**
   * When set, only lines this connection owns are touched; any other line
   * (another owner, or no owner OpenLinker can name) is left alone, with no row
   * and no outcome. The mirrored-order path (OMS off) uses it: the order was
   * created in this one master, and only its own stock is OpenLinker's to lower.
   */
  readonly onlyOwnerConnectionId?: string;
  /** The work's OL location, used only to pick positions — never sent to an adapter. */
  readonly locationId: string | null;
  readonly lines: readonly SaleDecrementLineInput[];
}

/** What happened to one line this run. */
export interface SaleDecrementLineOutcome {
  readonly orderLineId: string;
  readonly status: InventorySaleDecrementStatus;
  readonly reason: InventorySaleDecrementReason | null;
  readonly ownerConnectionId: string | null;
  /** True when this run crossed the adapter boundary for the line. */
  readonly attempted: boolean;
}

export interface DecrementForWorkResult {
  readonly lines: readonly SaleDecrementLineOutcome[];
  /**
   * Lines left `retryable` — failed before the boundary for a transient reason.
   * The caller throws a retryable error when this is non-empty, and the next run
   * re-claims exactly these lines.
   */
  readonly retryableLineIds: readonly string[];
  /**
   * Lines whose decrement SETTLED (applied, deduplicated or skipped) but whose
   * advisory hold could not be consumed afterwards (#3480, #3491 review). The
   * decrement itself is durable and must never be undone for this — the caller
   * throws a retryable error instead, and the NEXT run's replay path re-enters
   * the consume against the now-settled row, which is idempotent
   * (`releaseHeld` is guarded on `held`). Without reporting this, a failed
   * close is permanent: nothing else in the system re-enters it, and the
   * order's `published` reservation keeps subtracting from ATP for a sale the
   * master already lowered.
   */
  readonly holdCloseFailedLineIds: readonly string[];
  /** The order's attention verdict, folded over ALL its decrement rows. */
  readonly attention: SaleDecrementAttention;
}

export interface IInventorySaleDecrementService {
  /**
   * Lower one routed work's sold quantities in each line's owning product master.
   *
   * Never re-sends a line whose claim already exists in any non-`retryable`
   * state, so a replay, a re-poll or a job retry cannot decrement twice.
   * Infrastructure faults (the database) propagate; per-line business and
   * adapter outcomes never do.
   */
  decrementForWork(input: DecrementForWorkInput): Promise<DecrementForWorkResult>;
}
