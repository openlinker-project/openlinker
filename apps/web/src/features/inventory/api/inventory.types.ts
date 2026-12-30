/**
 * Inventory Feature Types
 *
 * Frontend transport types for the inventory API. Mirrors the backend
 * InventoryItemResponseDto and PaginatedInventoryResponseDto contracts.
 * All date fields are ISO 8601 strings.
 *
 * @module apps/web/src/features/inventory/api
 */

export interface InventoryItem {
  id: string;
  productId: string;
  productVariantId: string | null;
  availableQuantity: number;
  reservedQuantity: number;
  locationId: string | null;
  updatedAt: string;
  productName: string | null;
  productSku: string | null;
  productImageUrl: string | null;
}

export interface InventoryFilters {
  productId?: string;
  productVariantId?: string;
  locationId?: string;
  /** Leave out stale rows (products the master no longer reports). */
  excludeStale?: boolean;
}

export interface InventoryPagination {
  limit?: number;
  offset?: number;
}

export interface PaginatedInventory {
  items: InventoryItem[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * Per-variant availability returned by `GET /inventory/availability` (#792 PR 2).
 *
 * One entry per requested productVariantId; `positionCount=0` signals a variant with no
 * inventory rows (zero-filled server-side so consumers can build a `Map<variantId, …>` directly).
 */
export interface InventoryAvailability {
  productVariantId: string;
  totalAvailable: number;
  /** Distinct non-null locations; a pooled position counts 0, so 0 does NOT mean no rows. */
  locationCount: number;
  /** Live inventory positions, pooled included. 0 means never synced, unless the variant is a bundle. */
  positionCount: number;
  /**
   * `true` for a bundle: it has no positions of its own and `availableToPromise`
   * is computed from its components. Optional so an older API still type-checks.
   */
  composedFromComponents?: boolean;
  /**
   * Units OpenLinker will promise (#2323). `null` means availability could not
   * be determined - never a zero. Optional only so an older API (or a fixture
   * that predates the field) still type-checks; every current response carries it.
   */
  availableToPromise?: number | null;
}

export interface InventoryAvailabilityResponse {
  items: InventoryAvailability[];
}

/**
 * Duplicate-position report (#2319, ADR-058 step (iii)) — mirrors
 * `DuplicatePositionRowResponseDto` / `DuplicatePositionGroupResponseDto` /
 * `DuplicatePositionsResponseDto` on `GET /inventory/duplicate-positions`.
 *
 * Read-only diagnostic: nothing here is ever written back. `groupCount` is
 * the uncapped #2325 readiness gate (0 = ready); `groups` is capped by the
 * caller's `maxGroups` and `truncated` says whether that cap actually bit.
 */
export interface DuplicatePositionRow {
  id: string;
  availableQuantity: number;
  reservedQuantity: number;
  isStale: boolean;
  updatedAt: string;
}

export interface DuplicatePositionGroup {
  productId: string;
  productVariantId: string | null;
  locationId: string | null;
  sourceConnectionId: string | null;
  rowCount: number;
  liveRowCount: number;
  rows: DuplicatePositionRow[];
  /**
   * Display enrichment (#3239). `productName` is `null` only when the
   * product could not be resolved (e.g. deleted). `sku` is `null` both then
   * AND when the product resolved but simply carries no SKU — check
   * `productName` to tell the two apart. `connectionName` and
   * `locationName` stay `null` for the documented sentinel states —
   * `sourceConnectionId === null | 'legacy'` (not yet backfilled by #2317)
   * and `locationId === null` (ADR-058 decision 2, the master declines to
   * locate) — which are never resolved to a fabricated name.
   */
  productName: string | null;
  sku: string | null;
  connectionName: string | null;
  locationName: string | null;
}

export interface DuplicatePositionsReport {
  groupCount: number;
  rowCount: number;
  excessRowCount: number;
  groups: DuplicatePositionGroup[];
  truncated: boolean;
  generatedAt: string;
}

/**
 * Live status of the #2317 provenance backfill (#3240) — mirrors
 * `ProvenanceBackfillStatusResponseDto` on
 * `GET /inventory/provenance-backfill-status`. The second, independent
 * readiness condition for the #2325 stricter uniqueness index, alongside
 * `DuplicatePositionsReport.groupCount`. Always resolved live server-side —
 * never cached. The backfill DOES track two `connection_cursors` keys
 * (`sweepRemainingCountCursorKey` / `sweepCompletedAtCursorKey`), but a
 * persisted count can go stale — the pass self-latches and stops
 * recounting — which is exactly why this endpoint recounts live rather
 * than reading the cursor back.
 */
export interface ProvenanceBackfillStatus {
  remainingNull: number;
  completed: boolean;
  /**
   * The backfill's own persisted completion stamp (ISO timestamp), or null
   * if it has never latched. Non-null while `remainingNull > 0` means the
   * pass has stopped running on its own — a later mutation reintroduced a
   * NULL row after completion — and needs an operator to re-arm it. This
   * is the only field that tells "still draining" apart from "latched, and
   * stuck".
   */
  latchedAt: string | null;
}

/**
 * Stock view (#3621 / #3569) - mirrors `StockViewResponseDto` on
 * `GET /inventory/stock-view?productId=`. One read answers the whole M25
 * panel: master figures, available to promise with its provenance, the held
 * split, positions, holds and per-channel "will publish" / "channel shows".
 *
 * `null` is never zero anywhere in this shape: `availableToPromise: null`
 * means OpenLinker does not know, `holds: null` means they could not be read,
 * `channelShows.quantity: null` means no snapshot has been seen yet.
 */
export const StockProvenanceValues = ['computed', 'authority', 'unknown'] as const;
export type StockProvenance = (typeof StockProvenanceValues)[number];

export type StockChannelsStatus = 'ok' | 'partial' | 'unavailable';

export interface StockViewThreshold {
  hours: number;
  ms: number;
  source: 'setting' | 'env' | 'default';
}

export interface StockViewPosition {
  locationId: string | null;
  locationName: string | null;
  sourceConnectionId: string | null;
  sourceConnectionName: string | null;
  isStale: boolean;
  availableQuantity: number;
  reservedQuantity: number;
  updatedAt: string;
}

export interface StockViewHold {
  orderRecordId: string;
  orderNumber: string | null;
  quantity: number;
  atpEffect: 'published' | 'diagnostic';
  expiresAt: string;
}

export interface StockViewChannel {
  connectionId: string;
  connectionName: string;
  platformType: string;
  rule: { stockSafetyBuffer: number; stockZeroThreshold: number } | null;
  willPublish: { quantity: number | null; provenance: StockProvenance };
  channelShows: { quantity: number | null; observedAt: string | null };
  /**
   * The last write OpenLinker made to this channel for the variant (#4062).
   * `null` when none is recorded; absent on older servers.
   */
  lastSent?: {
    quantity: number | null;
    outcome: 'sent' | 'failed' | 'skipped';
    pushedAt: string;
  } | null;
}

export interface StockViewVariant {
  productVariantId: string;
  sku: string | null;
  attributes: Record<string, string>;
  masterAvailable: number;
  masterReserved: number;
  availableToPromise: number | null;
  provenance: StockProvenance;
  observedAt: string | null;
  stalenessMs: number | null;
  olHeldNotReflected: number | null;
  heldCounted: number | null;
  heldRecordedOnly: number | null;
  livePositionCount: number;
  isStaleSync: boolean;
  positions: StockViewPosition[];
  holds: StockViewHold[] | null;
  channels: StockViewChannel[];
}

export interface StockView {
  productId: string;
  productName: string;
  productSku: string | null;
  staleSyncThreshold: StockViewThreshold;
  channelsStatus: StockChannelsStatus;
  variants: StockViewVariant[];
  generatedAt: string;
}
