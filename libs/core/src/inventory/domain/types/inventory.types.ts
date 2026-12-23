/**
 * Inventory Domain Types
 *
 * Type definitions for inventory domain operations. Defines inventory adjustment
 * types and other inventory-related types used across the inventory domain.
 *
 * @module libs/core/src/inventory/domain/types
 */
import type { InventoryItem } from '../entities/inventory-item.entity';

/**
 * The provenance sentinel for a position OpenLinker cannot attribute to any
 * connection (ADR-058 ladder step (ii), #2317).
 *
 * Written by the `inventory.provenance.backfill` sweep onto every row that
 * predates the `sourceConnectionId` column (#2314), so step (iii) can make the
 * column `NOT NULL` and put it in the position key without a table full of
 * NULLs blocking it (#2325).
 *
 * It is a VALUE, never a wildcard. A `'legacy'` row names one position whose
 * owner is unknown — it does not match every connection, and no read may treat
 * it as such. The moment a real sync claims the position it overwrites the
 * sentinel with its own connection id, which is the correct direction: the
 * unknown becomes known and never the reverse.
 *
 * A literal rather than a UUID deliberately: the column is `text` with no FK to
 * `connections`, precisely so a value like this can exist, and a nil-UUID
 * sentinel would be indistinguishable from a real id at a glance in a support
 * session. Named here, in the domain types, so the ORM column comment, the
 * migration that added the column, the sweep and #2325 all point at one
 * declaration instead of four copies of a string literal.
 */
export const LEGACY_SOURCE_CONNECTION_ID = 'legacy';

/**
 * Why OpenLinker is adjusting the master's stock (#2368, ADR-060 / design § 7.3).
 *
 * Deliberately CLOSED and deliberately small. It exists so a master's own audit
 * trail can say what OL did rather than showing an unexplained delta, and so a
 * mismatch between OL's books and the shop's can be attributed afterwards. Only
 * values a shipped or imminent caller actually writes are members: adding one
 * later is additive, and every consumer switch closes with `assertNever`, so the
 * addition surfaces as a compile error rather than a silent fallthrough.
 *
 * `return_restock` is #2370's (`W2-33`) sole value — the units an operator put
 * back on the shelf after a return. `manual_correction` is the operator-driven
 * stock-take correction named in #2368. `order_sale` is #3453's — the units a
 * routed order sold, lowered in the product master that owns each line because,
 * with the OMS on, the order is never created there and so the master's own
 * order flow never lowers them. `order_sale_reversal` is #3479's — the exact
 * inverse, raised back into the same master when a routed, not-yet-dispatched
 * order carrying an `order_sale` decrement is cancelled.
 *
 * **Narrowed from `string` (#2368).** The field already existed as free text and
 * was written by nobody and read by nobody in this tree. An audit-bearing value
 * that any caller may spell however it likes cannot be attributed or aggregated,
 * which is the whole point of carrying it, so the vocabulary is closed. This is
 * the one source-compatibility cost of #2368 and it lands on CALLERS, never on
 * implementers: an adapter reading `adjustment.reason` as a string still
 * compiles, because a narrower type is still assignable to a string read.
 */
export const InventoryAdjustmentReasonValues = [
  'return_restock',
  'manual_correction',
  'order_sale',
  'order_sale_reversal',
  /** OpenLinker setting a bundle product's stock to what its components allow. */
  'bundle_stock',
] as const;

/**
 * Reason type derived from {@link InventoryAdjustmentReasonValues}.
 */
export type InventoryAdjustmentReason = (typeof InventoryAdjustmentReasonValues)[number];

/**
 * What the master actually DID with an adjustment (#2368).
 *
 * `deduplicated` means the adapter recognised the caller's
 * {@link InventoryAdjustment.idempotencyKey} as one it had already applied and
 * therefore applied NOTHING this time. It is a SUCCESS, not a refusal: the units
 * are already in the master's book. A caller must not count them twice.
 */
export const InventoryAdjustmentDispositionValues = ['applied', 'deduplicated'] as const;

/**
 * Disposition type derived from {@link InventoryAdjustmentDispositionValues}.
 */
export type InventoryAdjustmentDisposition =
  (typeof InventoryAdjustmentDispositionValues)[number];

/**
 * What the adapter did with the caller's idempotency key (#2368).
 *
 * `unsupported` is the load-bearing member: an adapter that CANNOT dedupe says so
 * rather than pretending. A caller retrying against such a master is retrying a
 * write that will double-apply, and it can only know that if the adapter admits
 * it — silence would read exactly like a honoured key.
 *
 * `not_requested` distinguishes "the caller supplied no key" from "the caller
 * supplied one and I ignored it". Collapsing the two would make every keyless
 * adjustment look like a dedupe failure and drown the real signal.
 */
export const InventoryIdempotencySupportValues = [
  'honoured',
  'unsupported',
  'not_requested',
] as const;

/**
 * Idempotency-support type derived from {@link InventoryIdempotencySupportValues}.
 */
export type InventoryIdempotencySupport =
  (typeof InventoryIdempotencySupportValues)[number];

/**
 * The adapter's report on one adjustment (#2368).
 *
 * Carried on {@link InventoryAdjustmentResult}, which is what
 * `InventoryMasterPort.adjustInventory` returns. **Absent means "not reported"**
 * — a pre-#2368 adapter — and a caller MUST treat that exactly as
 * `idempotency: 'unsupported'`, never as a honoured dedupe.
 */
export interface InventoryAdjustmentOutcome {
  /** Whether the delta was applied, or recognised as an already-applied repeat. */
  disposition: InventoryAdjustmentDisposition;

  /** Whether the caller's idempotency key was honoured, unsupported, or absent. */
  idempotency: InventoryIdempotencySupport;

  /**
   * When the MASTER says the stock changed.
   *
   * The master's own instant, never `new Date()` — this is a claim about what
   * happened in another system, and OL's clock is not a witness to it (the #2336
   * `declinedAt` rule, restated by #2367's custody transitions). `null` means the
   * master reported no instant, which is an honest absence rather than "now".
   */
  appliedAt: Date | null;
}

/**
 * Inventory adjustment
 *
 * Represents an inventory adjustment operation (increase or decrease).
 * Used by InventoryMasterPort for adjusting stock levels.
 */
export interface InventoryAdjustment {
  /**
   * Product ID (internal OpenLinker ID)
   */
  productId: string;

  /**
   * Variant ID (internal OpenLinker ID, optional)
   * If provided, adjustment applies to variant stock
   */
  variantId?: string;

  /**
   * Location ID (optional, for multi-location inventory)
   */
  locationId?: string;

  /**
   * Quantity to adjust (positive for increase, negative for decrease)
   */
  quantity: number;

  /**
   * Why OpenLinker is making this adjustment (optional, #2368).
   *
   * Carried to the master where the master can hold it, and logged where it
   * cannot — see {@link InventoryAdjustmentReason} for why the vocabulary is
   * closed.
   */
  reason?: InventoryAdjustmentReason;

  /**
   * Caller-minted key identifying THIS adjustment (optional, #2368).
   *
   * A retried restock must not double-increment the master's stock, and no
   * shipped master exposes a conditional or compare-and-set stock write, so the
   * de-duplication has to be the adapter's own. An adapter that can dedupe
   * recognises a repeat of this key and applies nothing, reporting
   * `disposition: 'deduplicated'`; one that cannot reports
   * `idempotency: 'unsupported'` rather than pretending.
   *
   * **Deterministic, never wall-clock** — #2370 mints
   * `return:{returnId}:{lineId}:{seq}`, so a job retry recomputes the same key.
   * A timestamped key makes every retry a fresh adjustment, which is precisely
   * the double-increment this field exists to prevent.
   *
   * Optional, because making it required would break every out-of-tree
   * `InventoryMaster` implementer's callers for a Wave-2 feature (the same
   * discipline `listExternalIdsByConnection`'s page argument was added under,
   * #2219).
   */
  idempotencyKey?: string;

  /**
   * Additional metadata (optional)
   */
  metadata?: Record<string, unknown>;
}

/**
 * One variant's COMPLETE set of reported locations, for
 * `markUnreportedLocationsStaleForSource`.
 */
export interface ReportedLocationSet {
  /** The variant key; `null` for a product-level position. */
  readonly variantKey: string | null;
  /** Every OL location the master reported this variant at in this pull. */
  readonly locationIds: readonly string[];
}

/**
 * One variant's COMPLETE set of reported locations, for
 * `markUnreportedLocationsStaleForSource`.
 */
export interface ReportedLocationSet {
  /** The variant key; `null` for a product-level position. */
  readonly variantKey: string | null;
  /** Every OL location the master reported this variant at in this pull. */
  readonly locationIds: readonly string[];
}

/**
 * Inventory filters for list queries
 */
export interface InventoryFilters {
  productId?: string;
  productVariantId?: string;
  locationId?: string;
  /**
   * Restrict the read to positions attributed to one connection (#2320).
   *
   * Repository-level only — no request DTO exposes it, and
   * `IInventoryQueryService` passes the filter object through opaquely. It
   * inherits this method's existing truthy-check semantics: an empty string is
   * indistinguishable from an absent filter and both mean "no provenance axis".
   * That is deliberate rather than a gap — there is no caller wanting to select
   * unattributed rows through this seam, and `''` is not a legal provenance
   * value, so no reachable query loses meaning.
   *
   * Strict equality, never the claim predicate {@link ProvenanceScope}
   * describes: a filtered READ that silently returned another connection's
   * unattributed rows would misreport whose stock the operator is looking at.
   */
  sourceConnectionId?: string;
  /**
   * Leave out positions marked stale (the master no longer reports them).
   * Absent keeps every row, so existing callers read what they always did.
   *
   * The OMS router sets it (#3481): it acts on the quantity, so a row the
   * #2322 / #3206 repairs staled, or one of a product deleted at the master
   * (#1689), must not count units that no longer exist.
   */
  excludeStale?: boolean;
}

/**
 * The provenance axis a write-path lookup or a staleness prune is scoped to
 * (#2320, ADR-058 decision (4)).
 *
 * An OBJECT rather than a bare string because the two fields are meaningless
 * apart: `sourceConnectionId` names the connection, and
 * `includeUnattributedProvenance` says whether rows nobody has claimed yet
 * count as this connection's. #2322 imports this same type, so keep the shape
 * and the field names stable.
 *
 * **NULL and `'legacy'` are ONE class — "unattributed".** A row that predates
 * the provenance column carries NULL until the #2317 sweep stamps
 * {@link LEGACY_SOURCE_CONNECTION_ID} on it; both mean the same thing ("no
 * connection has claimed this position"), so treating them as one class is what
 * makes the sweep's progress irrelevant to correctness here. Neither value is a
 * wildcard: the class is claimable, not matchable-by-everyone, and a row bearing
 * a RIVAL connection's id is never in it.
 */
export interface ProvenanceScope {
  /** The claiming connection. Matched with strict equality. */
  sourceConnectionId: string;
  /**
   * When true, rows whose provenance is NULL or `'legacy'` are treated as
   * belonging to `sourceConnectionId` — the claim rule above. When false, only
   * rows already stamped with that exact id match.
   */
  includeUnattributedProvenance: boolean;
}

/**
 * Pagination parameters for inventory queries
 */
export interface InventoryPagination {
  limit: number;
  offset: number;
}

/**
 * Paginated inventory items result
 */
export interface PaginatedInventoryItems {
  items: InventoryItem[];
  total: number;
}

/**
 * Per-variant stock facts summed across all live positions — the REPOSITORY
 * layer's shape.
 *
 * Returned by `InventoryRepositoryPort.findAvailabilityByVariantIds`, which
 * returns only matched rows. It is deliberately the narrower half of
 * {@link VariantAvailability}: the repository can sum positions, but it holds
 * neither the reservation ledger nor the per-destination buffer, so it cannot
 * answer available-to-promise. Splitting the two shapes (#2323) is what lets
 * `availableToPromise` be REQUIRED on the service-layer row without asking
 * persistence to populate a number it is in no position to know.
 */
export interface VariantStockRow {
  productVariantId: string;
  totalAvailable: number;
  /** Distinct NON-NULL locations. A pooled position (locationId NULL) counts 0, so 0 does NOT mean "no rows". */
  locationCount: number;
  /**
   * Number of live (non-stale) inventory rows for the variant, pooled ones
   * included (#3851). `positionCount === 0` is what means "no position / stock
   * never synced"; `locationCount` cannot say that.
   */
  positionCount: number;
  /**
   * `MAX(updatedAt)` across the variant's live positions (#2321) — when the
   * stock facts behind `totalAvailable` were last written.
   *
   * Additive, mirroring the `ProductStockAggregate.stockUpdatedAt` sibling.
   * `null` never occurs on a repo-returned row (a row exists only because a
   * position exists); the shape allows it for the service layer's zero-filled
   * entries, where "no positions" legitimately means "nothing was observed".
   * `IAvailabilityService` carries it through as `PromisableQuantity.observedAt`.
   */
  stockUpdatedAt?: Date | null;
}

/**
 * Per-variant inventory availability summed across all locations, plus the
 * available-to-promise answer (#2323, ADR-061).
 *
 * Returned by `IInventoryQueryService.getAvailabilityByVariantIds`, which
 * zero-fills entries for variants that have no inventory rows.
 *
 * Used by the bulk-wizard master-pull resolver (#792 PR 3).
 */
export interface VariantAvailability extends VariantStockRow {
  /**
   * Units OpenLinker will promise for this variant in the GLOBAL scope
   * (#2323) — `max(0, totalAvailable − Σ olReserved[published])`, with no
   * per-destination buffer applied, because a global read has no destination
   * whose cushion it could defensibly borrow. A publishing caller applies the
   * channel Control downstream through
   * `IAvailabilityService.applyPublishControls`, so nothing double-buffers.
   *
   * **`null` means OpenLinker does not know** (`provenance: 'unknown'` — the
   * reservation-ledger read failed), never "zero". A publishing caller MUST
   * suppress its write on `null` rather than fall back to `totalAvailable`:
   * falling back publishes the un-reserved quantity, overselling by exactly
   * the outstanding holds. A variant with no positions at all carries `0`,
   * which is a *known* zero (see `toPromisableQuantity`).
   *
   * Required rather than optional so a publishing caller cannot silently keep
   * reading `totalAvailable` while believing it honours reservations.
   */
  availableToPromise: number | null;
  /**
   * `true` for a bundle (#3931): it has no positions of its own and
   * `availableToPromise` is computed from its components, while
   * `totalAvailable` stays `0`. A caller reading `positionCount === 0` as
   * "stock not synced yet" must check this first. Absent means an ordinary
   * variant.
   */
  composedFromComponents?: boolean;
}

/**
 * Product-level stock aggregate across all of a product's inventory rows
 * (#1720 - products catalog cockpit).
 *
 * Returned by `InventoryRepositoryPort.findStockAggregatesByProductIds` and
 * `IInventoryQueryService.getProductStockAggregates`. Rows exist only for
 * products that have at least one live (non-stale) inventory row; the caller
 * decides how to treat absent products (the API layer zero-fills for display).
 */
export interface ProductStockAggregate {
  productId: string;
  totalAvailable: number;
  totalReserved: number;
  /** MAX(updatedAt) across the product's inventory rows; null never occurs on returned rows but the shape allows it for zero-filled callers */
  stockUpdatedAt: Date | null;
}

/**
 * Result of a stale-marking prune (#1478 / #1599). `markedCount` is the total
 * rows newly flagged (may exceed `variantIds.length` — multiple location rows
 * per variant); `variantIds` is the distinct set of non-null variant ids
 * flagged, used to emit the master-deletion event. Product-level rows
 * (`productVariantId = NULL`) contribute to `markedCount` but not `variantIds`.
 */
export interface PruneStaleVariantsResult {
  markedCount: number;
  variantIds: string[];

  /**
   * Whether a PRODUCT-LEVEL (NULL-variant) row was among the marked rows.
   *
   * Optional and additive: `variantIds` can only carry non-null ids, so a
   * product-level row is counted in `markedCount` and then invisible. A caller
   * that fans propagation out over `variantIds` therefore cannot tell a MIXED
   * result (variant-keyed rows staled AND the product-level one) apart from a
   * variant-only one, and drops the product-level target — the stock stays
   * published at its last pooled value.
   *
   * Set by `markLocationlessStaleForSource`, whose RETURNING scan already sees
   * the NULLs. Absent means "not reported", never "no product-level row", so a
   * writer that does not populate it keeps its pre-existing behaviour exactly.
   */
  markedProductLevel?: boolean;
}






/**
 * One physical `inventory_items` row inside a duplicate group (#2319).
 *
 * Reported so an operator can decide which row survives remediation without a
 * second query. `updatedAt` is the DB-stamped write time, which is what the
 * documented survivor rule ("highest `updatedAt` among live rows") keys on.
 */
export interface DuplicatePositionRow {
  id: string;
  availableQuantity: number;
  reservedQuantity: number;
  /** Stale rows are INCLUDED in the report — see {@link DuplicatePositionGroup}. */
  isStale: boolean;
  updatedAt: Date;
}

/**
 * A set of `inventory_items` rows sharing one inventory-position key (#2319).
 *
 * **The key is all FOUR columns** — `productId`, `productVariantId`,
 * `locationId`, `sourceConnectionId` — matched with SQL `GROUP BY` NULL-equality
 * semantics (NULLs group together, the opposite of the NULL-distinct index
 * semantics that let these rows in). Provenance is part of the key because
 * ADR-058 decision (2) is explicit that cross-source coexistence is legitimate:
 * two rows for the same product/variant/location that differ only in which
 * connection's sync owns them are NOT duplicates, and reporting them as such
 * would permanently block the #2325 `SET NOT NULL` + unique-index step on a
 * healthy multi-source install.
 *
 * **Stale rows are included on purpose.** This is stricter than the availability
 * read (which excludes `isStale` rows): a stale duplicate still occupies the
 * key and would still collide under the index #2325 creates. `liveRowCount`
 * reports how many of the group's rows are live so an operator can see whether
 * the duplication is currently double-counting available-to-promise.
 */
export interface DuplicatePositionGroup {
  productId: string;
  productVariantId: string | null;
  locationId: string | null;
  sourceConnectionId: string | null;
  /** Total rows on this key (always > 1). */
  rowCount: number;
  /** Rows on this key with `isStale = false`. */
  liveRowCount: number;
  rows: DuplicatePositionRow[];
  /**
   * Display enrichment (#3239) — resolved by `InventoryQueryService` from the
   * raw ids above, batched across the whole report's unique ids. The
   * repository never sets these; they exist so a real product/connection/
   * location name reaches the operator without a second query per row.
   *
   * `null` on `productName` means the product could not be resolved (e.g.
   * deleted) — `Product.name` is non-null, so `productName` alone carries
   * the resolution signal. `sku` is `Product.sku`'s own `string | null`
   * shape (a resolved product may genuinely carry no SKU), so `sku: null`
   * does NOT by itself mean "product not found" — check `productName` for
   * that. `connectionName` and `locationName` stay `null` for the documented
   * sentinel states — `sourceConnectionId === null | 'legacy'` (not yet
   * backfilled by #2317) and `locationId === null` (ADR-058 decision 2, the
   * master declines to locate) — which must never be resolved to a
   * fabricated name.
   */
  productName: string | null;
  sku: string | null;
  connectionName: string | null;
  locationName: string | null;
}

/**
 * Read-only duplicate-inventory-position report (#2319, ADR-058 ladder step (iii)).
 *
 * Detection only — nothing is repaired, nothing is written. Remediation is the
 * manual procedure in `docs/operations/inventory-duplicate-positions.md`.
 *
 * **`groupCount` is the Wave-1d gate for #2325 and is UNCAPPED**: it counts every
 * duplicate group in the table, not just the groups returned in `groups`. A
 * value of 0 means the recreated four-column unique index can be created; any
 * other value means it cannot. Keep the field name and its uncapped meaning
 * stable — #2325's precondition is expressed in terms of it.
 */
export interface DuplicatePositionReport {
  /** UNCAPPED count of duplicate groups — the #2325 gate. 0 ⇒ clean. */
  groupCount: number;
  /** UNCAPPED total rows across all duplicate groups. */
  rowCount: number;
  /** `rowCount - groupCount`: rows that would have to disappear for the index to build. */
  excessRowCount: number;
  /** Detail for at most `maxGroups` groups, largest first. */
  groups: DuplicatePositionGroup[];
  /** True when `groups.length < groupCount` — detail was capped, totals were not. */
  truncated: boolean;
}

/**
 * Live status of the #2317 provenance backfill (`inventory.provenance.backfill`
 * — {@link LEGACY_SOURCE_CONNECTION_ID}) (#3240).
 *
 * This is the SECOND, independent readiness condition for the #2325
 * `SET NOT NULL` + unique-index migration — {@link DuplicatePositionReport}'s
 * `groupCount: 0` is the first. A scan taken while the backfill is still
 * mid-run can read `groupCount: 0` and then flip non-zero once NULL rows
 * collapse to `'legacy'` and reveal a collision the scan could not see yet,
 * so #2325 must not proceed on `groupCount: 0` alone.
 *
 * **`remainingNull` is always resolved LIVE, on every call — never a
 * stored/cached count.** The backfill's own scan is frontier-as-query, not a
 * scan offset (see `inventory-provenance-backfill.handler.ts`'s header), so
 * there is no offset here to go stale — but the pass DOES persist two
 * `connection_cursors` keys under the nil-UUID system connection:
 * `sweepRemainingCountCursorKey` (the last page's count, written for
 * observability, never read back to answer this call) and
 * `sweepCompletedAtCursorKey` (the LATCH — see `completed` below). Reading
 * `remainingNull` live rather than from that first key is what keeps this
 * count immune to the latch going stale.
 *
 * **`completed` is `remainingNull === 0` — a point-in-time observation, never
 * a standing guarantee.** It is derived from the same live count above, so it
 * inherits that count's staleness: a caller with no connection axis can
 * insert a fresh provenance-less row a moment later, and #2325 must re-count
 * immediately before it acts rather than trust a previously-observed `true`.
 *
 * `completed` on its own also cannot tell "still draining" apart from
 * "latched, and stuck". The backfill handler self-latches: once it stamps
 * `sweepCompletedAtCursorKey` it skips every future tick without re-counting,
 * and that stamp is never cleared automatically. A later mutation can
 * reintroduce a NULL row after the latch was set — the exact scenario that
 * makes `remainingNull` worth reading live — leaving `remainingNull > 0` with
 * the pass permanently latched off and nothing draining it. `latchedAt` is
 * what distinguishes the two: present ⇒ latched, so
 * `remainingNull > 0 && latchedAt !== null` means the pass needs to be
 * re-armed — see the handler's own docblock for the operator escape hatch.
 */
export interface ProvenanceBackfillStatus {
  /** UNCAPPED count of `inventory_items` rows still missing provenance. */
  remainingNull: number;
  /**
   * `remainingNull === 0`. A point-in-time read of the same live count, not a
   * durable guarantee — see the interface docblock.
   */
  completed: boolean;
  /**
   * The persisted `sweepCompletedAtCursorKey` stamp, or `null` if the backfill
   * has never latched (an empty-string cursor row is normalised to `null` —
   * it means the same thing to the handler that wrote it). Non-null while
   * `remainingNull > 0` means the pass has stopped running and will not
   * resume on its own — re-arm it by deleting the cursor row (see
   * `inventory-provenance-backfill.handler.ts`).
   */
  latchedAt: string | null;
}

/**
 * One live inventory position a reservation could be taken against (#2344).
 *
 * The resolution counterpart to {@link VariantStockRow}, and deliberately NOT a
 * sum: a reserve's guarded `UPDATE … WHERE id = $1` acts on exactly ONE row, so
 * the caller has to see the positions individually in order to notice that a
 * variant resolved to several of them (ANALYSIS-1032 § 6I's multi-position
 * guard). Summing here would hide precisely the condition the guard exists to
 * catch.
 *
 * Only live (`isStale = false`) rows are ever reported — a stale position must
 * not accept new promises, matching § 6I's claim predicate.
 */
/**
 * One live position with its OWNER and quantity (#3453).
 *
 * {@link InventoryPositionCandidate} answers "which rows could a reservation
 * name"; this answers "which connection's book does this stock belong to", which
 * is what a sale decrement needs to decide where to write. Kept as its own shape
 * rather than widening the candidate, because the reservation path must not start
 * depending on provenance by accident.
 *
 * `sourceConnectionId` is returned verbatim, including `null` and
 * {@link LEGACY_SOURCE_CONNECTION_ID}: an unattributed owner is a refusal the
 * caller must be able to SEE, not a row filtered out of sight.
 */
export interface InventoryOwnerPosition {
  inventoryItemId: string;
  productId: string;
  productVariantId: string | null;
  locationId: string | null;
  sourceConnectionId: string | null;
  availableQuantity: number;
  reservedQuantity: number;
}

export interface InventoryPositionCandidate {
  productId: string;
  /** `null` for a product-level position (no variant). */
  productVariantId: string | null;
  /** The `inventory_items.id` a reservation would name. */
  inventoryItemId: string;
  locationId: string | null;
}
