/**
 * Order Record Domain Entity
 *
 * Represents a persisted order record in OpenLinker. Stores minimal order data
 * (OrderRecord + SyncState) for retry/debug support without re-polling source systems.
 * Order snapshot is PII-aware (respects OL_STORE_PII configuration).
 *
 * @module domain/entities
 */
import type {
  OrderBundleComponent,
  OrderBundleLine,
  RawMultipackLine,
} from '../types/order-bundle-line.types';
import {
  componentLineIdsFor,
  componentRefsFor,
  type ComponentLineRef,
  expandBundleLines,
  type LineExpansion,
  type PhysicalLine,
} from '@openlinker/core/products';
import type { HoldReason } from '@openlinker/core/order-lifecycle';
import type { OrderRecordStatus } from '../types/order-record.types';
import { readDeliveryKind, type DeliveryKind } from '../types/delivery-kind.types';
import type { OrderSyncStatus, SyncAttempt } from '../types/order-sync.types';
import { PaymentStatusValues } from '../types/payment-status.types';
import type { PaymentStatus } from '../types/payment-status.types';
import type { PaymentMethod } from '../types/payment-method.types';
import type { CodToCollect } from '../types/cod-to-collect.types';
import {
  findUnmatchedLineEdits,
  type OrderEdits,
  type UnmatchedLineEdit,
} from '../types/order-edits.types';
import { decodeBuyerTaxIdColumn } from '../types/buyer-tax-id.types';
import { decodeBuyerNoteColumn } from '../types/buyer-note.types';
import type { BuyerNote } from '../types/buyer-note.types';
import type { BuyerTaxId } from '../types/buyer-tax-id.types';
import type { FulfillmentRollupState } from '../types/order-fulfillment.types';
import { readDeliverBy } from '../types/order-delivery-window.types';
import type { OrderDispatchWindow, OrderItem, PriceTaxTreatment } from '../types/order.types';
import type { OrderAmendmentChange } from '../order-amendment-diff';
import { REDACTED_PLACEHOLDER } from '../order-address-redaction';
import type { DestinationRoutingBlockReason } from '../types/destination-routing-block.types';
import type { FulfillmentRoutingSkipReason } from '../types/fulfillment-routing-eligibility.types';
import type { AuthorityAttentionEntry } from '@openlinker/core/fulfillment-authority';
import type { FulfillmentBlock } from '@openlinker/core/fulfillment';
import type {
  SalesDocumentGateBlockReason,
  SalesDocumentUnresolvedReason,
  SalesDocumentBlockParams,
  TaxRateEra,
} from '@openlinker/core/sales-documents';
import { OrderStatusValues } from '../types/order.types';
import type { PaymentWriteback } from '../types/payment-writeback.types';
import type { ShippingNotice } from '../types/shipping-notice.types';
import type { OrderStatus } from '../types/order.types';

export type { OrderSyncStatus, SyncAttempt } from '../types/order-sync.types';

/**
 * Order Record Domain Entity
 *
 * Stores minimal order data for retry/debug support. Order snapshot contains
 * the full order data (PII-aware), and syncStatus tracks sync state per destination.
 *
 * recordStatus='awaiting_mapping': snapshot holds raw IncomingOrder (external refs, no internal IDs).
 * recordStatus='ready': snapshot holds resolved Order (internal product/variant IDs).
 *
 * `syncAttempts` is the per-destination append-only history; the constructor
 * defaults it to `[]` so existing call sites that pre-date the column compile
 * unchanged (the field is hydrated from the JSONB column by the repository).
 *
 * Neither `syncStatus` nor `syncAttempts` is ever sourced from an ingestion
 * payload: no order source reports OL's own destination sync state, and
 * `updateSyncStatus` is their sole writer, so the ingestion path passes `[]`
 * and the upsert excludes both columns entirely (#2140). A record handed back
 * by that upsert therefore reports both empty whatever the row holds.
 */
export class OrderRecord {
  constructor(
    public readonly internalOrderId: string,
    public readonly customerId: string | null,
    public readonly sourceConnectionId: string,
    public readonly sourceEventId: string | null,
    public readonly orderSnapshot: Record<string, unknown>,
    public readonly syncStatus: OrderSyncStatus[],
    public readonly recordStatus: OrderRecordStatus,
    public readonly createdAt: Date,
    public readonly updatedAt: Date,
    public readonly syncAttempts: SyncAttempt[] = [],
    /**
     * Derived marketplace dispatch (ship-by) deadline (#927) — the `.to` of the
     * source dispatch window, denormalized to a top-level column so the orders
     * list can sort/filter on the SLA without parsing the snapshot. `null` when
     * the source exposes no dispatch SLA. Re-derived on every persist so a
     * re-pulled order with a changed window stays fresh.
     */
    public readonly dispatchByAt: Date | null = null,
    /**
     * Per-order fulfillment rollup (#1108) — a denormalized projection of the
     * order's shipment lifecycle, pushed from the shipping context via
     * `updateFulfillmentState`. `null` ≡ `not-shipped` (no backfill needed).
     * Lets the orders list show/filter "has this shipped?" without reaching
     * into the shipping context.
     *
     * Never sourced from an ingestion payload: no order source reports a
     * fulfillment state, and `updateFulfillmentState` is the column's sole
     * writer, so the ingestion path leaves this field at its `null` default
     * and the upsert excludes the column entirely (#2101).
     */
    public readonly fulfillmentState: FulfillmentRollupState | null = null,
    /**
     * Operator-facing reason the item resolution failed at ingestion (#1689),
     * set alongside `recordStatus = 'awaiting_mapping' | 'source_deleted'`.
     * `null` for a `'ready'` record, or a historical row predating the column.
     */
    public readonly mappingFailureReason: string | null = null,
    /**
     * Order analytics read-model scalars (#1985) — denormalized from
     * `order.placedAt` / `order.totals` at persist time, mirroring the
     * `dispatchByAt`/`fulfillmentState` precedent so downstream aggregates
     * (#1987/#1988) can filter/bucket without parsing `orderSnapshot`.
     *
     * `placedAt`: the buyer's true order time (#926); `null` when the source
     * didn't expose one. No universal fallback here — `findEarliestOrderDateByConnection`
     * (#2083) falls back to `createdAt` for its own coverage-window purpose via an
     * explicit `COALESCE`, but the FX rate-date resolver (`OrderFxStampService`,
     * ADR-040) reads this field with no fallback: `createdAt` is OpenLinker's
     * ingestion instant, not the sale date, and substituting it would stamp a
     * rate against a day the buyer never transacted on. Each consumer decides.
     */
    public readonly placedAt: Date | null = null,
    /**
     * ISO 4217 currency code from `order.totals.currency`. `null` only for a
     * historical row predating this column (backfilled otherwise).
     */
    public readonly currency: string | null = null,
    /**
     * Whether `order.totals` is gross or net (#1985 [G]). `null` means the
     * source did not assert it — this must never be defaulted by a consumer;
     * an unasserted-tax-treatment order is not comparable to one that is.
     */
    public readonly taxTreatment: PriceTaxTreatment | null = null,
    /**
     * `order.totals.total`, denormalized so revenue aggregates read a plain
     * indexed column instead of casting a JSONB path on every query.
     */
    public readonly totalAmount: number | null = null,
    /**
     * Instant the source reported this order cancelled (#1984). `null` = never
     * cancelled (or a historical row the backfill migration could not derive a
     * proxy timestamp for). Independent of `recordStatus` — an order can be
     * `ready` (all items resolved) and cancelled at the same time. Set once
     * and never cleared: `markCancelled` is the sole writer of this column
     * and applies a first-write-wins (`COALESCE`) update, so the
     * first-observed instant survives every later re-persist.
     */
    public readonly cancelledAt: Date | null = null,
    /**
     * Why OpenLinker issued no fiscal document for this order (#2100, ADR-041
     * decision 11), or `null` when nothing is blocking it — including the
     * ordinary cases of "already invoiced", "no invoicing connection", and
     * "waiting for its trigger condition". Independent of `recordStatus`: an
     * order can be `ready` and fully `synced` while still carrying a block.
     *
     * Level-triggered: `AutoIssueTriggerService` re-decides it on EVERY order
     * transition and `updateSalesDocumentBlock` writes the answer through,
     * `null` included — so a reason never outlives the misconfiguration that
     * caused it. Deliberately NOT round-tripped through the repository's
     * `toOrm`, for the same reason as `cancelledAt`: that writer is the single
     * owner of all three `salesDocument*` columns.
     */
    public readonly salesDocumentBlockReason: SalesDocumentGateBlockReason | null = null,
    /**
     * The routing reason that travelled alongside a `'unresolved-routing'` block
     * (ADR-041 §107) — today always `'ambiguous-connection-no-primary'`. `null`
     * for every other block reason and for an unblocked order. This is the value
     * the operator-facing copy keys on, because "routing was unresolved" is not
     * actionable while "no primary invoicing connection" is.
     */
    public readonly salesDocumentUnresolvedReason: SalesDocumentUnresolvedReason | null = null,
    /**
     * PII-FREE elaboration of `salesDocumentBlockReason` (ids and counts only,
     * e.g. "3 invoicing connections, none marked primary"), rendered verbatim to
     * the operator. `null` when the reason needs no elaboration.
     */
    public readonly salesDocumentBlockDetail: string | null = null,
    /**
     * Reporting currency the order's total was stamped into (#2124, ADR-040).
     * `null` ≡ NOT stamped — the canonical test, since `exchangeRateId` is
     * legitimately `null` on the same-currency path. Written only by
     * `stampFxIfAbsent`; the ingestion upsert omits the column.
     */
    public readonly reportingCurrency: string | null = null,
    /**
     * The order total expressed in `reportingCurrency`, rounded to 2dp.
     * `null` whenever `reportingCurrency` is (the group CHECK guarantees the
     * pair moves together).
     */
    public readonly reportingTotalAmount: number | null = null,
    /**
     * `exchange_rates.id` the conversion used; `null` when the order's own
     * currency already equalled the reporting currency, so no rate was needed.
     */
    public readonly exchangeRateId: string | null = null,
    /**
     * Which published day's rate the stamp was taken against (an `FxRateRule`
     * value). A bare `string` rather than the union: this is read back out of
     * the database, and a value written by a newer deployment must surface
     * as-is rather than be coerced or dropped. Set by the intent claim too, so
     * a non-null `fxRule` does NOT imply the order is stamped.
     */
    public readonly fxRule: string | null = null,
    /**
     * Instant the stamp attempt reached a terminal answer. `null` while an
     * attempt is still deferred to the retry job.
     */
    public readonly fxStampedAt: Date | null = null,
    /**
     * The reporting currency pinned at the FIRST stamp attempt, before any rate
     * lookup — so a retry or the sweep stamps against the same currency the
     * inline attempt resolved even if the system setting changed in between.
     */
    public readonly fxIntendedCurrency: string | null = null,
    /**
     * Instant an operator marked this order packed (#2287). A plain operator
     * FACT, not a state: it is deliberately independent of `recordStatus`,
     * `fulfillmentState`, `slaState` and `OrderHealth`, and carries no pack
     * policy (no scan verification, no dispatch gating) per ADR-045. It is
     * therefore meaningful for 100% of orders, including `omp_fulfilled` ones
     * OpenLinker never dispatches. `null` = not packed.
     *
     * Single-writer, like `cancelledAt` and the FX columns: only the guarded
     * `markPacked` / `clearPacked` statements write it, and the ingestion
     * upsert excludes it entirely, so a re-poll can never reset it.
     */
    public readonly packedAt: Date | null = null,
    /**
     * The OL user id of whoever marked this order packed (#2287). Moves as one
     * group with `packedAt` — a repeat mark is a no-op replay, so the FIRST
     * actor is preserved. No FK to `users`: a deleted user leaving a dangling
     * id the UI renders raw is the honest outcome for an audit fact.
     */
    public readonly packedByUserId: string | null = null,
    /**
     * Instant OpenLinker last observed the SOURCE amend this order after it was
     * already ingested (#2283) — a line removed, added or re-quantified, or the
     * shipping address edited. `null` = never observed amended.
     *
     * An internal FACT, not a lifecycle state: it appears in no status union, no
     * relay event and no health bucket, and nothing is gated on it. It exists
     * because ingestion overwrites `orderSnapshot` wholesale, so before this the
     * amendment left no trace whatsoever.
     *
     * Single-writer, like `cancelledAt` / `packedAt` / the FX columns: only the
     * narrow `recordAmendment` statement writes it, and the ingestion upsert
     * excludes it, so the re-poll that DETECTS the amendment cannot also erase it.
     */
    public readonly lastAmendedAt: Date | null = null,
    /**
     * What changed at that instant (#2283) — the most recent observation only,
     * not a history. Moves as one group with `lastAmendedAt`.
     *
     * PII-free by construction: line ids, SKUs and quantities verbatim, and for
     * an address change only the NAMES of the fields that moved. It is persisted
     * and rendered to operators, so carrying address values would put buyer PII
     * into a second store with none of the `OL_STORE_PII` discipline the snapshot
     * itself has.
     */
    public readonly lastAmendmentChanges: OrderAmendmentChange[] | null = null,
    /**
     * When the current sales-document hold started (#2248 / #2245 F4), or
     * `null` when the order has never been held.
     *
     * Appended at the END of the parameter list rather than beside the three
     * `salesDocument*` fields above: this is a positional constructor, and
     * inserting mid-list would silently shift every argument after it at each
     * of its call sites.
     *
     * Written only by `updateSalesDocumentBlock`, like the reason columns it
     * belongs with, and stamped on the `none -> blocked` transition alone so it
     * measures the whole episode rather than the latest reason within it.
     */
    public readonly salesDocumentBlockedAt: Date | null = null,
    /**
     * When the current hold ended, cleared whenever a new one starts. The pair
     * with `salesDocumentBlockedAt` always describes one episode, which is what
     * lets a timeline say the order was held and then released - the reason
     * itself is gone by then.
     */
    public readonly salesDocumentBlockReleasedAt: Date | null = null,
    /**
     * `'pre-rollout'` for an order that arrived before per-line tax rates
     * existed (#2256); `null` for everything after. Never an operator-facing
     * state - no surface renders it.
     *
     * READ (#2245 review) by the invoicing gate and the write-path guard, which
     * exempt a pre-rollout order so it issues exactly as it did before the epic
     * (ADR-063 § Consequences). Without that read the marker was write-only and
     * the promise was unimplemented: every already-ingested uninvoiced order
     * would have become permanently un-issuable the moment strict enforcement
     * was switched on.
     *
     * Excluded from any net-revenue figure rather than presented as a confirmed
     * rate: its tax was whatever the provider defaulted to, and there is
     * nothing to back-compute from.
     */
    public readonly taxRateEra: TaxRateEra | null = null,
    /**
     * Reason of the order's currently-open hold (#2340), or `null` when nothing
     * holds it — the denormalised projection of `order_holds`, read by the
     * derived lifecycle phase (#2307) and its SQL twin (#2309).
     *
     * **`order_holds` is the authority; this is a cache.** No hold GATE reads
     * it (the epic's L4 exit criterion); a gate calls `IOrderHoldService`.
     *
     * Coerced with `isHoldReason` on read, never defaulted — an unrecognised
     * persisted value must surface as "not a hold reason" rather than silently
     * becoming `operator`, which would attribute a machine's hold to a human.
     *
     * **Appended at the tail, and its position must not move.** This
     * constructor is positional with defaulted parameters; inserting a field
     * anywhere before it silently retypes a positional argument at every
     * construction site, `toDomain`'s own call included. It was last when
     * #2340 landed; `omsAttention` (#2352) was appended after it when the two
     * Wave-2 bodies merged, so the pair must now be passed in this order.
     */
    public readonly activeHoldReason: HoldReason | null = null,
    /**
     * The OMS inert states currently reported against this order (#2352), one
     * entry per reporting producer. Empty when nothing is reported.
     *
     * Read-only projection of the `omsAttention` jsonb, already coerced through
     * `readAuthorityAttentionEntries` — so an entry written by a newer release
     * and then rolled back is absent here rather than present-and-unrenderable,
     * which is spec §4.4 S2-5 ("an unrecognised state degrades safely") held at
     * the mapping boundary instead of at every consumer.
     *
     * Unlike `ReturnRecord`, this entity exposes NO `attentionReasons()`
     * accessor joining a derived half, because an order has no derived half —
     * every order-scoped state (A3-X, UF-L, RS-S) is a work-object fact that
     * must be stored. Adding one for symmetry would create an accessor whose
     * body can only ever be `this.omsAttention.map(...)`, and a consumer would
     * reasonably read its existence as evidence that some order state IS
     * derived.
     *
     * Appended LAST for the same reason every field above it was: this is a
     * positional constructor, so a field inserted in the middle would silently
     * shift every caller's argument by one.
     */
    public readonly omsAttention: readonly AuthorityAttentionEntry[] = [],
    /**
     * Buyer tax identifier as the source reported it (#2599), in the column's
     * three-state encoding: `null` = the source asserted nothing, `''` = the
     * source asserted the buyer has none, otherwise the id.
     *
     * Read through {@link buyerTaxIdState}, never bare: a `!== null` test on
     * this field reports true for the asserted-none row, which is the one
     * reading the three-state encoding exists to prevent.
     *
     * Appended at the end of this positional constructor, like every field
     * before it - inserting mid-list would shift every argument after it at
     * each call site.
     */
    public readonly buyerTaxId: string | null = null,
    /**
     * Stable hash of this order's SHIPPING address (#2395), stamped at
     * ingestion from the live, un-redacted `Order`. `null` when the order
     * carries no shipping address.
     *
     * It exists because `RoutingShipTo`'s degraded arm (`OL_STORE_PII=false`)
     * needs a `locationHash`, and neither of the two things a consumer would
     * reach for can supply one:
     *
     * - Hashing the persisted `orderSnapshot` address is WRONG under hash-only
     *   mode: that address has already been through `redactAddress`, so the
     *   hash collapses to ONE value per country, shared by every order in the
     *   install. It looks correct - a plausible 64-hex string - while silently
     *   grouping the whole catalogue of orders together.
     * - `customer_address_projections` are keyed by CUSTOMER, not by order, so
     *   they cannot answer "the address on THIS order".
     *
     * Deliberately NOT PII-gated (see the writer in `OrderRecordService`): it
     * is a one-way hash, and gating it would null it exactly on the
     * deployments the degraded arm exists to serve.
     *
     * Appended LAST for the same reason every field above it was: this is a
     * positional constructor, so a field inserted mid-list would silently
     * shift every argument after it at each construction site.
     */
    public readonly shippingAddressHash: string | null = null,
    /**
     * How `totalAmount` ALONE expresses tax, when that diverges from
     * `taxTreatment` (#2829/#2832). Mirrors `OrderTotals.totalTaxTreatment` -
     * see that field's doc comment for the full rationale (a PrestaShop order
     * prices its LINES net but its TOTAL gross, so one flag cannot describe
     * both). `null` means "same as `taxTreatment`"; every reader of the total's
     * own inclusivity (today: `SalesDocumentViewService.toOrderFacts`, feeding
     * the `orderTotalGross` sales-document rule condition) MUST read
     * `totalTaxTreatment ?? taxTreatment`, exactly as `toSalesDocumentOrderFacts`
     * does from the live `Order` - the gate and this projection must agree, or
     * a PrestaShop order would be routed as gross while the operator-facing
     * surface still reports it `net-priced`.
     */
    public readonly totalTaxTreatment: PriceTaxTreatment | null = null,
    /**
     * The `sales_document_rules` row that decided this order's document kind
     * (#3186), or `null` when no rule engine match produced the route (a
     * country default, the pre-#2170 single-primary fallback, or no route at
     * all). Independent of `salesDocumentBlockReason` — a rule can decide the
     * kind while issuance is still blocked for an unrelated reason, so the two
     * columns are never coupled to one another's null-ness.
     *
     * Level-triggered like the three `salesDocumentBlock*` fields above, but by
     * ONE caller: `AutoIssueTriggerService` re-decides it on every order
     * transition and `updateSalesDocumentBlock` writes the answer through,
     * `null` included — so an edited or deleted rule stops being named as the
     * reason on the very next transition rather than outliving the decision it
     * made. A caller that decided only the block (the manual-issue clear) says
     * `{action: 'preserve'}` instead and leaves this column untouched. No FK:
     * a reference by value, like every other cross-aggregate reference in this
     * tree (`order_changes.orderId`, `refund_records`'s siblings).
     *
     * Deliberately NOT round-tripped through `toOrm` — same reason as
     * `salesDocumentBlockReason`: `persistOrder` runs BEFORE the auto-issue
     * gate on every ingestion, so mapping it here would null the column and
     * then immediately re-set it, racing a peer transition's own write.
     *
     * Appended LAST for the same reason every field above it was: this is a
     * positional constructor, so a field inserted mid-list would silently
     * shift every argument after it at each construction site.
     */
    public readonly salesDocumentMatchedRuleId: string | null = null,
    /**
     * Why OpenLinker deliberately did not route this order to the pack bench
     * while the OMS is on (#3455; also #3487 / #3488), or `null` when it was
     * routed, has not been decided, or the OMS is off. Not a hold - a skipped
     * order follows today's path - which is what separates it from the
     * `fulfillmentBlock*` columns.
     *
     * Level-triggered by the ingestion intercept and NOT round-tripped through
     * `toOrm`, for the `salesDocumentBlockReason` reason: `persistOrder` runs
     * before the intercept on every ingestion. Appended LAST: positional
     * constructor.
     */
    public readonly fulfillmentRoutingSkipReason: FulfillmentRoutingSkipReason | null = null,
    /**
     * Why fulfilment routing HOLDS this order with no work object explaining it
     * (#2396), or `null`. #3485 made it readable: with the OMS on, a refused,
     * address-less or failed route waits in OpenLinker, and the operator needs
     * to see why. Read from `fulfillmentBlockReason` / `fulfillmentBlockDetail`;
     * an unrecognised reason reads as `null`.
     *
     * NOT round-tripped through `toOrm` — sole writer `updateFulfillmentBlock`,
     * for the `salesDocumentBlockReason` reason. Appended LAST: positional
     * constructor.
     */
    public readonly fulfillmentBlock: FulfillmentBlock | null = null,
    /**
     * How the buyer pays (#3294), denormalized from the ingested order so a
     * query never expands JSONB. `null` means the source reported nothing - the
     * state of every row that predates the column, which is deliberately not
     * back-filled (ADR-039's precedent for a field that predates its own
     * migration). Read through {@link paymentMethodOrUnknown}, never bare: a
     * `null` and an explicit `'unknown'` mean the same thing to every consumer.
     *
     * Written only on the `'ready'` path (`upsertWithLineItems`), like the
     * analytics scalars. Appended LAST: positional constructor.
     */
    public readonly paymentMethod: PaymentMethod | null = null,
    /**
     * How a fulfilment routing decision narrowed this order's destination
     * fan-out (#2703 / #2704), or `null` when it narrowed nothing — which is
     * every order on every install today, since no production caller populates
     * `OrderSyncRequest.destinationConnectionIds` yet.
     *
     * Appended at the tail for the reason every field above it was: this is a
     * positional constructor, so a field inserted mid-list would silently shift
     * every caller's argument by one, `toDomain`'s own call included.
     *
     * Written only by `updateDestinationRoutingBlock` and coerced on read, so an
     * unrecognised value reads as `null` rather than widening the union.
     */
    public readonly destinationRoutingBlockReason: DestinationRoutingBlockReason | null = null,
    /**
     * PII-free elaboration of the reason above — connection ids and counts only.
     * Moves as one group with `destinationRoutingBlockReason`.
     */
    public readonly destinationRoutingBlockDetail: string | null = null,
    /**
     * The buyer's checkout note (#3538), encoded like `buyerTaxId`: `NULL` =
     * not asserted OR not stored, `''` = the source asserted none, otherwise the
     * text. Read through {@link buyerNoteState}, never bare.
     *
     * PII-gated at persistence: under `OL_STORE_PII=false` the text is not
     * stored (the column stays `NULL`) while {@link hasBuyerNote} is still
     * written. Written only on the `'ready'` path. Appended LAST: positional
     * constructor.
     */
    public readonly buyerNote: string | null = null,
    /**
     * Whether the source reported a non-empty buyer note, denormalized for the
     * list filter and badge. NOT PII-gated: it carries no content. `false`
     * covers both "no note" and "unknown"; {@link buyerNoteState} tells them
     * apart when the text is stored.
     */
    public readonly hasBuyerNote: boolean = false,
    /**
     * When an operator first marked the note read (#3538). Sole writer
     * `markBuyerNoteRead`; never round-tripped through the upsert.
     */
    public readonly buyerNoteReadAt: Date | null = null,
    /** Who marked it read; moves with {@link buyerNoteReadAt} in one statement. */
    public readonly buyerNoteReadByUserId: string | null = null,
    /**
     * ISO-3166 alpha-2 country of the shipping address (#3538, D7), `null` when
     * the order has no (or an unparsable) shipping address - unknown, never a
     * default. Country is not PII and survives address redaction.
     */
    public readonly shippingCountry: string | null = null,
    /** Billing-address counterpart of {@link shippingCountry}. */
    public readonly billingCountry: string | null = null,
    /**
     * How many OTHER, earlier orders the same resolved customer identity has in
     * OpenLinker (#3538, D7). Computed OL-side at ingestion, never read from a
     * channel; `null` (unknown) when the order has no resolved customer.
     */
    public readonly buyerOrderCount: number | null = null,
    /**
     * When the buyer note's text last CHANGED while a different text was
     * already stored (N-22). `null` = never changed (the first arrival of a
     * note is not a change). Lets the order Activity say a note was edited
     * after it was read at the bench; bench acknowledgements are not reset, so
     * nothing else tells the operator the text moved under them. Written only
     * by the ingestion upsert's CASE; never round-tripped from the entity.
     */
    public readonly buyerNoteChangedAt: Date | null = null,
    /**
     * The channel's own snapshot (#3542), when {@link orderSnapshot} is the
     * EFFECTIVE view (overlay merged in). `null` means the two are the same
     * object - an order with no edits, and every record `persistOrder` builds.
     * Read through {@link channelSnapshot}, never bare. Appended LAST:
     * positional constructor.
     */
    private readonly channelSnapshotRaw: Record<string, unknown> | null = null,
    /**
     * What an operator changed after import (#3542), already merged into
     * {@link orderSnapshot}. Sole writer `applyOrderEdit`; excluded from every
     * ingestion statement so a re-poll cannot erase it. Appended LAST.
     */
    public readonly orderEdits: OrderEdits | null = null,
    /**
     * The bundle definitions that applied to this order's lines at ingestion
     * (#3607, ADR-083 decision 2), already coerced. `null` means no expansion
     * was recorded, so the physical list equals the commercial one. Sole
     * writer `freezeLineExpansion`; excluded from every ingestion statement.
     * Read through {@link physicalItems}, never bare. Appended LAST.
     */
    public readonly lineExpansion: LineExpansion | null = null,
    /**
     * Per-destination payment writeback record (#3963): whether a payment that
     * arrived after a shop got this order has reached that shop. Keyed by
     * destination connection id. Sole writers are the two narrow repository
     * methods (`claimPaymentWriteback`, `recordPaymentWriteback`); never
     * round-tripped through `toOrm`. Already coerced through
     * `readPaymentWriteback`. Appended LAST: positional constructor.
     */
    public readonly paymentWriteback: PaymentWriteback = {},
    /**
     * The values behind {@link salesDocumentBlockDetail} (#3866), coerced on
     * read; `null` when the block has none or predates the column. Appended
     * LAST: positional constructor.
     */
    public readonly salesDocumentBlockParams: SalesDocumentBlockParams | null = null,
    /**
     * When the buyer data retention rule hid the order (#4289); `null` = visible.
     * Sole writer `hideForBuyerDataRetention`. Appended LAST: positional constructor.
     */
    public readonly hiddenAt: Date | null = null,
    /**
     * When the buyer's personal data was erased (#4289); `null` = not erased.
     * Sole writer `erasePersonalDataForRetention`. Appended LAST.
     */
    public readonly personalDataErasedAt: Date | null = null,
    /**
     * When the source's retention period removed the buyer's data (#4178);
     * `null` = not redacted. Sole writer `redactBuyerData`. Appended LAST.
     */
    public readonly buyerDataRedactedAt: Date | null = null,
    /**
     * What each connection answered to "this order shipped" (#4383), keyed by
     * connection id. Display state, not a retry gate. Sole writer
     * `recordShippingNotice`; never round-tripped through `toOrm`. Already
     * coerced through `readShippingNotice`.
     */
    public readonly shippingNotice: ShippingNotice = {},
    /**
     * This order is a present (#4368). Sole writer `setGiftOrder`; `false`
     * for every order that predates the column. Appended LAST.
     */
    public readonly isGiftOrder: boolean = false,
    /**
     * Whether the buyer asked for an invoice at checkout (#4437). `null` = the
     * source did not say - every row that predates the column, and every
     * source but the ones that state it. Never read as `false`. Written only
     * on the `'ready'` path, like {@link paymentMethod}. Appended LAST.
     */
    public readonly buyerWantsInvoice: boolean | null = null,
    /**
     * Unread buyer-message threads on this order (#3608). Denormalised; sole
     * writer `setUnreadBuyerMessages` (buyer-messages service). Never read
     * from a source and never written by ingestion. Appended LAST.
     */
    public readonly unreadBuyerMessages: number = 0
  ) {}

  /**
   * Whether the buyer's personal data is already gone from this order, by an
   * erasure (#4289) or a source retention redaction (#4178). Pure derivation of
   * two loaded fields (ADR-011); the one predicate a caller asks instead of
   * naming either column, so a third way to lose the data cannot be forgotten.
   */
  get isBuyerDataGone(): boolean {
    return this.personalDataErasedAt !== null || this.buyerDataRedactedAt !== null;
  }

  /**
   * The buyer note in its three domain states, decoded from the column's
   * encoding. Pure derivation of an already-loaded field (ADR-011). Under
   * hash-only mode the text is not stored, so this reads `undefined` even when
   * {@link hasBuyerNote} is `true`.
   */
  get buyerNoteState(): BuyerNote {
    return decodeBuyerNoteColumn(this.buyerNote);
  }

  /**
   * The snapshot exactly as the channel reported it (#3542). The persisted
   * column is always this; {@link orderSnapshot} is this with the operator's
   * edits merged over it. Use it for what the channel charged or changed
   * (source-amendment diff, FX stamp, analytics) and for anything WRITTEN back
   * to the column - a read-modify-write through the effective view would
   * persist an edit into the channel original.
   */
  get channelSnapshot(): Record<string, unknown> {
    return this.channelSnapshotRaw ?? this.orderSnapshot;
  }

  /**
   * Line edits whose line id the channel no longer reports (renamed or dropped
   * by a re-ingestion). Kept in the overlay, never silently dropped.
   */
  get unmatchedLineEdits(): UnmatchedLineEdit[] {
    return findUnmatchedLineEdits(this.channelSnapshot, this.orderEdits);
  }

  /** An edit that no longer applies and needs the operator's eye (list badge). */
  get editsNeedAttention(): boolean {
    return this.unmatchedLineEdits.length > 0;
  }

  /** Whether an operator has edited this order in OpenLinker (#3542). */
  get isEditedInOpenLinker(): boolean {
    const edits = this.orderEdits;
    if (edits === null) return false;
    // A discount that was removed leaves a zero overlay behind (the history
    // still lists it); on its own that is not "edited".
    return (
      edits.address !== undefined ||
      edits.deliveryMethod !== undefined ||
      (edits.lines !== undefined && Object.keys(edits.lines).length > 0) ||
      (edits.discount !== undefined && Number(edits.discount.amount) > 0)
    );
  }

  /**
   * The payment method with the unreported case folded into `'unknown'`
   * (#3294). Pure derivation of an already-loaded field (ADR-011).
   *
   * The only intended read of {@link paymentMethod}: it keeps "the source did
   * not say" and "the adapter could not map it" from ever being told apart by a
   * caller, because no caller may act differently on the difference - and
   * neither may pre-fill a COD amount or choose an invoice payment form.
   */
  get paymentMethodOrUnknown(): PaymentMethod {
    return this.paymentMethod ?? 'unknown';
  }

  /**
   * The buyer tax id in its three domain states, decoded from the column's
   * encoding. Pure derivation of an already-loaded field (ADR-011).
   *
   * This is the only intended read of {@link buyerTaxId}. It exists so no
   * consumer has to remember that `''` is a value rather than an absence, and
   * so the encoding stays a detail of this context: nothing outside it needs to
   * know which sentinel means what.
   */
  get buyerTaxIdState(): BuyerTaxId {
    return decodeBuyerTaxIdColumn(this.buyerTaxId);
  }

  /**
   * Typed, fail-safe read of the order's neutral payment status (#928) from the
   * snapshot. Pure derivation of an already-loaded field (ADR-011): no I/O, no
   * mutation. Centralises the `orderSnapshot.paymentStatus` key + narrowing in
   * the owning context so cross-context consumers (e.g. the #938 shipping
   * dispatch gate) bind to a typed contract rather than the snapshot's internal
   * JSON layout. Returns `undefined` when the source didn't populate payment
   * (graceful degradation — PrestaShop / legacy orders) or the stored value
   * isn't a recognised status.
   */
  get paymentStatus(): PaymentStatus | undefined {
    const value = this.orderSnapshot.paymentStatus;
    return typeof value === 'string' && (PaymentStatusValues as readonly string[]).includes(value)
      ? (value as PaymentStatus)
      : undefined;
  }

  /**
   * Typed, fail-safe read of the buyer's email (#2361) from the snapshot. Pure
   * derivation of an already-loaded field (ADR-011), mirroring {@link paymentStatus}
   * — it centralises the `orderSnapshot.customerEmail` key + narrowing in the
   * owning context so a cross-context consumer (the automation send-email
   * executor) binds to a typed contract rather than the snapshot's JSON layout.
   *
   * Returns `undefined` under `OL_STORE_PII=false` (the field is never written),
   * and for a source that supplies no buyer email. Callers must treat that as
   * "OpenLinker does not have an address to send to" and say so, never as an
   * empty string — a silently-skipped email is indistinguishable from one that
   * was never configured.
   */
  get buyerEmail(): string | undefined {
    const value = this.orderSnapshot.customerEmail;
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }

  /**
   * The order's number in the channel it came from (#3554) - Allegro's
   * checkout-form id, a PrestaShop reference, a WooCommerce order number - the
   * same value the order page shows as "Order #". This, not the internal
   * `ol_order_*` id, is what a buyer or an operator can look the order up by.
   * `undefined` when the source reported none (Erli sets no order number).
   * Pure derivation of the already-loaded snapshot (ADR-011).
   */
  get orderNumber(): string | undefined {
    const value = this.orderSnapshot.orderNumber;
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
  }

  /**
   * The buyer's name as the source reported it (#3553), billing address first,
   * then shipping. Pure derivation of the already-loaded snapshot (ADR-011).
   *
   * `undefined` under `OL_STORE_PII=false`: the snapshot's addresses are then
   * redacted to a placeholder and carry no name, which this getter treats as
   * ABSENT rather than returning the placeholder. A caller must render its own
   * fallback, never an empty string or the redaction marker.
   */
  get buyerName(): string | undefined {
    for (const key of ['billingAddress', 'shippingAddress'] as const) {
      const raw = this.orderSnapshot[key];
      if (typeof raw !== 'object' || raw === null) continue;
      const address = raw as Record<string, unknown>;
      const first = typeof address.firstName === 'string' ? address.firstName.trim() : '';
      const last = typeof address.lastName === 'string' ? address.lastName.trim() : '';
      const name = `${first} ${last}`.trim();
      if (name.length === 0 || name.includes(REDACTED_PLACEHOLDER)) continue;
      return name;
    }
    return undefined;
  }

  /**
   * Typed, fail-safe read of the marketplace-sourced COD collect amount (#1435)
   * from the snapshot. Pure derivation of an already-loaded field (ADR-011): no
   * I/O, no mutation. Mirrors the {@link paymentStatus} getter — centralises the
   * `orderSnapshot.codToCollect` key + narrowing so the shipping dispatch gate
   * binds to a typed contract, not the JSON layout. Returns `undefined` when the
   * source didn't supply it (prepaid orders, legacy/non-Allegro COD) or the
   * stored value isn't a well-formed `{ amount, currency }` pair.
   */
  get codToCollect(): CodToCollect | undefined {
    const value = this.orderSnapshot.codToCollect;
    if (typeof value !== 'object' || value === null) {
      return undefined;
    }
    const { amount, currency } = value as Record<string, unknown>;
    return typeof amount === 'string' && typeof currency === 'string'
      ? { amount, currency }
      : undefined;
  }

  /**
   * Typed, fail-safe read of the source-side delivery method id (#1791) from
   * the snapshot. Pure derivation of an already-loaded field (ADR-011): no
   * I/O, no mutation. Mirrors {@link paymentStatus} / {@link codToCollect} —
   * centralises the `orderSnapshot.shipping.methodId` key so cross-context
   * consumers (the delivery-routing-resolution projection) bind to a typed
   * contract, not the JSON layout. Same key the shipping dispatch seam
   * (`ShipmentDispatchInput.sourceDeliveryMethodId`) resolves against.
   * Returns `null` when the order carries no shipping method (the source
   * didn't expose one, or the snapshot predates the field).
   */
  get sourceDeliveryMethodId(): string | null {
    const shipping = this.orderSnapshot.shipping;
    if (typeof shipping !== 'object' || shipping === null) {
      return null;
    }
    const { methodId } = shipping as Record<string, unknown>;
    return typeof methodId === 'string' ? methodId : null;
  }

  /**
   * Typed, fail-safe read of the source-side delivery method's human label
   * (#1792) from the snapshot (`orderSnapshot.shipping.methodName`). Pure
   * derivation of an already-loaded field (ADR-011): no I/O, no mutation.
   * Mirrors {@link sourceDeliveryMethodId} — the delivery-rider heuristic keys
   * mainly on this label (a marketplace method id is typically opaque). Returns
   * `null` when the source exposed no label or the snapshot predates the field.
   */
  get sourceDeliveryMethodName(): string | null {
    const shipping = this.orderSnapshot.shipping;
    if (typeof shipping !== 'object' || shipping === null) {
      return null;
    }
    const { methodName } = shipping as Record<string, unknown>;
    return typeof methodName === 'string' ? methodName : null;
  }

  /** Locker or courier, for the account's default carrier (ADR-093). `null` = not known. */
  get deliveryKind(): DeliveryKind | null {
    const point = this.orderSnapshot.pickupPoint;
    return readDeliveryKind({
      methodId: this.sourceDeliveryMethodId,
      methodName: this.sourceDeliveryMethodName,
      hasPickupPoint: typeof point === 'object' && point !== null,
    });
  }

  /**
   * Typed, fail-safe read of the ESTIMATED flag on the source dispatch window
   * (#1776) from the snapshot (`orderSnapshot.dispatchTime.estimated`). Pure
   * derivation of an already-loaded field (ADR-011): no I/O, no mutation.
   * Mirrors {@link paymentStatus} / {@link codToCollect} - centralises the
   * `orderSnapshot.dispatchTime` key + narrowing so the HTTP layer binds to a
   * typed boolean rather than casting the untrusted JSONB inline. `true` only
   * when the source marked the ship-by an OL-side estimate (Erli); `false` for
   * a malformed value, a missing window, or a marketplace-authoritative
   * deadline (Allegro).
   */
  get dispatchByEstimated(): boolean {
    const value = this.orderSnapshot.dispatchTime;
    if (typeof value !== 'object' || value === null) {
      return false;
    }
    return (value as Partial<OrderDispatchWindow>).estimated === true;
  }

  /** Until when the channel promised the delivery (#4663); `null` when it did not say. */
  get deliverBy(): Date | null {
    return readDeliverBy(this.orderSnapshot.deliveryTime);
  }

  /**
   * True once the source has reported this order cancelled (#1984). Pure
   * derivation of an already-loaded field (ADR-011): no I/O, no mutation.
   */
  get isCancelled(): boolean {
    return this.cancelledAt !== null;
  }

  /**
   * True when the source asserted it ships this order itself (#3636: Allegro
   * One Fulfillment, Amazon FBA). Read from the snapshot, where ingestion
   * persists it; absent means "not asserted", never "the seller ships".
   * Pure derivation of an already-loaded field (ADR-011).
   */
  get isFulfilledBySource(): boolean {
    return this.orderSnapshot.fulfilledBySource === true;
  }

  /**
   * True once a reporting-currency figure has landed on this row (#2125). Pure
   * derivation of an already-loaded field (ADR-011).
   *
   * Reads `reportingCurrency`, NOT `exchangeRateId` (legitimately `null` on the
   * same-currency path) and NOT `fxStampedAt` (which a TERMINAL attempt also
   * writes, with no figure attached).
   */
  get isFxStamped(): boolean {
    return this.reportingCurrency !== null;
  }

  /**
   * Typed, fail-safe read of the order's own (native) currency and total from
   * the snapshot (#2125). Pure derivation of an already-loaded field (ADR-011):
   * no I/O, no mutation. Mirrors {@link codToCollect} - centralises the
   * `orderSnapshot.totals` keys so the FX stamp binds to a typed contract
   * rather than the snapshot's JSON layout.
   *
   * Deliberately NOT routed through `orderFromReadySnapshot`: that accessor
   * asserts `recordStatus === 'ready'` and throws when the buyer address is
   * PII-redacted, so a hash-only deployment (`OL_STORE_PII=false`) would lose
   * every FX stamp over a field the stamp does not read. `totals` is written by
   * BOTH persist paths and is never PII-gated.
   *
   * Returns `undefined` unless both halves are well-formed - a total with no
   * currency cannot be converted, and a currency with no total has nothing to
   * convert.
   */
  get nativeTotals(): { amount: number; currency: string } | undefined {
    // The CHANNEL's figure on purpose (#3542): the FX stamp states what the
    // buyer was charged, and an operator edit does not change that.
    const value = this.channelSnapshot.totals;
    if (typeof value !== 'object' || value === null) {
      return undefined;
    }
    const { total, currency } = value as Record<string, unknown>;
    return typeof total === 'number' && Number.isFinite(total) && typeof currency === 'string'
      ? { amount: total, currency }
      : undefined;
  }

  /**
   * Typed, fail-safe read of the order's own lines (#3171) from the snapshot.
   * Pure derivation of an already-loaded field (ADR-011): no I/O, no mutation.
   * Mirrors {@link codToCollect} / {@link nativeTotals} - centralises the
   * `orderSnapshot.items` key + narrowing in the owning context, so a
   * cross-context consumer binds to a typed contract rather than the snapshot's
   * JSON layout.
   *
   * `id` is the address the rest of the platform already keys on: it is the
   * value `reservations.orderLineId`, `shipment_lines.lineId`,
   * `FulfillmentWorkLine.orderLineId` and `ReturnLine.resolvedOrderLineId` all
   * hold - un-FK-able by construction, because `order_records` has no lines
   * table.
   *
   * An element missing any REQUIRED member of {@link OrderItem} is dropped
   * rather than coerced, and a malformed or absent `items` yields `[]`. A
   * partial line is worse than a missing one for every consumer: they join on
   * `id` and arithmetic on `quantity` / `price`, so a line carrying `undefined`
   * in either would silently resolve or compute wrong. `[]` therefore means
   * "no usable lines", never "the order has none" - a caller that must tell
   * those apart reads `orderSnapshot.items` itself.
   */
  get orderItems(): OrderItem[] {
    return OrderRecord.readItems(this.orderSnapshot);
  }

  /**
   * The lines exactly as the channel reported them (#3520), ignoring operator
   * edits. A line the operator removed (edited to 0) is gone from
   * {@link orderItems}, but its frozen components are still needed to release
   * what it held.
   */
  private get channelItems(): OrderItem[] {
    return OrderRecord.readItems(this.channelSnapshot);
  }

  private static readItems(snapshot: Record<string, unknown>): OrderItem[] {
    const value = snapshot.items;
    if (!Array.isArray(value)) {
      return [];
    }
    return value.filter((item): item is OrderItem => {
      if (typeof item !== 'object' || item === null) {
        return false;
      }
      const { id, productId, quantity, price } = item as Record<string, unknown>;
      return (
        typeof id === 'string' &&
        id.length > 0 &&
        typeof productId === 'string' &&
        typeof quantity === 'number' &&
        Number.isFinite(quantity) &&
        typeof price === 'number' &&
        Number.isFinite(price)
      );
    });
  }

  /**
   * The physical line list (#3607, ADR-083): {@link orderItems} with every
   * bundle line expanded to its frozen components. Pure derivation of already
   * loaded fields (ADR-011). Every stock, reservation, routing and decrement
   * site reads this; documents, the channel and the destination mirror keep the
   * commercial {@link orderItems}. Follows a later quantity edit of the bundle
   * line, because only the per-unit composition is frozen.
   */
  get physicalItems(): PhysicalLine<OrderItem>[] {
    return expandBundleLines(this.orderItems, this.lineExpansion?.definitions ?? []);
  }

  /**
   * The raw channel lines sold as several units of one product (#3624). Read
   * from the unresolved snapshot, because a held order has no resolved items.
   * Which of them is HELD is the caller's question (the reason code is persisted
   * on `mappingFailureReason`); this only reports the shape.
   */
  get rawMultipackLines(): RawMultipackLine[] {
    const value = this.orderSnapshot.items;
    if (!Array.isArray(value)) {
      return [];
    }
    const lines: RawMultipackLine[] = [];
    for (const item of value as unknown[]) {
      if (typeof item !== 'object' || item === null) {
        continue;
      }
      const { id, name, packQuantity, productRef } = item as Record<string, unknown>;
      const ref = productRef as Record<string, unknown> | null | undefined;
      if (
        typeof id === 'string' &&
        typeof packQuantity === 'number' &&
        packQuantity > 1 &&
        ref !== null &&
        ref !== undefined &&
        typeof ref.type === 'string' &&
        typeof ref.externalId === 'string'
      ) {
        lines.push({
          itemId: id,
          name: typeof name === 'string' ? name : null,
          packQuantity,
          productRef: {
            type: ref.type as RawMultipackLine['productRef']['type'],
            externalId: ref.externalId,
          },
        });
      }
    }
    return lines;
  }

  /**
   * The channel offers that the lines of this order name, each one once. Read
   * from the unresolved snapshot, because a held order has no resolved items.
   */
  get rawOfferIds(): string[] {
    const { items } = this.orderSnapshot;
    const ids = (Array.isArray(items) ? (items as unknown[]) : []).flatMap((item) => {
      const ref = (item as { productRef?: { type?: unknown; externalId?: unknown } | null } | null)
        ?.productRef;
      return ref?.type === 'offer' && typeof ref.externalId === 'string' ? [ref.externalId] : [];
    });
    return [...new Set(ids)];
  }

  /**
   * The bundle lines of this order with their frozen components (#3624). Empty
   * when the order carries no bundle. Pure derivation of the frozen expansion.
   */
  get bundleLines(): OrderBundleLine[] {
    const definitions = this.lineExpansion?.definitions ?? [];
    if (definitions.length === 0) {
      return [];
    }
    const byVariant = new Map(
      definitions.filter((d) => d.lineId === undefined).map((d) => [d.variantId, d])
    );
    const physical = this.physicalItems;
    const lines: OrderBundleLine[] = [];
    for (const item of this.orderItems) {
      const definition = item.variantId === undefined ? undefined : byVariant.get(item.variantId);
      if (definition === undefined) {
        continue;
      }
      const components = physical
        .filter((line) => line.parentLineId === item.id)
        .map((line) => {
          const component: OrderBundleComponent = {
            lineId: line.id,
            variantId: line.variantId ?? '',
            productId: line.productId,
            quantity: line.quantity,
            perUnit: item.quantity > 0 ? line.quantity / item.quantity : line.quantity,
          };
          if (line.giftSlot === true) {
            component.giftSlot = true;
            if (line.giftDocumentForm !== undefined) {
              component.giftDocumentForm = line.giftDocumentForm;
            }
          }
          return component;
        });
      lines.push({
        lineId: item.id,
        bundleVariantId: definition.variantId,
        version: definition.version,
        components,
      });
    }
    return lines;
  }

  /**
   * The physical line ids a commercial line stands for: its component ids when
   * it is a bundle line, otherwise just `[lineId]`. How the order-edit
   * follow-ups reach the works, holds and decrements of a bundle line - nothing
   * recovers a bundle line id by splitting a component id.
   */
  componentLineIdsOf(lineId: string): string[] {
    return componentLineIdsFor(lineId, this.orderItems, this.lineExpansion?.definitions ?? []);
  }

  /**
   * The components of one bundle line with their units per bundle unit; empty
   * for a line that is not a bundle. The order-edit follow-ups scale by it.
   */
  componentsOfLine(lineId: string): ComponentLineRef[] {
    // Looked up in the channel lines too: an edit to 0 drops the line from
    // orderItems, and the follow-ups must still release its components.
    const items = this.orderItems.some((i) => i.id === lineId)
      ? this.orderItems
      : this.channelItems;
    return componentRefsFor(lineId, items, this.lineExpansion?.definitions ?? []);
  }

  /**
   * Typed, fail-safe read of the order's neutral lifecycle status (#1596) from
   * the snapshot. Pure derivation of an already-loaded field (ADR-011): no I/O,
   * no mutation. Mirrors {@link paymentStatus} — lets the #1596 auto-issuance
   * race gate re-check the order's LIVE status against a typed contract rather
   * than the snapshot's internal JSON layout. Returns `undefined` when the
   * source didn't populate status or the stored value isn't a recognised
   * `OrderStatus`.
   */
  get status(): OrderStatus | undefined {
    const value = this.orderSnapshot.status;
    return typeof value === 'string' && (OrderStatusValues as readonly string[]).includes(value)
      ? (value as OrderStatus)
      : undefined;
  }
}
