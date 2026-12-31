/**
 * Orders Feature Types
 *
 * Frontend transport types for the orders API. Mirrors the backend
 * OrderRecordResponseDto and OrderSyncStatusResponseDto contracts.
 * All date fields are ISO 8601 strings.
 *
 * @module apps/web/src/features/orders/api
 */
import type { BuyerBlocklistEntry } from '../../customers';
import type { OrderLifecyclePhaseValue } from '../lib/order-lifecycle-phase.types';
import type { HoldReason, ProvisioningResume } from '../lib/order-hold.types';
import type { PaymentMethod } from '../../../shared/types/payment-method.types';
import type { PaymentStatus } from './order-snapshot.schema';
import type { OrderEditsView } from './order-edit.types';
import type { DisplayParcel, DisplayStatus, DisplayStatusKind, ShipmentStatus } from '../../shipments';
import type { SalesDocumentOrderFacts, SalesDocumentRoutingTrace } from '../../sales-documents';

// Re-exported so a consumer of the orders transport types can name a hold's
// reason and the release outcome without also reaching into `lib/`.
export type { HoldReason, ProvisioningResume };

/**
 * Mirrors CORE `OrderSyncStatusFilterValues` (`order-record.types.ts`).
 *
 * `'skipped_cancelled'` (#2284) is terminal and is NOT a failure: the source
 * cancelled the order before any destination order existed, so provisioning was
 * deliberately withheld. It must never borrow an error colour and is never
 * retryable.
 *
 * `'skipped_unmapped'` (#4455) is NOT terminal and NOT a failure: the destination
 * has no product of this order, so no copy was attempted there. Publishing the
 * products starts no sync, so the detail page offers "Check again", which uses
 * the same destination retry endpoint as a failed row.
 */
export const OrderSyncStatusValues = [
  'pending',
  'syncing',
  'synced',
  'failed',
  'skipped_cancelled',
  'skipped_unmapped',
] as const;
export type OrderSyncStatusValue = (typeof OrderSyncStatusValues)[number];

/**
 * Last attempt to carry a changed delivery point to a destination copy (#4195).
 * Mirrors `OrderDeliveryUpdateResponseDto`; `reason` is set for `refused` only.
 */
export interface OrderDeliveryUpdate {
  outcome: 'updated' | 'unchanged' | 'refused' | 'unsupported' | 'failed';
  reason: 'cancelled' | 'fulfilled' | 'closed' | 'not-found' | null;
  detail: string | null;
  at: string;
}

export interface OrderSyncStatus {
  destinationConnectionId: string;
  status: OrderSyncStatusValue;
  syncedAt: string | null;
  externalOrderId: string | null;
  externalOrderNumber: string | null;
  error: string | null;
  deliveryUpdate?: OrderDeliveryUpdate | null;
}

/**
 * Per-destination append-only attempt entry. Mirrors `SyncAttemptResponseDto`
 * (BE) and `SyncAttempt` (CORE). The activity timeline renders one row per
 * attempt to preserve failure → retry → success history (#456).
 */
export interface SyncAttempt {
  destinationConnectionId: string;
  status: OrderSyncStatusValue;
  attemptedAt: string;
  error: string | null;
  externalOrderId: string | null;
  externalOrderNumber: string | null;
}

/**
 * Hand-mirrored from `SYNC_ATTEMPTS_PER_DESTINATION_CAP` in
 * `libs/core/src/orders/domain/types/order-sync.types.ts` per the FE-001
 * contract strategy. Used to decide whether to surface the "view all
 * attempts" deep link below a destination's group of timeline rows.
 * Keep in sync with the BE constant if the cap is ever tuned.
 */
export const SYNC_ATTEMPTS_PER_DESTINATION_CAP = 20;

// Mirrors the backend `OrderRecordStatusValues` in `@openlinker/core/orders`.
// Hand-written transport type per FE-001 contract strategy — keep in sync with backend.
// `source_deleted` (#1689): the mapped variant was deleted at its master
// (#1599) — a permanently unresolvable item ref, distinct from the
// self-healing `awaiting_mapping` gap.
export const OrderRecordStatusValues = ['ready', 'awaiting_mapping', 'source_deleted'] as const;
export type OrderRecordStatusValue = (typeof OrderRecordStatusValues)[number];

// Per-order fulfillment rollup (#1108). Hand-mirrored from
// `FulfillmentRollupStateValues` in `@openlinker/core/orders`. Shares spelling
// with the FE `FulfillmentState` (lib/order-health.ts) minus the FE-only
// `unavailable` render state (capability absent), which the BE never sends.
export const FulfillmentRollupStateValues = [
  'not-shipped',
  'dispatched',
  'delivered',
  'failed',
] as const;
export type FulfillmentRollupStateValue = (typeof FulfillmentRollupStateValues)[number];

/**
 * Coerce an untrusted value — a field on a payload from a newer backend than
 * this bundle, or a replayed cached response — to the union.
 *
 * Deliberately no fallback, matching `isOrderLifecyclePhase`: defaulting an
 * unrecognised state to `not-shipped` would report "this order has not shipped"
 * about an order whose real state this build cannot name. `fulfillmentBadge`
 * (lib/order-health.ts) uses this to degrade one cell instead of throwing
 * (#2678).
 */
export function isFulfillmentRollupState(value: unknown): value is FulfillmentRollupStateValue {
  return (
    typeof value === 'string' && (FulfillmentRollupStateValues as readonly string[]).includes(value)
  );
}

// Ship-by SLA bucket (#1108). Hand-mirrored from `SlaStateValues` in
// `@openlinker/core/orders`. BE-owned (single source of truth): the FE consumes
// `slaState` and only renders the live countdown from `dispatchByAt`.
export const SlaStateValues = ['none', 'on_track', 'at_risk', 'overdue'] as const;
export type SlaStateValue = (typeof SlaStateValues)[number];

/**
 * Coerce an untrusted `slaState` to the union, same contract and same reason as
 * `isFulfillmentRollupState` above. An unrecognised bucket must never collapse
 * into `none` — `none` renders no badge at all, which would silently drop the
 * one signal telling the operator this order's SLA is in a state OL cannot read.
 */
export function isSlaState(value: unknown): value is SlaStateValue {
  return typeof value === 'string' && (SlaStateValues as readonly string[]).includes(value);
}

// Why OpenLinker issued no sales document (invoice or fiscal receipt) for an
// order (#2100/#2156, ADR-041 decision 11). Hand-mirrored from
// `SalesDocumentGateBlockReasonValues` / `SalesDocumentUnresolvedReasonValues` in
// `@openlinker/core/sales-documents` per the FE-001 contract strategy (the
// browser bundle cannot import core).
//
// ENFORCED, not merely commented: `scripts/check-sales-document-reason-mirror.mjs`
// fails `pnpm check:invariants` on any drift in either direction. Drift here is
// silent both ways — a reason added only to core renders as an unlabelled badge,
// and one added only here type-checks against a value the API will never send.
export const SalesDocumentGateBlockReasonValues = [
  'unresolved-routing',
  'missing-required-tax-id',
  'missing-tax-rate',
  'tax-rate-conflict',
  'line-total-mismatch',
  'bundle-split-unknown',
  'fraud-review-hold',
  'trigger-model-manual',
  'trigger-model-batched',
] as const;
export type SalesDocumentGateBlockReasonValue = (typeof SalesDocumentGateBlockReasonValues)[number];

export const SalesDocumentUnresolvedReasonValues = [
  'no-matching-rule',
  'conflicting-rules-equal-priority',
  'ambiguous-connection-no-primary',
  'unsupported-document-kind-on-connection',
  'net-priced-order',
  // #2170 rule-engine additions — see the backend file for the full rationale.
  'no-configuration-for-country',
  'threshold-currency-mismatch',
  // #3365 — capable connections exist but none declares a document kind.
  'no-connection-declares-document-kind',
  // A rule names a connection that is disabled, gone, or can no longer issue.
  'routed-connection-unavailable',
  'issuer-of-another-sales-space',
  'source-without-sales-space',
  // #4507: no rule matched and the country's last row holds on purpose.
  'country-set-to-hold',
  // #4674: "we do not issue documents" was chosen for the account.
  'account-without-documents',
] as const;
export type SalesDocumentUnresolvedReasonValue =
  (typeof SalesDocumentUnresolvedReasonValues)[number];

// How a fulfilment routing decision narrowed an order's destination fan-out
// (#2703/#2704). Hand-mirrored from `DestinationRoutingBlockReasonValues` in
// `@openlinker/core/orders` per the FE-001 contract strategy (the browser bundle
// cannot import core).
//
// ENFORCED, not merely commented: `scripts/check-destination-routing-reason-mirror.mjs`
// fails `pnpm check:invariants` on any drift in either direction, VALUE AND ORDER.
//
// `'routed-to-no-destination'` is a working router making a DECISION and
// `'no-destination-configured'` (#3959) a source with nothing to copy its orders
// to; both are rendered neutrally. The rest are outstanding work and are counted
// - see `DESTINATION_ROUTING_ATTENTION_REASONS` in `../lib/destination-routing`.
export const DestinationRoutingBlockReasonValues = [
  'routed-to-no-destination',
  'routed-destinations-unavailable',
  'routed-destinations-partially-unavailable',
  'routed-to-source-only',
  'no-destination-configured',
  'no-active-destination',
  'kept-in-source-shop',
  'account-without-shop',
  'chosen-shop-unavailable',
  'chosen-shop-other-sales-space',
  'source-without-sales-space',
] as const;
export type DestinationRoutingBlockReasonValue =
  (typeof DestinationRoutingBlockReasonValues)[number];

// ── Sales-document view (#2516/#2552, ADR-065) ──────────────────────────────
// Hand-mirrored from `SalesDocumentView` (`@openlinker/core/sales-documents`)
// and `SalesDocumentViewResponseDto`
// (`apps/api/src/orders/http/dto/sales-document-view-response.dto.ts`), which
// `GET /orders` batches onto every row (`OrderRecord.salesDocument` below) so
// the money-cluster document line and its popover never issue a second
// request. This is the SAME projection the order-detail panel and the
// settings page's per-market evidence read (ADR-065) — one shape, three
// renderers.
//
// Two rules travel from the DTO's own doc comment; a surface that forgets
// them repeats a defect this epic has already shipped fixes for:
//
// 1. A fiscal receipt has no authority axis — `SalesDocumentReceiptView`
//    carries no regulatory field at all, a discriminated union on `kind`
//    rather than an optional field, so the missing axis is unrepresentable.
// 2. `blockReason` / `unresolvedReason` / `blockDetail` are the PERSISTED
//    reasons, verbatim — a surface renders the stored value through
//    `resolveSalesDocumentReasonCopy` or renders nothing.

/** Identity fields a surface renders for a document, whichever kind it is. */
export interface SalesDocumentIdentity {
  readonly recordId: string;
  readonly connectionId: string;
  /** `null` when the record exists but no provider has resolved onto it yet. */
  readonly providerType: string | null;
  /** `null` means no number has been assigned yet — never "this regime has none". */
  readonly documentNumber: string | null;
  readonly createdAt: string;
  /** `null` while the document is still pending, in flight, or failed. */
  readonly completedAt: string | null;
  /** `null` means no in-flight claim is held. */
  readonly inFlightUntil: string | null;
}

/** An invoice, on both its axes: issuance (`status`) and clearance (`regulatoryStatus`). */
export interface SalesDocumentInvoiceView {
  readonly kind: 'invoice';
  readonly documentType: string;
  readonly status: 'pending' | 'issued' | 'issuing' | 'failed';
  readonly failureMode: 'rejected' | 'in-doubt' | null;
  readonly failureCode: string | null;
  readonly failureReason: string | null;
  readonly regulatoryStatus:
    | 'not-applicable'
    | 'pending-submission'
    | 'submitted'
    | 'cleared'
    | 'accepted'
    | 'rejected';
  readonly clearanceReference: string | null;
  readonly identity: SalesDocumentIdentity;
}

/** A fiscal receipt, on its ONE axis — no clearance/authority field exists (ADR-042). */
export interface SalesDocumentReceiptView {
  readonly kind: 'fiscal-receipt';
  readonly status: 'pending' | 'registering' | 'registered' | 'failed';
  readonly failureMode: 'rejected' | 'in-doubt' | null;
  readonly failureReason: string | null;
  /** `0` on a `registered` row is a SUCCESS — a pure reporting regime returns no artefact. */
  readonly artefactCount: number;
  readonly identity: SalesDocumentIdentity;
}

export type SalesDocumentRecordView = SalesDocumentInvoiceView | SalesDocumentReceiptView;

/** A record held for the same order on ANOTHER connection — reported, never hidden. */
export interface SalesDocumentOtherRecord {
  readonly recordId: string;
  readonly connectionId: string;
  readonly kind: string;
  readonly blocksFurtherIssuance: boolean;
}

/**
 * One condition of a matched routing rule (#3186) — hand-mirrored from the
 * backend's `SalesDocumentConditionDto` wire shape, matching
 * `SalesDocumentConditionInput` in `features/sales-documents/api` (kept as a
 * separate local mirror rather than a cross-feature import, following this
 * file's own established "hand-mirrored from the BE DTO" convention above).
 *
 * `field` mirrors core's `SalesDocumentConditionFieldValues` and is held to it
 * by `scripts/check-sales-document-condition-field-mirror.mjs`.
 */
export interface SalesDocumentMatchedRuleCondition {
  readonly field:
    | 'buyerHasTaxId'
    | 'orderCountry'
    | 'orderTotalGross'
    | 'sourceConnection'
    | 'paymentMethod'
    | 'buyerWantsInvoice'
    | 'orderCurrency';
  readonly op: 'eq' | 'gte' | 'lt' | 'in' | 'notIn';
  readonly boolValue?: boolean;
  readonly stringValue?: string;
  /** The set on a `sourceConnection` / `paymentMethod` condition (#4437). */
  readonly values?: readonly string[];
  /**
   * Decimal string (`'450.00'`) on an `orderTotalGross` condition (#3189).
   * Never a number: it round-trips through jsonb and is shown back verbatim.
   */
  readonly amount?: string;
  /** ISO 4217 on an `orderTotalGross` condition. Compared, never converted. */
  readonly currency?: string;
}

/**
 * The rule that decided this order's document kind (#3186). `null` covers
 * BOTH "no rule ever decided this order's kind" and "one did, but it has
 * since been deleted" — a surface must not tell the two apart.
 */
export interface SalesDocumentMatchedRuleView {
  readonly id: string;
  readonly country: string;
  readonly conditions: readonly SalesDocumentMatchedRuleCondition[];
  readonly documentKind: string;
  readonly connectionId: string;
}

/** Everything a surface needs about one order's sales document (ADR-065). */
/**
 * Mirror of core's `RoutedConnectionStateValues` (#3866; apps/web cannot import
 * core, #591), held identical by `scripts/check-stored-reason-code-mirror.mjs`.
 */
export const RoutedConnectionStateValues = [
  'not-found',
  'unreadable',
  'disabled',
  'error',
  'needs-reauth',
  'archived',
  'missing-capability',
  'changed',
] as const;

export type RoutedConnectionState = (typeof RoutedConnectionStateValues)[number];

/** Values behind a sales-document block's detail (#3866); ids, counts and codes only. */
export interface SalesDocumentBlockParams {
  readonly candidateCount?: number;
  readonly eligibleCount?: number;
  readonly poolKind?: 'invoice' | 'fiscal-receipt' | 'mixed';
  readonly connectionId?: string;
  readonly ruleId?: string;
  readonly documentKind?: string;
  readonly connectionState?: RoutedConnectionState;
  readonly missingCapabilities?: readonly string[];
  readonly taxRateScope?: 'lines' | 'shipping';
  readonly lineCount?: number;
  readonly totalLines?: number;
  readonly firstLineRef?: string;
}

export interface SalesDocumentView {
  readonly orderId: string;
  /**
   * Open-world (unlike `document.kind`, which is closed on the two kinds this
   * projection knows how to render). `null` means routing has NOT decided —
   * never a fallback guess from the order's own country.
   */
  readonly documentKind: string | null;
  /** `null` when none exists yet — an ordinary state alongside a non-null `documentKind`. */
  readonly document: SalesDocumentRecordView | null;
  /** The PERSISTED gate reason, verbatim. `null` means no block on the gate's last run. */
  readonly blockReason: SalesDocumentGateBlockReasonValue | null;
  /** Non-null only alongside `blockReason === 'unresolved-routing'` (ADR-041 §107). */
  readonly unresolvedReason: SalesDocumentUnresolvedReasonValue | null;
  /** Free-text elaboration the gate stored; never parsed, only displayed. */
  readonly blockDetail: string | null;
  /** The values behind `blockDetail` (#3866); the operator reads these, phrased by the frontend. */
  readonly blockParams?: SalesDocumentBlockParams | null;
  readonly otherRecords: readonly SalesDocumentOtherRecord[];
  /**
   * The rule that decided this order's document kind (#3186); `null` when none
   * did. DETAIL-ONLY (#3186 review): the backend leaves it `null` on the paged
   * `/orders` list, so only the order-detail panel may render an explanation
   * from it — a row must never read `null` here as "no rule decided this".
   */
  readonly matchedRule: SalesDocumentMatchedRuleView | null;
  /**
   * DEF-26: the sale changed after its document was made, so it may need a
   * correction. Derived by the backend on every read, never stored. Optional
   * so a payload from an older API reads as "nothing to flag".
   */
  readonly afterIssueAttention?: SalesDocumentAfterIssueAttention | null;
  /**
   * How routing reached `documentKind` (#4437 S4): which tier answered and every rule's condition
   * results. Optional so a payload from an API without it reads as "no trace to show".
   */
  readonly trace?: SalesDocumentRoutingTrace | null;
  /** The facts `trace` was evaluated on (#4437); absent from an older API. */
  readonly traceFacts?: SalesDocumentOrderFacts | null;
}

/** Mirror of the backend's `SalesDocumentAfterIssueAttentionValues` (DEF-26). */
export const SalesDocumentAfterIssueAttentionValues = [
  'order-cancelled-after-issue',
  'order-fully-refunded-after-issue',
  'order-partially-refunded-after-issue',
] as const;
export type SalesDocumentAfterIssueAttention = (typeof SalesDocumentAfterIssueAttentionValues)[number];

// ── Mapping-aware delivery (epic #1776) ─────────────────────────────────────
// Hand-mirrored from the BE order response DTOs (`OrderDeliveryResolutionDto`
// #1791, `OrderDeliveryRiderDto` #1792) and the `@openlinker/core/mappings`
// unions, per the FE-001 contract strategy — keep in sync with the backend.

// How fulfillment routing resolved for the order's delivery method (#1791):
// `rule` = a configured routing rule matched; `default` = the omp_fulfilled
// fallback (shop-fulfilled). The rider only fires on a `default` resolution.
export const FulfillmentRoutingSourceValues = ['rule', 'default'] as const;
export type FulfillmentRoutingSource = (typeof FulfillmentRoutingSourceValues)[number];

// Where the fulfilling connection sits (#1791). Mirrors the `mappings` feature's
// `FulfillmentProcessorKind`; re-declared here so `orders` stays decoupled.
export const FulfillmentProcessorKindValues = [
  'omp_fulfilled',
  'ol_managed_carrier',
  'source_brokered',
] as const;
export type FulfillmentProcessorKind = (typeof FulfillmentProcessorKindValues)[number];

/** Read-only projection of how fulfillment routing resolved for an order (#1791). */
export interface OrderDeliveryResolution {
  source: FulfillmentRoutingSource;
  processorKind: FulfillmentProcessorKind;
  processorConnectionId: string | null;
  /**
   * Whether the resolved processor connection is currently usable (status
   * "active"). A rule to a disabled processor still matches but reports false
   * (#1799) so the FE never renders a dead route as a live carrier. Optional
   * for older/degraded payloads → treated as available.
   */
  processorAvailable?: boolean;
  /**
   * The matched rule's default parcel (#3651), for prefilling the label forms.
   * Read here rather than from `GET /connections/:id/routing-rules`, which is
   * admin-only, so an operator who can buy a label gets the prefill too
   * (#3958). Null for the default fallback and for a rule saved without one;
   * absent on older payloads.
   */
  parcelProfile?: OrderParcelProfile | null;
}

/** Mirror of the BE `ParcelProfileResponseDto` (mm / g, carrier template code). */
export interface OrderParcelProfile {
  parcelTemplate: string | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  defaultWeightGrams: number | null;
}

// Actionable delivery hint (#1792/#1799): `unmapped` (a supported carrier is
// connected → Add mapping), `not-connected` (OL supports the carrier but none is
// connected → Connect), `disabled` (a rule mapped the method to a disabled
// carrier connection → Enable), `none` (show nothing).
export const DeliveryRiderValues = ['unmapped', 'not-connected', 'disabled', 'none'] as const;
export type DeliveryRiderValue = (typeof DeliveryRiderValues)[number];

/** Heuristic-matched candidate carrier for an actionable rider (#1792). */
export interface DeliveryRiderCandidateCarrier {
  platformType: string;
  displayName: string;
}

/** Delivery rider projection (#1792) — present alongside the routing resolution. */
export interface OrderDeliveryRider {
  rider: DeliveryRiderValue;
  /** Present only for the actionable riders (`unmapped` / `not-connected` / `disabled`). */
  candidateCarrier?: DeliveryRiderCandidateCarrier;
}

// Source-side amendment kinds (#2283). Hand-mirrored from
// `OrderAmendmentChangeKindValues` in `@openlinker/core/orders` per the FE-001
// contract strategy — keep in sync.
export const OrderAmendmentChangeKindValues = [
  'line-removed',
  'line-added',
  'line-quantity-changed',
  'shipping-address-changed',
] as const;
export type OrderAmendmentChangeKindValue = (typeof OrderAmendmentChangeKindValues)[number];

/**
 * One observed source amendment. PII-free by backend contract: ids, SKUs and
 * quantities verbatim, and for an address change only the NAMES of the fields
 * that moved.
 */
export interface OrderAmendmentChange {
  kind: OrderAmendmentChangeKindValue;
  lineId?: string;
  sku?: string;
  fromQuantity?: number;
  toQuantity?: number;
  fields?: string[];
}

/**
 * One still-open reservation shortfall episode on an order (#2349/#2350).
 *
 * OpenLinker promised more of this sku than the stock master now has, and this
 * order is one the shortfall lands on. Nothing was silently reduced — that is
 * the whole point of the episode existing.
 *
 * `sku` and `productVariantId` are `T | null` rather than optional: the API
 * serialises an absent value as JSON `null`, so `null` must be a representable
 * value rather than a parse gap (#939). There is no Zod schema over
 * `OrderRecord` — only the opaque `orderSnapshot` sub-tree is parsed — so the
 * S3 `.nullish()` rule has nothing to attach to here; this is its equivalent in
 * the file's own convention.
 */
export interface OrderReservationShortfall {
  /**
   * Stable occurrence id. Opened once on the transition into shortfall and
   * closed by an explicit write, so it survives re-detection unchanged — which
   * is what lets a downstream automation key on it (#2349).
   */
  episodeId: string;
  inventoryItemId: string;
  productVariantId: string | null;
  sku: string | null;
  /** This order's attributed share of the shortfall. */
  shortQuantity: number;
  /** The whole position's shortfall, so a share can be told from the total. */
  positionShortfall: number;
  openedAt: string;
}

export const BuyerNoteListStateValues = ['present', 'none', 'unknown'] as const;
export type BuyerNoteListStateValue = (typeof BuyerNoteListStateValues)[number];

/** One parcel's bench acknowledgement of the buyer note (#3538). */
export interface BuyerNoteAcknowledgement {
  workId: string;
  acknowledgedAt: string;
  acknowledgedByUserId: string | null;
}

export interface OrderBundleComponent {
  lineId: string;
  variantId: string;
  productId: string;
  name: string | null;
  sku: string | null;
  /** Units for the whole line. */
  quantity: number;
  /** Units in one bundle unit. */
  perUnit: number;
  giftSlot?: boolean;
}

export interface OrderBundleLine {
  /** The commercial line id: the line the buyer paid for. */
  lineId: string;
  bundleVariantId: string;
  version: number;
  /** The bundle has been changed since this order was frozen. */
  olderComposition: boolean;
  components: OrderBundleComponent[];
}

export interface OrderMultipackHold {
  lineId: string;
  packQuantity: number;
  lineName: string | null;
  variantId: string | null;
  productName: string | null;
  sku: string | null;
}

/** An order's newest outbound parcel, as much of it as the lists show (#4662). */
export interface OrderParcel extends DisplayParcel {
  shipmentId: string;
  status: ShipmentStatus;
  providerCode: string | null;
}

export interface OrderRecord {
  internalOrderId: string;
  customerId: string | null;
  sourceConnectionId: string;
  sourceEventId: string | null;
  orderSnapshot: Record<string, unknown>;
  syncStatus: OrderSyncStatus[];
  syncAttempts: SyncAttempt[];
  recordStatus: OrderRecordStatusValue;
  createdAt: string;
  updatedAt: string;
  /**
   * Marketplace dispatch (ship-by) deadline (ISO 8601) or null (#927). Surfaced
   * top-level by the BE (derived from the source dispatch window) so the list
   * SLA column / sort / filter and the detail countdown read it without parsing
   * the snapshot. Optional on the FE contract (mirrors the BE
   * `@ApiPropertyOptional`) so older/absent payloads degrade gracefully.
   */
  dispatchByAt?: string | null;
  /**
   * True when `dispatchByAt` is an OL-side ESTIMATE rather than a
   * marketplace-authoritative commitment (#1776). Erli derives its ship-by from
   * per-offer (falling back to connection-default) handling time and marks it
   * estimated; Allegro leaves it false/absent. The list + detail render a subtle
   * "~" qualifier next to the ship-by badge when true. Optional for graceful
   * degradation on older payloads.
   */
  dispatchByEstimated?: boolean;
  /**
   * Per-order fulfillment rollup (#1108). Optional on the FE contract so
   * older/absent payloads degrade gracefully (treated as `not-shipped`).
   */
  fulfillmentState?: FulfillmentRollupStateValue;
  /** The status a row shows (#4661), decided by the API. Absent on an answer to a write. */
  displayStatus?: DisplayStatus;
  /** The order's newest outbound parcel; `null` without one, absent when it could not be read. */
  parcel?: OrderParcel | null;
  /**
   * BE-owned ship-by SLA bucket (#1108). The list badge + filter both read this
   * (single source of truth); the FE only computes the live countdown from
   * `dispatchByAt`. Optional for graceful degradation.
   */
  slaState?: SlaStateValue;
  /**
   * How fulfillment routing resolved for this order's delivery method (#1791).
   * Optional — older/absent payloads degrade to a snapshot-only chip.
   */
  deliveryResolution?: OrderDeliveryResolution;
  /**
   * Actionable delivery hint on a defaulted order (#1792). Present only
   * alongside a `default` resolution; `rider: 'none'` renders nothing.
   */
  deliveryRider?: OrderDeliveryRider;
  /** Source delivery-method id (#1791) — the #1794 Add-mapping deep-link target. */
  sourceDeliveryMethodId?: string | null;
  /** Source delivery-method label (#1791). */
  sourceDeliveryMethodName?: string | null;
  /**
   * Operator-facing reason item resolution failed at ingestion (#1689), set
   * alongside `recordStatus = 'awaiting_mapping' | 'source_deleted'`. `null`
   * for a `'ready'` record. Optional for graceful degradation on older payloads.
   */
  mappingFailureReason?: string | null;
  /**
   * The bundle lines of this order with the components they were frozen with
   * (#3624, detail read only). Absent when the order holds no bundle.
   */
  bundleLines?: OrderBundleLine[];
  /**
   * Set while the order is held because a channel line sells several units of
   * one product and no bundle defines them (#3624, detail read only).
   */
  multipackHold?: OrderMultipackHold;
  /** Every held multipack line; one confirmation per line (#3520). */
  multipackHolds?: OrderMultipackHold[];
  /**
   * True when an operator edited this order in OpenLinker (#3542, D9). The
   * snapshot is then the order AS EDITED; the channel keeps its original. On
   * every list row. Optional for graceful degradation on older payloads.
   */
  editedInOpenLinker?: boolean;
  /** An edit refers to a line the channel no longer reports; see `edits.unmatchedLineEdits`. */
  editsNeedAttention?: boolean;
  /**
   * The order beside the channel's own record of it (#3542): every edited figure
   * given twice, plus the edit history. DETAIL read only; `null` on an unedited
   * order. Never read it off a list row, where it is always absent.
   */
  edits?: OrderEditsView | null;
  /**
   * Buyer tax id as the source asserted it (#2599/#3180) — THREE states on
   * the wire, not two:
   *
   * - the key is ABSENT (`undefined`) — the source asserted nothing. This is
   *   also what a deployment running `OL_STORE_PII=false` always reads, since
   *   nothing is persisted there — byte-identical to an ordinary unasserted
   *   value, never a false "asserted none".
   * - `null` — the source POSITIVELY asserted the buyer has no tax id.
   * - a non-empty string — the id, verbatim and unformatted. Render it
   *   exactly as received: never reformat, strip, or prefix a country code.
   *
   * "Has none" and "we don't know" decide different fiscal documents, so
   * collapsing them into one rendering is the exact bug this field exists to
   * prevent. Switch on presence-then-nullness, never on truthiness.
   *
   * **Detail read only** — attached by `GET /orders/:id`, never by the paged
   * list, where a buyer-identifying value with no reader has no business on
   * every row. That makes the absent state ENDPOINT-dependent in a way the
   * other optional fields here are not: on a list row the key is always absent,
   * which is not the source saying nothing. Render it from a detail read or not
   * at all — a list row must never be fed to `OrderBuyerTaxIdValue`, which would
   * state "Not asserted by the source" about an order nobody asked about.
   */
  buyerTaxId?: string | null;
  /**
   * Why OpenLinker issued no sales document for this order (#2100, #2156).
   * `null` when nothing is blocking it. Independent of `recordStatus` — an
   * order can be `ready` and `synced` while still carrying a block.
   */
  salesDocumentBlockReason?: SalesDocumentGateBlockReasonValue | null;
  /**
   * The routing reason paired with a `'unresolved-routing'` block (ADR-041
   * §107). This is what the operator-facing copy keys on: "routing was
   * unresolved" is not actionable, "no primary connection" is.
   */
  salesDocumentUnresolvedReason?: SalesDocumentUnresolvedReasonValue | null;
  /** PII-free elaboration of the block reason (ids and counts only). */
  salesDocumentBlockDetail?: string | null;
  /** The values behind `salesDocumentBlockDetail` (#3866), phrased by the frontend. */
  salesDocumentBlockParams?: SalesDocumentBlockParams | null;
  /**
   * How a fulfilment routing decision narrowed this order's destination fan-out
   * (#2703/#2704), or `null` when it narrowed nothing — which is every order
   * until a router is wired. Independent of `health` and of
   * `salesDocumentBlockReason`; an order routinely carries none, one or both.
   */
  destinationRoutingBlockReason?: DestinationRoutingBlockReasonValue | null;
  /** PII-free elaboration of the routing reason (connection ids and counts only). */
  destinationRoutingBlockDetail?: string | null;
  /**
   * Why OpenLinker holds this order itself instead of mirroring it (#3485),
   * read from the persisted column - never derived in the browser (#2100).
   * `null`/absent when nothing holds it. The vocabulary is the backend's; a
   * value this build does not know renders nothing rather than a guess.
   */
  fulfillmentBlockReason?: FulfillmentBlockReasonValue | null;
  /** PII-free elaboration of `fulfillmentBlockReason`, rendered verbatim or not at all. */
  fulfillmentBlockDetail?: string | null;
  /**
   * Why the ingestion intercept deliberately did not route this order (#3455,
   * #3487, #3488). Not a hold: such an order follows today's path.
   */
  fulfillmentRoutingSkipReason?: FulfillmentRoutingSkipReasonValue | null;
  /**
   * The packing position of an order OpenLinker handles itself (#3482). ABSENT
   * means no live work was found - never a positive "not routed" claim - and it
   * is a separate field, never a member of the health partition.
   */
  handledInOpenLinker?: OrderHandledInOpenLinker;
  /**
   * Instant OpenLinker last observed the SOURCE amend this order after it was
   * already ingested (#2283) — a line removed, added or re-quantified, or the
   * shipping address edited. `null`/absent = never observed amended. An internal
   * fact: it moves no status and gates nothing, so it is rendered as one more
   * timeline entry rather than a state.
   */
  lastAmendedAt?: string | null;
  /**
   * What changed at `lastAmendedAt` (#2283) — most recent observation only.
   * PII-free by contract: an address change names the FIELDS that moved and
   * never their values, so this is safe to render verbatim.
   */
  lastAmendmentChanges?: OrderAmendmentChange[] | null;
  /**
   * Instant an operator marked this order packed (#2287/#2288). `null`/absent =
   * not packed. A plain operator fact: it moves no status, gates nothing and is
   * owned by neither the source nor a destination — which is why the list shows
   * it as a tick rather than a badge, and the detail page (not the row) acts.
   * Optional for graceful degradation on a pre-#2287 payload.
   */
  packedAt?: string | null;
  /**
   * OL user id of whoever marked it packed (#2287). Moves as one group with
   * `packedAt`, so it is non-null exactly when `packedAt` is.
   */
  packedByUserId?: string | null;
  /**
   * Whether the source reported a non-empty buyer note (#3538/#3539). On the
   * list AND the detail: a denormalised boolean that carries no text, so the row
   * can show an indicator and the filter can narrow without the note itself.
   * `false` covers both "no note" and "unknown". Optional for graceful
   * degradation on a pre-#3538 payload.
   */
  hasBuyerNote?: boolean;
  /** Unread buyer-message threads on the order (#3609). Absent on a pre-#3608 payload. */
  unreadBuyerMessages?: number;
  /** When the buyer data retention rule hid the order (#4289). `null`/absent = visible. */
  hiddenAt?: string | null;
  /** When the buyer's personal data was erased from the order (#4289). `null`/absent = still stored. */
  personalDataErasedAt?: string | null;
  /** The order froze a bundle definition at ingestion (#3935). */
  hasBundle?: boolean;
  /**
   * What the LIST can say about the note without reading it (#3538/#3539):
   * `present`, `none` (the source asserted the buyer left nothing) or
   * `unknown` (the source could not say - which is also what a note-less row
   * reads under `OL_STORE_PII=false`). Optional for graceful degradation.
   */
  buyerNoteState?: BuyerNoteListStateValue;
  /**
   * First non-empty line of the note, at most 120 characters, no ellipsis
   * added - the browser truncates. `null` when no text is stored.
   */
  buyerNotePreview?: string | null;
  /**
   * The buyer's checkout note, DETAIL READ ONLY, in THREE states that must
   * never be collapsed: a string is the note verbatim; `null` means the source
   * asserted the buyer left none; the key ABSENT means unknown (and also "text
   * not stored" under `OL_STORE_PII=false`, where `hasBuyerNote` is still
   * true). Read it through `readBuyerNote`, never with a bare truthiness test.
   */
  buyerNote?: string | null;
  /** When an operator first marked the note read (#3538). `null` = unread. On list and detail rows. */
  buyerNoteReadAt?: string | null;
  /** OL user id of whoever first marked it read. Moves with `buyerNoteReadAt`. */
  buyerNoteReadByUserId?: string | null;
  /**
   * When the note text last changed while a different text was stored (N-22).
   * `null` = never changed. Detail only. Compare with the acknowledgements: a
   * change does not reset a bench read, so the timeline says it happened.
   */
  buyerNoteChangedAt?: string | null;
  /**
   * Per-parcel acknowledgements at the pack bench (#3538, D12), oldest first.
   * Detail only; an unacknowledged parcel is simply absent. `null` means the
   * server could not load them (not "none yet").
   */
  buyerNoteAcknowledgements?: BuyerNoteAcknowledgement[] | null;
  /**
   * The derived lifecycle phase (#2305/#2309) — "what is this order waiting on".
   * Derived server-side on every read; the FE never re-derives it. A SECOND
   * orthogonal partition beside the health bucket, never a sixth health value
   * (ADR-059). Optional for graceful degradation on a pre-#2309 payload, which
   * is the one case the phase badge renders nothing.
   */
  lifecyclePhase?: OrderLifecyclePhaseValue;
  /**
   * Still-open reservation shortfall episodes (#2350).
   *
   * **An absent or empty value is NOT a positive claim that this order is
   * fine.** Both the detail loader and the list's batched read catch to
   * empty on failure, so absence and failure are indistinguishable here by
   * design. Only the PRESENCE of an episode is a claim — never render a
   * "no shortfalls" reassurance from this field.
   */
  reservationShortfalls?: OrderReservationShortfall[];
  /**
   * When the current sales-document hold started (ISO 8601), or null (#2248).
   * The only clock an operator-facing age can run on: the reason itself is
   * level-triggered and nulled the moment it clears.
   */
  salesDocumentBlockedAt?: string | null;
  /** When the current hold ended (ISO 8601), cleared when a new one starts. */
  salesDocumentBlockReleasedAt?: string | null;
  /**
   * The batched per-order sales-document projection (#2516/#2552, ADR-065).
   * Absent when the row predates this field or the batch read found nothing
   * to attach — a surface must render the same "no document" state it already
   * does for `documentKind: null`, never treat absence as an error.
   */
  salesDocument?: SalesDocumentView;
  /**
   * Inert states this order carries (#2352/#2356) — what OpenLinker STOPPED
   * deciding about it.
   *
   * NOT the `needs_attention` health bucket: that is a member of a partition and
   * means a sync failure, while this is an orthogonal axis. An order is
   * routinely one, the other, or both, which is why the row renders them as two
   * independent badges rather than choosing between them.
   *
   * Optional for graceful degradation on a pre-#2356 payload; empty on every
   * install until a producer writes the column (#2352 shipped it undriven).
   * `reason` stays a plain string: the column is jsonb and a value written by a
   * newer release must round-trip rather than break the read — the frontend
   * narrows it and renders an unrecognised one neutrally and uncounted.
   */
  omsAttention?: OrderOmsAttentionEntry[] | null;
  /**
   * Per destination shop: did a payment that arrived after the shop got the
   * order reach it (#3963)? Optional for an older API; empty for an order no
   * shop got before it was paid.
   */
  paymentWriteback?: OrderPaymentWritebackEntry[] | null;
  /**
   * What each connection answered when OpenLinker told it the order shipped
   * (#4385). Detail read only; the source channel comes first. Absent on the
   * list read; `[]` means nothing was relayed yet.
   */
  shippingNotice?: OrderShippingNoticeEntry[];
  /**
   * The reason of this order's OPEN hold, or null when it is not held (#2340).
   * Present on EVERY row — list and detail — because the column is already
   * loaded, which is what lets the list badge it for free.
   *
   * A DISPLAY CACHE with an hourly repair window: a badge may render it, and
   * nothing gate-like may read it. Whether an order is really held is decided
   * server-side against `order_holds`, which is what both write routes do.
   */
  activeHoldReason?: HoldReason | null;
  /**
   * The open hold in full (#2341). **Detail read only** — attached by
   * `GET /orders/:id`, never by the paged list, where one query per order would
   * be an N+1. `null` when the order is not held.
   *
   * Optional on the wire, so `undefined` and `null` mean the same thing here
   * and every read must treat them identically (#939).
   */
  activeHold?: OrderHold | null;
  /** Every hold this order has ever carried, open and released (#2341). Detail only. */
  holdHistory?: OrderHold[] | null;
  /**
   * The Status-group "open return" badge (#2998). Absent means no OPEN
   * return was found for this order — never a positive "no returns" claim,
   * since the batched read is best-effort and degrades to absent on failure.
   */
  openReturn?: OrderOpenReturn;
  /**
   * Refund state derived on read from the refund records (#4130). Absent means
   * nothing was refunded or the read failed, never "not refunded". Separate
   * from `paymentStatus`, which the next poll rewrites.
   */
  refundState?: OrderRefundState;
  /**
   * Tag ids assigned to this order (#3532, D34). Absent means "not
   * projected on this read"; an empty array is a positive "no tags".
   */
  tagIds?: string[];
  /**
   * How the buyer pays (#3294). The API always sends a value, with `unknown`
   * for an unreported or unmappable one; optional here so a response from an
   * older API still type-checks. Treat absent and `unknown` identically.
   */
  paymentMethod?: PaymentMethod;
}

/**
 * Why OpenLinker holds an order itself instead of mirroring it (#3485). Mirrors
 * core `FulfillmentBlockReasonValues`; `check-fulfillment-reason-mirror.mjs`
 * keeps the two identical, in value and order (#591: no core import here).
 */
export const FulfillmentBlockReasonValues = [
  'routing-in-doubt',
  'routing-contended',
  'routing-already-live-elsewhere',
  'routing-refused',
  'routing-no-shipping-address',
  'routing-failed',
  'routing-awaiting-payment',
] as const;
export type FulfillmentBlockReasonValue = (typeof FulfillmentBlockReasonValues)[number];

/**
 * Why the ingestion intercept deliberately did not route an order (#3455,
 * #3487, #3488, #3636). Mirrors core `FulfillmentRoutingSkipReasonValues`, held
 * equal by `check-fulfillment-reason-mirror.mjs`.
 */
export const FulfillmentRoutingSkipReasonValues = [
  'own-shop-order',
  'shipped-by-other-system',
  'mirrored-before-routing',
  'source-fulfilled',
] as const;
export type FulfillmentRoutingSkipReasonValue = (typeof FulfillmentRoutingSkipReasonValues)[number];

/** Where an order OpenLinker handles itself has got in packing (#3482), in time order. */
export const OrderWorkStageValues = ['to-pack', 'packing', 'packed'] as const;
export type OrderWorkStageValue = (typeof OrderWorkStageValues)[number];

/**
 * The held reasons an operator reads as "waiting in OpenLinker" (#3482). Mirror of
 * core `WaitingFulfillmentBlockReasonValues`, held equal by
 * `scripts/check-handled-in-openlinker-mirror.mjs`. One member per line.
 */
export const WaitingFulfillmentBlockReasonValues = [
  'routing-refused',
  'routing-no-shipping-address',
  'routing-failed',
  'routing-awaiting-payment',
] as const satisfies readonly FulfillmentBlockReasonValue[];
export type WaitingFulfillmentBlockReasonValue = (typeof WaitingFulfillmentBlockReasonValues)[number];

export interface OrderHandledInOpenLinker {
  /** A split order reports its EARLIEST stage across works. */
  stage: OrderWorkStageValue;
  workCount: number;
  /**
   * `single`: every live work agrees on its packer (`assignedToUserId`, or `null`
   * for Unassigned). `mixed`: a split order with different packers. Optional for
   * a response from part 1 of #3482.
   */
  assignment?: 'single' | 'mixed';
  assignedToUserId?: string | null;
}

/** Refund state derived by the API from the order's refund records (#4130). */
export interface OrderRefundState {
  state: 'none' | 'partial' | 'full' | 'unknown';
  refundedAmount: string | null;
  currency: string | null;
}

/** The open-return badge payload (#2998) — count plus a stage hint. */
export interface OrderOpenReturn {
  count: number;
  stage: string;
}

/** One inert state as an order row carries it (#2352). */
export interface OrderOmsAttentionEntry {
  /** Which subsystem wrote it. An order can carry one entry per producer. */
  producer: string;
  /** The § 4.2 code, narrowed client-side; an unknown value renders neutrally. */
  reason: string;
  /** PII-free elaboration, rendered verbatim or not at all. */
  detail?: string | null;
  /** The sub-object it is really about — an order line — when the row is not. */
  subjectRef?: string | null;
  /** When THIS producer's entry first appeared (ISO 8601). */
  since?: string | null;
}

/** One blocklist entry a held order matched, as it was when the hold was placed (#3599). */
export interface OrderHoldBlocklistHit
  extends Omit<BuyerBlocklistEntry, 'id' | 'createdAt'> {
  entryId: string;
  /** ISO 8601. */
  addedAt: string;
}

/**
 * One `order_holds` row (#2341). Every column is projected: all of it is
 * operator-facing audit data and none of it is a secret — `note` and
 * `releaseNote` are operator free text, never buyer data.
 */
export interface OrderHold {
  /** Plain uuid — a hold is not an `ol_*` internal id. */
  id: string;
  internalOrderId: string;
  reason: HoldReason;
  note: string | null;
  /** Exactly one of `placedByUserId` / `placedByService` is set on every row. */
  placedByUserId: string | null;
  placedByService: string | null;
  /** ISO 8601. Stamped from OpenLinker's clock — a hold is an internal act. */
  placedAt: string;
  /** ISO 8601, or null while the hold is open. */
  releasedAt: string | null;
  releasedByUserId: string | null;
  releaseNote: string | null;
  /** Why the buyer blocklist held the order (#3599). Absent on an older API. */
  blocklistHits?: OrderHoldBlocklistHit[] | null;
  createdAt: string;
  updatedAt: string;
}

/** `POST /orders/:internalOrderId/holds` (#2341). */
export interface PlaceOrderHoldRequest {
  reason: HoldReason;
  /** Operator free text. Never buyer data. */
  note?: string;
}

export interface PlaceOrderHoldResult {
  hold: OrderHold;
  /**
   * A dispatch of this order was in flight when the hold landed, so a carrier
   * label may already have been minted for an order that now reads held.
   *
   * The hold IS placed either way — this reports an overlap OpenLinker could
   * not prevent. Optional because a backend predating the review does not send
   * it; absent must never read as "an overlap happened".
   */
  dispatchInFlight?: boolean;
}

/**
 * `POST /orders/:internalOrderId/holds/:holdId/release` (#2341).
 *
 * `note` is optional on the wire and conditionally required by the domain — a
 * user releasing a SERVICE-placed hold must supply one, and a 400 names that
 * case. Making it unconditionally required here would refuse a perfectly valid
 * note-less release of a user-placed hold.
 */
export interface ReleaseOrderHoldRequest {
  note?: string;
}

export interface ReleaseOrderHoldResult {
  hold: OrderHold;
  /**
   * What OpenLinker did about the provisioning run the hold was suppressing.
   * REPORTED rather than assumed — a `failed` here means the hold is gone and
   * the order is still un-provisioned. Optional so an API predating #2341
   * degrades to "released" rather than to a fabricated success.
   */
  provisioningResume?: ProvisioningResume;
}

// Result ordering for the orders list (#927, extended #944). Mirrors
// `OrderRecordSortValues` in `@openlinker/core/orders`. `dispatchBy` = ship-by
// ascending (triage default); `customer`/`items`/`status`/`total` back the
// sortable table columns (server-side).
export const OrderSortValues = [
  'createdAt',
  // #4025 - when the buyer placed the order (NULLs last both ways). Mirrors
  // `OrderRecordSortValues` in core.
  'placedAt',
  'dispatchBy',
  'customer',
  'items',
  'status',
  'total',
  'fulfillment',
  'payment',
] as const;
export type OrderSortValue = (typeof OrderSortValues)[number];

// Sort direction (#944). Mirrors `OrderRecordSortDirectionValues` in core.
export const OrderSortDirectionValues = ['asc', 'desc'] as const;
export type OrderSortDirection = (typeof OrderSortDirectionValues)[number];

// Derived order-health buckets (#929). Hand-mirrored from `OrderHealthValues`
// in `@openlinker/core/orders` per the FE-001 contract strategy — keep in sync.
// Partition the order set: every record maps to exactly one bucket, so the KPI
// segment counts sum to the total. Canonical precedence (highest wins) lives in
// `deriveOrderHealth` (lib/order-health.ts), the single FE source of truth.
export const OrderHealthValues = [
  'source_deleted',
  'awaiting_mapping',
  'needs_attention',
  'synced',
  'awaiting_dispatch',
] as const;
export type OrderHealthValue = (typeof OrderHealthValues)[number];

/**
 * Per-health-bucket counts from `GET /orders/status-summary` (#929). Mirrors
 * `OrderHealthSummaryResponseDto` (BE). `total` equals the sum of the buckets.
 */
export interface OrderHealthSummary {
  total: number;
  /** Orders per status shown on the row (#4664). Absent on an older API. */
  byOrderStatus?: Record<DisplayStatusKind, number>;
  sourceDeleted: number;
  awaitingMapping: number;
  needsAttention: number;
  synced: number;
  awaitingDispatch: number;
  /**
   * Orders carrying a persisted sales-document block (#2100). ORTHOGONAL to the
   * buckets above — a blocked order is also counted in exactly one of them — so
   * this never joins the KPI segment row and must not be added to their sum.
   * Optional for graceful degradation against an older API.
   */
  salesDocumentBlocked?: number;
  /**
   * Orders whose routing decision narrowed the destination fan-out in an
   * ATTENTION-WORTHY way (#2703/#2704). Orthogonal to the five health buckets
   * and never part of their sum, exactly like `salesDocumentBlocked`. Excludes
   * the neutral `'routed-to-no-destination'` decision.
   */
  destinationRoutingBlocked?: number;
  /**
   * #3482 - orders OpenLinker holds as waiting (out of stock, no address, a
   * routing error). Orthogonal to the health buckets, never part of their sum.
   * Optional for an older API.
   */
  waitingInOpenLinker?: number;
  /** When the oldest waiting order started waiting (ISO 8601), or `null` / absent. */
  waitingInOpenLinkerOldestAt?: string | null;
  /** #3482 - orders with a live pack-bench work whose box is not shut (To pack / Packing). */
  onPackBench?: number;
  /**
   * Orders where the shop and the channel named DIFFERENT tax rates (#2254).
   * Its OWN count, never inside `salesDocumentBlocked` — a conflict does not
   * stop the invoice, so an order can be in conflict and perfectly healthy.
   * Optional for graceful degradation against an older API.
   */
  taxRateConflict?: number;
  /**
   * When the oldest still-held order was held (ISO 8601), or `null`/absent when
   * nothing is held (#2254). The blocked chip folds an age into its own label
   * from this, rather than adding a third dotted badge to a row that already
   * carries two SLA badges.
   */
  salesDocumentBlockedOldestAt?: string | null;
  /**
   * Orders whose sales document is issued ONLY on request (#2554, the
   * `trigger-model-manual` gate reason) — reported separately, and neutrally,
   * from `salesDocumentBlocked`. Manual is the default trigger model, so on a
   * manual install every uninvoiced order carries it; counting it as blocked
   * would put a large red number on a healthy install (ADR-041 §54). Optional
   * for graceful degradation against an older API.
   */
  salesDocumentIssuedOnRequest?: number;
  /**
   * Orders carrying at least one COUNTED OMS inert state (#2353). A third
   * orthogonal axis: never inside `salesDocumentBlocked` or `taxRateConflict`,
   * and never part of the health partition, so it must not be added to their
   * sum. A reason this build does not recognise is never counted.
   * Optional for graceful degradation against an older API.
   */
  omsAttention?: number;
  /**
   * Orders where a shop still shows the order unpaid and OpenLinker gave up
   * sending the payment (#3963). Its own axis, never inside the health
   * partition. Optional for an older API.
   */
  paymentNotSent?: number;
  /**
   * #4025 - counts for the redesigned orders filters. All optional for graceful
   * degradation against an older API; an absent count is "unknown", never `0`.
   * `openReturn` / `hasBuyerNote` / `dueWithin24h` use the same predicates as
   * the `openReturn` / `hasBuyerNote` / `dueBefore` filters.
   */
  openReturn?: number;
  hasBuyerNote?: number;
  /** Orders with an unread buyer message (#3609); the `hasUnreadBuyerMessages` predicate. */
  hasUnreadBuyerMessages?: number;
  /** Orders carrying a gift line / a bundle (#3935); the `withGift` / `withBundle` predicates. */
  withGift?: number;
  withBundle?: number;
  /** Orders whose promotion gift was not added; absent when unknown (#3935). */
  giftNotAdded?: number;
  giftShopRejected?: number;
  dueWithin24h?: number;
  /** Held orders per hold reason (#3599). Absent reason = none held for it. */
  byHoldReason?: Partial<Record<string, number>>;
  /** Order count per source connection id, with the source scope itself removed. Absent id = no orders. */
  bySource?: Record<string, number>;
  /** "Needs a look" group totals - each a UNION, never the sum of its members' counts. */
  attention?: OrderAttentionSummary;
}

/** #4025 - mirrors core `OrderAttentionSummary`. */
export interface OrderAttentionSummary {
  lateToShip: number;
  stuck: number;
  /** Absent when the open returns could not be read (unknown, never 0). */
  toHandle?: number;
}

export interface OrderFilters {
  /** Orders of every account of this sales space. */
  salesSpaceId?: string;
  sourceConnectionId?: string;
  syncStatus?: OrderSyncStatusValue;
  customerId?: string;
  createdFrom?: string;
  createdTo?: string;
  recordStatus?: OrderRecordStatusValue;
  /** Filter to a single derived health bucket (#929). */
  health?: OrderHealthValue;
  /** Result ordering (#927/#944); `dispatchBy` = ship-by ascending (triage default). */
  sort?: OrderSortValue;
  /** Sort direction for `sort` (#944); defaults per-column server-side when omitted. */
  dir?: OrderSortDirection;
  /** SLA "breaching / overdue" filter (#927): ISO instant; keeps orders with a ship-by deadline ≤ this. */
  dueBefore?: string;
  /** Ship-by SLA bucket filter (#1108). */
  slaState?: SlaStateValue;
  /** Fulfillment-rollup filter (#1108). */
  fulfillmentState?: FulfillmentRollupStateValue;
  /**
   * Sales-document block filter (#2100). An independent axis that composes with
   * `health` — "synced AND invoicing blocked" is the common shape of the problem.
   */
  salesDocumentBlocked?: boolean;
  /**
   * #2703/#2704 — its own axis, ANDed with `health` and the others server-side.
   * `true` keeps only orders carrying an attention-worthy routing narrowing.
   */
  destinationRoutingBlocked?: boolean;
  /** #3482 - its own axis: `true` keeps only orders OpenLinker holds as waiting. */
  waitingInOpenLinker?: boolean;
  /** #3482 - its own axis: `true` keeps only orders with work on the pack bench. */
  onPackBench?: boolean;
  /**
   * Cancellation filter (#2306): `false` excludes cancelled orders, `true` keeps
   * only them, omitted does not filter. The dispatch-risk page passes `false` so
   * its rows match the counts `slaSummary` returns under the same scope.
   */
  cancelled?: boolean;
  /**
   * Filter to a single derived lifecycle phase (#2310), `?phase=`. Composes with
   * `health` rather than replacing it — the two axes are orthogonal, so "synced
   * AND blocked" is a real and common shape.
   */
  phase?: OrderLifecyclePhaseValue;
  /**
   * Tax-rate conflict filter (#2254). A separate axis, and it has to be: the
   * rows it finds are usually already invoiced, which is exactly why they are
   * invisible in every other view.
   */
  taxRateConflict?: boolean;
  /**
   * OMS inert-state filter (#2353), `?attention=`. A THIRD orthogonal axis
   * beside `health` and `salesDocumentBlocked`, ANDed with both server-side.
   *
   * Deliberately NOT `health=needs_attention` — two params one word apart
   * meaning different things is the trap the backend named when it kept the
   * repository filter as the full `omsAttention` axis while the query param
   * stayed the operator-facing `attention`.
   */
  attention?: boolean;
  /** #3963 - orders whose payment did not reach a shop (`?paymentNotSent=`). */
  paymentNotSent?: boolean;
  /**
   * #4440 - effective payment state, sent comma-separated as `?paymentStatus=`.
   * `cod` also matches an order paid by cash on delivery. Empty = no filter.
   */
  paymentStatus?: PaymentStatus[];
  /**
   * Narrow to orders carrying ONE attention reason (#3961), sent as
   * `?attentionReason=`. Backs the "Changed by the shop" chip.
   */
  attentionReason?: string;
  /**
   * Narrow to orders held for ONE reason (#2342), sent as `?hold=`.
   *
   * Deliberately reason-scoped with no "any" value: `?phase=held` (#2310)
   * already answers "show me held orders" and carries a real count, so a second
   * boolean control would mean the same thing twice. This is the axis the phase
   * chip cannot express. Composes with `phase` and `health` like every other
   * filter on the page.
   */
  holdReason?: HoldReason;
  /**
   * "Is it packed" filter (#2997). ANDed with `health`, not a sixth bucket —
   * an order is routinely packed AND `needs_attention`.
   */
  packed?: boolean;
  /**
   * Free-text search (#3527/#3528): order number, buyer name, buyer email,
   * any line SKU, or a shipment tracking number. Debounced client-side
   * before landing here (`?search=`).
   */
  search?: string;
  /**
   * "Has an open return" filter (#2998). "Open" is the `/returns` list's own
   * `all_open` segment predicate, reused server-side rather than redefined
   * here.
   */
  openReturn?: boolean;
  /**
   * "With buyer note" filter (#3539), `?hasBuyerNote=`. Server-side: the API
   * maps it to the indexed `hasBuyerNote` column, so it narrows the whole
   * result set and not just the loaded page.
   */
  hasBuyerNote?: boolean;
  /** "With a new message" filter (#3609), `?hasUnreadBuyerMessages=`. */
  hasUnreadBuyerMessages?: boolean;
  /**
   * Buyer data retention (#4289), `?hidden=`. `true` shows ONLY orders the
   * retention rule hid; `false` or omitted excludes them, which is the default
   * list, search and count. Hidden orders are never deleted.
   */
  hidden?: boolean;
  /**
   * "With a gift" filter (#3940), `?withGift=`: orders carrying a gift line,
   * whoever decided it (the channel, a cart rule, a promotion, an operator).
   */
  withGift?: boolean;
  /** "With a bundle" filter (#3935), `?withBundle=`: orders carrying a bundle. */
  withBundle?: boolean;
  /** "Gift not added" / "Shop rejected the gift" filters (#3935). */
  giftNotAdded?: boolean;
  giftShopRejected?: boolean;
  /** The status a row shows (#4666), `?orderStatus=`. */
  orderStatus?: DisplayStatusKind;
  /** One tag id (#3532, D34), `?tag=`. Mutually exclusive with `untagged`. */
  tag?: string;
  /** "No tags" filter (#3532), `?untagged=`. Mutually exclusive with `tag`. */
  untagged?: boolean;
}

/**
 * Per-SLA-bucket counts from `GET /orders/sla-summary` (#1108). Mirrors
 * `OrderSlaSummaryResponseDto` (BE). `total` equals the sum of the buckets.
 */
export interface OrderSlaSummary {
  total: number;
  onTrack: number;
  atRisk: number;
  overdue: number;
  none: number;
}

/**
 * Window for `GET /orders/pipeline-summary` (#4552). ISO instants; pass the
 * operator's local day. Both omitted means the server's current UTC day.
 */
export interface OrderPipelineSummaryFilters {
  from?: string;
  to?: string;
}

/**
 * Start page order pipeline from `GET /orders/pipeline-summary` (#4552).
 * Mirrors `OrderPipelineSummaryResponseDto` (BE). The six steps count orders
 * placed in the window and are mutually exclusive but not a partition;
 * `dueToday` counts unshipped orders whose ship-by deadline falls in the
 * window, whatever their placement date.
 */
export interface OrderPipelineSummary {
  new: number;
  toPack: number;
  packed: number;
  shipped: number;
  delivered: number;
  failed: number;
  dueToday: number;
}

/**
 * Scope filters for the health-summary count (#929) — source/customer/date
 * subset only. Intentionally excludes `health` so the aggregate can't be
 * self-filtered. Mirrors `OrderHealthSummaryQueryDto` (BE).
 */
export interface OrderHealthSummaryFilters {
  /** Orders of every account of this sales space. */
  salesSpaceId?: string;
  sourceConnectionId?: string;
  customerId?: string;
  createdFrom?: string;
  createdTo?: string;
  /**
   * Cancellation scope (#2306). Honoured by `GET /orders/sla-summary` only —
   * `status-summary` ignores it, since health is an orthogonal axis. Omitted
   * means unscoped; the dispatch-risk page passes `false` because a cancelled,
   * never-shipped order otherwise counts as `overdue`.
   */
  cancelled?: boolean;
  /**
   * Buyer data retention (#4289): `true` counts only the orders the retention rule
   * hid, so the KPI cards agree with `/orders?hidden=true`. Omitted or `false`
   * excludes them, like the default list.
   */
  hidden?: boolean;
}

export interface OrderPagination {
  limit?: number;
  offset?: number;
}

export interface PaginatedOrders {
  items: OrderRecord[];
  total: number;
  limit: number;
  offset: number;
}

/** `POST /orders/:id/retry-routing` (#3558): the route job is only enqueued. */
export interface RetryOrderRoutingResult {
  internalOrderId: string;
  jobId: string;
}

export interface RetryOrderDestinationResult {
  internalOrderId: string;
  destinationConnectionId: string;
  jobId: string;
  jobType: string;
}

/**
 * Per-lifecycle-phase counts from `GET /orders/lifecycle-summary` (#2309).
 * Mirrors `OrderLifecyclePhaseSummaryResponseDto` (BE), camelCase per phase.
 * The phases partition the set, so the nine buckets sum to `total`.
 *
 * `vendorAuthoritative`, `held` and `amending` are structurally 0 until Waves 2
 * and 4 supply their producers — a correct report about a fact OL does not yet
 * record, not a gap.
 */
export interface OrderLifecyclePhaseSummary {
  total: number;
  cancelled: number;
  vendorAuthoritative: number;
  delivered: number;
  inTransit: number;
  fulfillmentFailed: number;
  held: number;
  amending: number;
  blocked: number;
  ready: number;
}

/**
 * One line of an order's cost-at-order-time read (#3588, D27). Mirrors
 * `apps/api/src/orders/http/dto/order-line-costs-response.dto.ts`. Amounts are
 * in the ORDER currency; `0` cost is real, `null` means not recorded.
 */
export type OrderLineGapReason =
  | 'no-cost'
  | 'cost-entered-after-sale'
  | 'no-variant'
  | 'currency-mismatch';

export interface OrderLineCost {
  lineNumber: number;
  productId: string;
  variantId: string | null;
  sku: string | null;
  quantity: number;
  netAmount: number | null;
  costState: 'recorded' | 'not-recorded';
  unitCostNet: string | null;
  unitCostCurrency: string | null;
  costOfGoods: number | null;
  margin: number | null;
  gapReason: OrderLineGapReason | null;
  netEligible: boolean;
}

export interface OrderGiftSlotCost {
  lineId: string;
  componentLineId: string;
  variantId: string;
  quantity: number;
  /** Net cost of the gift units in the order currency; `null` when unknown. */
  totalCostNet: number | null;
}

export interface OrderLineCostsResult {
  currency: string | null;
  lines: OrderLineCost[];
  /** Absent from an API that predates gift slots (#3934). */
  giftSlots?: OrderGiftSlotCost[];
}

/**
 * An internal order note (#3531). `editedAt` is the "edited" marker (D33);
 * `showToPacker` is decision D12's pack-bench visibility flag.
 */
export interface OrderNote {
  id: string;
  internalOrderId: string;
  authorUserId: string;
  /** Frozen at creation (#2282) — never a live lookup, so it survives a deleted author account. */
  authorUsername: string;
  body: string;
  showToPacker: boolean;
  editedAt: string | null;
  /** null = not pinned. At most one note per order carries a value. */
  pinnedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateOrderNoteRequest {
  body: string;
  showToPacker?: boolean;
}

export interface UpdateOrderNoteRequest {
  body?: string;
  showToPacker?: boolean;
}

/**
 * One `GET /orders/:id/notes/timeline` entry (#3531) — an authored note act
 * for the order's Activity timeline. `kind` is read as a plain string (see
 * `order-note-timeline.schema.ts`): a kind this build predates still renders.
 * `body` is the text as of that act; `null` for a deletion and a flag change.
 */
export interface OrderNoteTimelineEntry {
  noteId: string;
  kind: string;
  occurredAt: string;
  actorUsername: string;
  body: string | null;
  /** The packer flag as a result of the act; `null` when the act did not set it. */
  showToPacker: boolean | null;
}

/**
 * The closed `--tag-*` colour vocabulary (#3532/#3533). Mirrors
 * `OrderTagColorValues` in `@openlinker/core/orders` — the FE-001 contract
 * strategy (`apps/web` cannot import `@openlinker/core`, #591).
 */
export const OrderTagColorValues = [
  'grey',
  'blue',
  'teal',
  'green',
  'amber',
  'orange',
  'pink',
  'violet',
] as const;
export type OrderTagColorValue = (typeof OrderTagColorValues)[number];

/** One order tag (#3532, D34). */
export interface OrderTag {
  id: string;
  name: string;
  color: OrderTagColorValue;
  orderCount: number;
  createdAt: string;
  updatedAt: string;
}

import type { BulkOrderTagRowResult } from './order-bulk-actions.types';

/** `POST /order-tags/:tagId/bulk-assign` result (#3532). */
export interface BulkAssignOrderTagResult {
  tagId: string;
  /** Orders that gained the tag by this call. */
  added: number;
  /** Orders that already carried it. */
  alreadyTagged: number;
  /** Orders whose row failed (#3545); 0 on a clean run. */
  failed?: number;
  /** Per-order outcome, in request order. Absent on a pre-#3545 payload. */
  results?: BulkOrderTagRowResult[];
}

/**
 * The export's own closed column vocabulary (#3534). Mirrors
 * `ORDER_EXPORT_COLUMN_IDS` in
 * `@openlinker/core/orders` (the FE-001 contract strategy, #591) — a column
 * preset's `columns` array is free-form on the wire (#3530's own docblock),
 * but a preset built from THIS list is guaranteed to survive
 * `narrowOrderExportColumns` on the export job intact.
 */
export const ORDER_EXPORT_COLUMN_IDS = [
  'internalOrderId',
  'orderNumber',
  'sourceConnectionId',
  'customerName',
  'customerEmail',
  'country',
  'placedAt',
  'createdAt',
  'recordStatus',
  'currency',
  'totalAmount',
  'itemCount',
  'skus',
  'packed',
  'fulfillmentState',
  'orderStatus',
] as const;
export type OrderExportColumnIdValue = (typeof ORDER_EXPORT_COLUMN_IDS)[number];

/**
 * Mirrors core's `ORDER_EXPORT_DEFAULT_COLUMNS` — what the export job writes
 * when a request names no columns. The dialog starts from THIS set so what it
 * shows ticked is what the file would contain anyway (#3507 U1).
 * Guarded, with the two lists around it, by
 * `scripts/check-order-export-columns-mirror.mjs`.
 */
export const ORDER_EXPORT_DEFAULT_COLUMNS: readonly OrderExportColumnIdValue[] = [
  'orderNumber',
  'customerName',
  'placedAt',
  'currency',
  'totalAmount',
  'itemCount',
  'recordStatus',
  'orderStatus',
];

/**
 * Mirrors core's `ORDER_EXPORT_PII_COLUMNS` — the columns the job blanks under
 * `OL_STORE_PII=false`, and the ones the dialog's personal-data warning keys on.
 * `country` is deliberately absent: redaction keeps it.
 */
export const ORDER_EXPORT_PII_COLUMNS: readonly OrderExportColumnIdValue[] = [
  'customerName',
  'customerEmail',
];

/**
 * The `/orders` LIST's own toggleable-column vocabulary (#3530 recovery
 * pass) — structurally distinct from `ORDER_EXPORT_COLUMN_IDS`
 * (spreadsheet-shaped scalars) because the list's columns are composite
 * (`customer` renders a name AND a city; `money` renders four stacked
 * figures). Deliberately DISJOINT id strings from the export vocabulary, so
 * one saved `OrderColumnPreset.columns` array can hold both sets at once —
 * each surface's `OrderColumnPresetManager` narrows to the ids it
 * recognises and ignores the rest (`order-column-preset-manager.tsx`'s own
 * docblock).
 *
 * `select` (the bulk-action checkbox) and `order` (row identity) are NOT
 * here — they are structural, not optional, and always render first.
 */
export const ORDER_LIST_COLUMN_IDS = ['customer', 'channel', 'status', 'shipment', 'money'] as const;
export type OrderListColumnIdValue = (typeof ORDER_LIST_COLUMN_IDS)[number];


/**
 * A personal, named, ordered column set (#3530, D32). `userId: null` marks
 * the single workspace default the read API resolves separately — it never
 * appears inside a user's own array.
 */
export interface OrderColumnPreset {
  id: string;
  userId: string | null;
  name: string;
  columns: string[];
  createdAt: string;
  updatedAt: string;
}

/** The orders export run vocabulary (#3534, D35). Mirrors `@openlinker/core/orders`. */
export const OrderExportFormatValues = ['csv', 'xlsx'] as const;
export type OrderExportFormatValue = (typeof OrderExportFormatValues)[number];

export const OrderExportScopeValues = ['filtered', 'selected'] as const;
export type OrderExportScopeValue = (typeof OrderExportScopeValues)[number];

export const OrderExportStatusValues = ['pending', 'ready', 'failed'] as const;
export type OrderExportStatusValue = (typeof OrderExportStatusValues)[number];

/** Above this row count, the export runs in the background (D47). */
export const ORDER_EXPORT_BACKGROUND_THRESHOLD = 5000;

export interface OrderExportRun {
  id: string;
  status: OrderExportStatusValue;
  format: OrderExportFormatValue;
  scope: OrderExportScopeValue;
  rowCount: number | null;
  containsPii: boolean | null;
  errorMessage: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface CreateOrderExportRequest {
  format?: OrderExportFormatValue;
  scope?: OrderExportScopeValue;
  selectedOrderIds?: string[];
  columns?: string[];
  placedFrom?: string;
  placedTo?: string;
  // The rest of the current /orders filters + sort, merged in verbatim by
  // the caller (`buildExportFilterParams`) so the export always matches
  // "current view" without restating every field here.
  [key: string]: unknown;
}

/**
 * One attempt to email a sales document to the buyer (#3550/#3551), from
 * `GET /orders/:orderId/document-emails`. Carries no recipient by design.
 */
export interface OrderDocumentEmailEntry {
  id: string;
  documentKind: string;
  documentId: string;
  sentVia: 'provider' | 'openlinker' | null;
  outcome: 'sent' | 'failed';
  failureReason: string | null;
  failureMessage: string | null;
  createdAt: string;
}

/**
 * What "Check again" / "Keep as is" did to an order the source changed after it
 * went to packing (#3961). Codes only; the sentences live under `orders.sourceChange` in the locale files.
 */
export const SourceChangeOutcomeValues = [
  'nothing-to-do',
  'applied',
  'held',
  'shipped',
  'accepted',
  'contended',
  'failed',
] as const;
export type SourceChangeOutcome = (typeof SourceChangeOutcomeValues)[number];

export interface SourceChangeLine {
  orderLineId: string;
  from: number;
  to: number;
}

export interface SourceChangeResult {
  outcome: SourceChangeOutcome;
  cause: string | null;
  lines: SourceChangeLine[];
}

/**
 * What OpenLinker knows about a payment at ONE destination shop (#3963).
 * `state` stays a plain string: the column is jsonb, and a value from a newer
 * release must round-trip; the UI renders an unrecognised one neutrally.
 */
export const PaymentWritebackStateValues = [
  'awaiting',
  'sending',
  'paid-in-shop',
  'created-paid',
  'retrying',
  'not-sent',
  'cod',
  'not-tracked',
  'skipped-by-setting',
  'handled',
] as const;
export type PaymentWritebackState = (typeof PaymentWritebackStateValues)[number];

/** Written only for a channel that finds the parcel by itself, from the label (#4692). */
export const ParcelLinkStateValues = ['awaiting-link', 'linked', 'not-linked'] as const;
export type ParcelLinkState = (typeof ParcelLinkStateValues)[number];

export const ShippingNoticeStateValues = [
  'pending',
  'ok',
  'rejected',
  'retry',
  'unsupported',
  ...ParcelLinkStateValues,
] as const;
export type ShippingNoticeState = (typeof ShippingNoticeStateValues)[number];

export interface OrderShippingNoticeEntry {
  connectionId: string;
  role: 'source' | 'mirror';
  state: ShippingNoticeState;
  at: string;
  /** Platform error text; the server sends it to admins only. */
  errorDetail?: string;
  /** `rejected` only: 401/403 when the channel refused access; sent to every role (#4464). */
  accessDeniedStatus?: number;
  /** `ok` only: the channel took the notice but still lacks part of it (#4448). */
  warning?: ShippingNoticeWarning;
}

export const ShippingNoticeWarningValues = ['carrier-not-mapped', 'tracking-not-recorded', 'status-not-changed'] as const;
export type ShippingNoticeWarning = (typeof ShippingNoticeWarningValues)[number];

export interface OrderPaymentWritebackEntry {
  destinationConnectionId: string;
  state: string;
  at: string;
  attempts: number;
  reason: string | null;
  detail: string | null;
  /** The shop still shows the order unpaid and OpenLinker gave up. */
  problem: boolean;
}

/** `POST /shipments/orders/:orderId/retry-tracking` (#4464). */
export interface RetryShippingNoticeTrackingResult {
  /** Shipments sent again; empty when no relay was owed. The answers land in `shippingNotice`. */
  retried: Array<{ shipmentId: string; path: 'tracking-poll' | 'waybill' }>;
}

export interface PaymentWritebackRetryResult {
  enqueued: number;
}

export interface PaymentWritebackHandledResult {
  updated: number;
}


/** A line with no catalogue product (#4461). */
export interface UnmatchedOrderLine {
  lineId: string;
  name: string | null;
  sku: string | null;
  quantity: number;
  externalOfferId: string | null;
  /** The rate the channel reported; `null` when it reported none. */
  channelTaxRate: string | null;
}

/** An operator's decision to process a line without a product (#4461). */
export interface UnmatchedLineAcceptance {
  lineId: string;
  /** The operator's rate; `null` = the channel's rate is used. */
  taxRate: string | null;
  acceptedByUserId: string | null;
  acceptedAt: string;
}

export interface UnmatchedLinesResult {
  lines: UnmatchedOrderLine[];
  acceptances: UnmatchedLineAcceptance[];
}

export interface UnmatchedLinesWriteResult {
  /** The re-sync of the order from its source; the decision is saved either way. */
  resume: 'enqueued' | 'skipped' | 'failed';
  otherOrdersEnqueued?: number;
}
