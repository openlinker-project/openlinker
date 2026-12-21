/**
 * Return Line Domain Entity
 *
 * One line of a return: what is coming back, how much of it has actually
 * arrived, and what became of it (#2327, ADR-060).
 *
 * Anemic and fully `readonly` per ADR-011 — no state mutation, no transition
 * guard, no derived stage. The counters are the model: `quantityAdvised >=
 * quantityReceived >= quantityRestocked + quantityScrapped`, enforced by a DB
 * CHECK (`CHK_return_lines_quantity_ordering`) rather than by a method here, so
 * no caller — including one that bypasses this context — can persist an
 * impossible line. Counters express partial receipt and partial disposition
 * natively; a per-line status could not.
 *
 * `custodyState` / `moneyState` / `disposition` land at their defaults and are
 * NOT driven by this slice (Wave 2).
 *
 * @module domain/entities
 */
import type {
  ReturnCustodyState,
  ReturnDisposition,
  ReturnItemCondition,
  ReturnMoneyState,
  ReturnSetAsideReason,
} from '../types/return-line.types';
import type { RefundReason } from '@openlinker/core/orders/types';

export class ReturnLine {
  constructor(
    /** Opaque uuid — a line is never referenced from outside the aggregate. */
    public readonly id: string,
    public readonly returnId: string,
    public readonly lineIndex: number,
    public readonly externalLineId: string | null,
    /** Nullable by design — no `order_records` lines table exists to point at. */
    public readonly resolvedOrderLineId: string | null,
    /**
     * Catalogue identity denormalized from the resolved order line at the
     * moment `resolvedOrderLineId` was claimed (#3450) — `OrderItem.productId`
     * / `OrderItem.variantId`, carried onto the line so restock target
     * resolution (`ReturnCustodyService`) never needs a live order-snapshot
     * read of its own. `resolvedVariantId` can be null even when
     * `resolvedProductId` is set, because `OrderItem.variantId` is itself
     * optional on the source order line.
     */
    public readonly resolvedProductId: string | null,
    public readonly resolvedVariantId: string | null,
    public readonly offerId: string | null,
    public readonly sku: string | null,
    public readonly name: string | null,
    public readonly reason: RefundReason,
    public readonly quantityAdvised: number,
    public readonly quantityReceived: number,
    public readonly quantityRestocked: number,
    public readonly quantityScrapped: number,
    public readonly custodyState: ReturnCustodyState,
    public readonly moneyState: ReturnMoneyState,
    public readonly disposition: ReturnDisposition | null,
    public readonly receivedAt: Date | null,
    public readonly disposedAt: Date | null,
    public readonly note: string | null,
    public readonly createdAt: Date,
    public readonly updatedAt: Date,
    /** The source's own reason code, verbatim (#4624). `reason` stays the reporting axis. */
    public readonly sourceReasonCode: string | null = null,
    /** The source's own label for that reason, when it sends one. */
    public readonly sourceReasonLabel: string | null = null,
    /** #4624 E3: the latest condition grade recorded on a receipt. */
    public readonly condition: ReturnItemCondition | null = null,
    /** #4624 E3: why units were parked without a disposition, and how many. */
    public readonly setAsideReason: ReturnSetAsideReason | null = null,
    public readonly quantitySetAside: number = 0,
    /** #4624 E3: units found in the parcel beyond the source's announcement. */
    public readonly quantityAdvisedExtra: number = 0,
    /**
     * #4624 E2: the marketplace commission claim filed for this line, its id
     * and status verbatim (never interpreted), and when OpenLinker filed it.
     */
    public readonly commissionClaimId: string | null = null,
    public readonly commissionClaimStatus: string | null = null,
    public readonly commissionClaimedAt: Date | null = null
  ) {}
}
