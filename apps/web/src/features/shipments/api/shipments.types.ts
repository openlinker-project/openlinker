/**
 * Shipments Feature Types
 *
 * Frontend transport types for the shipments API (#770). Mirrors the backend
 * `ShipmentResponseDto` contract (#846 + the #770 `customerId` enrichment). All
 * date fields are ISO 8601 strings.
 *
 * @module apps/web/src/features/shipments/api
 */

import { getMessages } from '../../../shared/i18n';
import type { OrderSummary } from '../../../shared/types/order-summary.types';
import type { DisplayStatus, DoNotSendReason } from './display-status.types';
import { labelGetters } from '../lib/label-getters';

/**
 * Maximum page size accepted by `GET /shipments` (backend `@Max(100)` on the
 * list query DTO). Requesting a higher `limit` returns HTTP 400. Keep in sync
 * with the backend validator.
 */
export const SHIPMENTS_MAX_LIMIT = 100;

/** Default page size for the `/shipments` list — modest, since each page also
 * triggers up to N deduped order→customer lookups server-side. */
export const SHIPMENTS_PAGE_SIZE = 20;

export const SHIPMENT_STATUS_VALUES = [
  'draft',
  'generated',
  'dispatched',
  'in-transit',
  'delivered',
  'failed',
  'cancelled',
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUS_VALUES)[number];

/** The views of the list (#4664): each shipment is in exactly one, by the status its row shows. */
export const SHIPMENT_VIEW_VALUES = ['held', ...SHIPMENT_STATUS_VALUES] as const;
export type ShipmentView = (typeof SHIPMENT_VIEW_VALUES)[number];

/**
 * FE mirror of the BE `ShippingMethodValues`
 * (`libs/core/src/shipping/domain/types/shipping-method.types.ts`).
 *
 * - `'paczkomat'` / `'kurier'` / `'pickup'` — provider-issued shipments
 *   (branches 2/3: InPost own-contract, Allegro Delivery source-brokered, DPD
 *   Polska courier + parcel-shop). `'pickup'` is the carrier-neutral
 *   parcel-shop / PUDO method (DPD Pickup, #963); like `'paczkomat'` it carries
 *   an operator- or buyer-supplied point id on `paczkomatId`.
 * - `'omp'` — **projection-only** rows (branch-1, #834): the destination OMP
 *   ships externally and OL holds no provider id / label.
 *   `FulfillmentStatusSyncService` is the sole writer. No
 *   `ShippingProviderManagerPort` ever advertises `omp`.
 *
 * Adding a new BE method requires widening this array AND
 * `SHIPPING_METHOD_LABEL` below — `Record<ShippingMethod, string>` makes the
 * compiler fail loudly on omission (intentional: stops the kind of FE↔BE
 * value-level drift that bit us in #886 — and the `'pickup'` mirror gap #966 fixed).
 */
export const SHIPPING_METHOD_VALUES = ['paczkomat', 'kurier', 'pickup', 'omp'] as const;
export type ShippingMethod = (typeof SHIPPING_METHOD_VALUES)[number];

/**
 * Carrier-neutral delivery intent — the dispatch *caller* contract (#979,
 * ADR-020). The operator/form expresses where the parcel goes; the BE dispatch
 * seam resolves the carrier-specific `ShippingMethod`. **FE mirror** of the BE
 * `DeliveryIntentValues` — keep in sync (same FE↔BE drift discipline as
 * `SHIPPING_METHOD_VALUES`, #966).
 */
export const DELIVERY_INTENT_VALUES = ['pickup_point', 'address'] as const;
export type DeliveryIntent = (typeof DELIVERY_INTENT_VALUES)[number];

/**
 * Operator-readable label per delivery intent (#1826). `Record<DeliveryIntent,
 * string>` (not `Partial<>`) so a new intent fails type-check until labelled —
 * same discipline as `SHIPPING_METHOD_LABEL`.
 */
export const DELIVERY_INTENT_LABEL: Record<DeliveryIntent, string> = labelGetters(
  DELIVERY_INTENT_VALUES,
  () => getMessages('shipments').shipmentsTypes.deliveryIntents
);

/**
 * Operator-readable label per shipping method. Used by the `/shipments`
 * Method column and the method-filter dropdown so the UI doesn't surface raw
 * enum values. `Record<ShippingMethod, string>` (not `Partial<>`) so a new
 * method addition fails type-check until the label is supplied.
 */
export const SHIPPING_METHOD_LABEL: Record<ShippingMethod, string> = labelGetters(
  SHIPPING_METHOD_VALUES,
  () => getMessages('shipments').shipmentsTypes.shippingMethods
);

/**
 * Mirrors the API's REDACTED_ERROR_MESSAGE (apps/api/src/shipping/http/dto/shipment-response.dto.ts).
 *
 * The API substitutes this exact string for `errorMessage` when the requesting
 * session lacks `shipments:write` (#1826), so it is a real wire value the FE
 * receives — not FE-side decoration. Every FE surface that renders or groups
 * `errorMessage` compares against this constant instead of re-typing the
 * literal, so a wording change on the backend surfaces as one edit here.
 */
export const REDACTED_ERROR_MESSAGE = 'Details hidden for this role.';

/** Mirror of the BE `ShipmentParcelResponseDto` (mm / g, carrier size code). */
export interface ShipmentParcel {
  template: string | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  weightGrams: number | null;
}

/** Why a label was added after the order's first one (#4467). Mirrors the API. */
export type ShipmentLabelReason = 'second-parcel' | 'replacement';

/** Recipient and city from the order's shipping address. Mirrors the API. */
export interface ShipmentShipTo {
  name: string | null;
  city: string | null;
}

export interface Shipment {
  id: string;
  orderId: string;
  /** Internal customer id of the shipment's order (resolved server-side); null
   * when the order has no customer or is unknown. The UI resolves the display
   * name from it via `CustomerEntityLabel`. */
  customerId: string | null;
  connectionId: string;
  shippingMethod: ShippingMethod;
  status: ShipmentStatus;
  /** `return` for a return label (#2373); optional so an older API still type-checks. */
  direction?: 'outbound' | 'return';
  providerShipmentId: string | null;
  paczkomatId: string | null;
  /** Source marketplace delivery-method id this shipment was routed from (#1826). */
  sourceDeliveryMethodId: string | null;
  /** Carrier-neutral delivery intent the dispatch was requested with (#979, ADR-020, #1826).
   * Null for branch-1/omp projection rows (no label, no intent). */
  deliveryIntent: DeliveryIntent | null;
  trackingNumber: string | null;
  /**
   * Structured rejection-code discriminator (#1918) from the same provider
   * rejection that produced `errorMessage` — e.g.
   * `preflight.missing-parcel-template`, `api.http-503`, or a carrier-
   * surfaced code. Unlike `errorMessage`, never redacted for `viewer` (short
   * discriminator, not carrier prose).
   */
  providerCode: string | null;
  /**
   * The carrier's per-field rejection reasons (#4462) that came with
   * `errorMessage`, e.g. `{ 'custom_attributes.target_point': ['does_not_exist'] }`.
   * `null` for a viewer (redacted like `errorMessage`) or when none were
   * reported; absent on an older API.
   */
  providerFieldErrors?: Record<string, string[]> | null;
  /** What the carrier refused, in one line. Null for a viewer. */
  refusalText?: string | null;
  /**
   * Actual carrier-of-record (#769) — distinct from the dispatcher
   * (`connectionId.platformType`). Lowercase-kebab canonical form (see
   * `KNOWN_CARRIER_VALUES`). Drives the public-tracker URL composition in
   * `lib/carrier-tracking-url.ts`. Null until the carrier resolves
   * asynchronously (Allegro Delivery) or always populated synchronously
   * (`'inpost'` for own-contract InPost).
   */
  carrier: string | null;
  labelPdfRef: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  failedAt: string | null;
  /**
   * When a void the carrier did not confirm was recorded (#4334). Optional
   * until the backend sends it: absent reads as "no in-doubt void".
   */
  voidInDoubtAt?: string | null;
  /**
   * The carrier service the label was bought with (#4337), e.g. an InPost ShipX
   * service code. `null`/absent when not stored.
   */
  serviceCode?: string | null;
  /** Cash on delivery the label was bought with (#4337); `null` when none. */
  cashOnDelivery?: { amount: number; currency: string } | null;
  /**
   * The parcel the label was bought with (#4336). `null` for a shipment created
   * before it was stored; absent on an older API.
   */
  parcel?: ShipmentParcel | null;
  /**
   * Why this label was added after the order's first one (#4467). `null`/absent
   * for an ordinary label.
   */
  labelReason?: ShipmentLabelReason | null;
  /** The shipment a replacement took over from (#4467). */
  replacesShipmentId?: string | null;
  /**
   * When a replacement took over from this label although the carrier did not
   * cancel it (#4467). It still exists at the carrier but no longer counts.
   */
  supersededAt?: string | null;
  errorMessage: string | null;
  /** The status a row shows (#4661); `null` on an answer to a write, which is not a status read. */
  displayStatus?: DisplayStatus | null;
  /** Why this parcel must not be handed over (#4664). */
  doNotSend?: DoNotSendReason | null;
  /** Until when the sales channel promised the delivery (#4663). */
  deliverBy?: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Batched order-identity projection (#1995). Only populated by `GET
   * /shipments` (the list endpoint) — single-shipment reads carry `null`
   * (not fetched there).
   */
  orderSummary: OrderSummary | null;
  /**
   * Recipient and city from the order's shipping address. `GET /shipments`
   * only; `null` for a role without `shipments:write`, and the fields are
   * `null` when the address is absent or stored redacted.
   */
  shipTo?: ShipmentShipTo | null;
  /**
   * Consecutive waybill-relay failures (#2073), or `null` when this shipment's
   * relay has never failed / a successful relay cleared the history.
   *
   * `stuck` is derived SERVER-SIDE and rendered here as-is. The threshold that
   * produces it deliberately has no frontend copy: `apps/web` cannot import
   * `@openlinker/core` (#591), so a browser-side comparison would be a mirror
   * needing a `check:invariants` guard, and shipping the boolean means there is
   * no shared rule to mirror at all. Do not reintroduce the comparison here.
   */
  waybillRelay: WaybillRelay | null;
}

/**
 * What `POST /shipments/:id/cancel` answers with (#3365).
 *
 * A result rather than the row, because cancelling after dispatch leaves
 * something outstanding that the row cannot express.
 */
export interface CancelShipmentResult {
  shipment: Shipment;
  /**
   * The shipment had already been marked dispatched when it was cancelled, so
   * the sales channel was told the parcel shipped. OpenLinker sends nothing to
   * withdraw that: the only cancellation event it has says the CUSTOMER'S
   * ORDER was cancelled, which is a different claim and usually untrue here.
   *
   * Reports what the shipment can attest to, not what the channel received -
   * the dispatch notification advances the row both when a channel applied the
   * event and when there was no channel to apply it.
   */
  cancelledAfterDispatch: boolean;
}

/**
 * FE mirror of the BE `WaybillRelayResponseDto` (#2073). Hand-maintained under
 * the FE-001 hand-written-contract strategy.
 *
 * `lastFailureReason` is a closed BE vocabulary and is typed as a union so an
 * unlabelled new member fails type-check at `WAYBILL_RELAY_REASON_LABEL` below
 * rather than rendering a raw code. It is nullable because the backend coerces
 * an unrecognised stored value to null rather than asserting it onward.
 */
export interface WaybillRelay {
  failureCount: number;
  stuck: boolean;
  firstFailedAt: string;
  lastFailedAt: string;
  lastFailureReason: WaybillRelayFailureReason | null;
  lastFailureConnectionId: string | null;
}

export const WAYBILL_RELAY_FAILURE_REASON_VALUES = [
  'rejected',
  'adapter-unresolved',
  'threw',
] as const;
export type WaybillRelayFailureReason = (typeof WAYBILL_RELAY_FAILURE_REASON_VALUES)[number];

/**
 * Operator-readable label per failure reason. `Record<Reason, string>` (not
 * `Partial<>`) so a new BE member fails type-check until labelled — the same
 * FE↔BE drift discipline as `SHIPPING_METHOD_LABEL`.
 */
export const WAYBILL_RELAY_REASON_LABEL: Record<WaybillRelayFailureReason, string> = labelGetters(
  WAYBILL_RELAY_FAILURE_REASON_VALUES,
  () => getMessages('shipments').shipmentsTypes.waybillRelayReasons
);

/**
 * Known carrier-of-record vocabulary (#769) — mirrors `KnownCarrierValues` in
 * `libs/core/src/shipping/domain/types/tracking-snapshot.types.ts`. Kept in
 * sync manually under the FE-001 hand-written-contract strategy. The
 * `carrier-tracking-url.ts` helper's unit test loops over this array, so
 * adding a known carrier here forces a URL-map update on the same PR.
 *
 * The wire shape accepts any string — plugin adapters can register new
 * carriers without a core PR — but the FE static URL map only deep-links
 * carriers in this list; unknown values render copy-text-only.
 */
export const KNOWN_CARRIER_VALUES = [
  'inpost',
  'dpd',
  'dhl',
  'orlen',
  'allegro-one-box',
  'allegro-one-punkt',
  'allegro-one-kurier',
  'poczta-polska',
  'ups',
  'packeta',
  'gls',
  'fedex',
  'ambro-express',
  'meest',
  'novapost',
] as const;
export type KnownCarrier = (typeof KNOWN_CARRIER_VALUES)[number];

/** `POST /shipments/generate-label` request body. Mirrors the BE
 * `GenerateLabelDto` shape verbatim. */
export interface GenerateLabelInput {
  sourceConnectionId: string;
  sourceDeliveryMethodId?: string | null;
  orderId: string;
  /** Carrier-neutral delivery intent (#979, ADR-020). The BE resolves the
   * concrete shipping method from this; the caller never names a carrier method. */
  deliveryIntent: DeliveryIntent;
  paczkomatId?: string;
  recipient: {
    name?: string;
    firstName?: string;
    lastName?: string;
    email: string;
    phone: string;
    address?: {
      street: string;
      buildingNumber: string;
      city: string;
      postCode: string;
      countryCode: string;
    };
  };
  parcel: {
    template?: string;
    dimensions?: { length: number; width: number; height: number };
    weightGrams?: number;
  };
  /** Optional cash-on-delivery to collect (operator-supplied, #966). COD-incapable
   * carriers ignore it server-side; DPD Polska translates it to its COD service. */
  cod?: {
    /** Amount as a decimal string (e.g. "129.90"). */
    amount: string;
    /** ISO 4217 currency code (e.g. PLN). */
    currency: string;
  };
  /** Optional declared value to insure the parcel for (operator-supplied, #1542).
   * Insurance-incapable carriers ignore it server-side; InPost ShipX translates
   * it to its `insurance` object. */
  insuredValue?: {
    /** Amount as a decimal string (e.g. "150.00"). */
    amount: string;
    /** ISO 4217 currency code (e.g. PLN). */
    currency: string;
  };
  /**
   * One more label for an order that already has one (#4467). A replacement
   * cancels `replacesShipmentId` at the carrier first; a refused cancel buys nothing.
   */
  additionalLabel?: {
    reason: ShipmentLabelReason;
    replacesShipmentId?: string;
    /** Omitted = the replaced label's carrier, or the routed one. */
    connectionId?: string;
    /** Replacement only: buy even if the carrier does not cancel the old label. */
    proceedIfNotCancelled?: boolean;
  };
}

/** `POST /shipments/generate-label` response — mirrors `DispatchResultResponseDto`. */
export interface DispatchResult {
  kind: 'dispatched' | 'omp_fulfilled';
  shipment?: Shipment;
}

/**
 * Max items per `POST /shipments/bulk/generate-labels` request (BE
 * `BULK_DISPATCH_MAX_ITEMS` / `@ArrayMaxSize`). The bulk-dispatch UI (#1109)
 * batches one request per source connection, so this cap is enforced
 * **per source group** at selection time.
 */
export const BULK_DISPATCH_MAX_ITEMS = 25;

/** One order's full dispatch payload inside a bulk request — the single-order
 * `GenerateLabelInput` minus the batch-level `sourceConnectionId`. */
export type BulkDispatchItem = Omit<GenerateLabelInput, 'sourceConnectionId'>;

/** `POST /shipments/bulk/generate-labels` request body — mirrors the BE
 * `BulkGenerateLabelsDto`. One source connection per request; `items` ≤ 25. */
export interface BulkGenerateLabelsInput {
  sourceConnectionId: string;
  items: BulkDispatchItem[];
}

/**
 * Per-order outcome in a bulk response — mirrors the BE
 * `PerOrderDispatchResultDto` discriminated union. `dispatched` carries the
 * created `shipment`; `failed` carries the operator-readable `error`;
 * `omp_fulfilled` means the destination store ships it (no OL label).
 */
export type PerOrderDispatchResult =
  | { kind: 'dispatched'; orderId: string; shipment: Shipment }
  | { kind: 'omp_fulfilled'; orderId: string }
  | { kind: 'failed'; orderId: string; error: string };

/** `POST /shipments/bulk/generate-labels` response — mirrors
 * `BulkDispatchResultResponseDto`. Returns 200 even on partial failure. */
export interface BulkDispatchResult {
  results: PerOrderDispatchResult[];
}

/** `POST /shipments/:id/notify-dispatched` response (#769). */
export interface NotifyDispatchedResult {
  shipmentId: string;
  /**
   * `skipped-awaiting-handover` (#4465): every channel on this order waits for
   * the parcel to be handed over, so buying the label told nobody yet.
   */
  outcome:
    | 'notified'
    | 'skipped-not-generated'
    | 'skipped-inbound'
    | 'skipped-awaiting-handover'
    | 'shipment-not-found';
  source: 'ok' | 'failed' | 'absent';
  /** The parcel is marked sent, but its channel is still to be told; the server repeats the notice. */
  noticeOwed?: boolean;
  destinations: ReadonlyArray<{
    connectionId: string;
    status: 'ok' | 'failed' | 'unsupported';
  }>;
}

export interface ShipmentFilters {
  orderId?: string;
  status?: ShipmentView;
  connectionId?: string;
  shippingMethod?: ShippingMethod;
  hasTracking?: boolean;
  /**
   * Branch discriminator at the row level (#882). `true` → only rows with a
   * provider-issued id (branches 2/3 — carrier-issued shipments);
   * `false` → only branch-1 projection rows (no provider id). Backed by
   * the BE `ShipmentFilters.hasProviderShipmentId` field shipped in #882.
   * Used by the `/shipments` processor filter to slice "Carrier" vs.
   * "OMP-fulfilled" rows.
   */
  hasProviderShipmentId?: boolean;
  /**
   * `true` → only shipments whose waybill relay has failed enough times in a
   * row to escalate (#2073). The threshold lives server-side; this filter says
   * "give me the escalated ones" without the browser knowing the number.
   *
   * `false` is never sent — there is no meaningful "not stuck" cohort, since a
   * shipment with no failures and one with two are equally not-escalated.
   */
  waybillRelayStuck?: boolean;
  /**
   * `true` → only parcels still waiting for the courier (#831): outbound, with a
   * waybill, generated or dispatched, not replaced and not yet handed over.
   */
  awaitingHandover?: boolean;
  /** Inclusive lower bound on createdAt (ISO 8601 / `YYYY-MM-DD`). */
  createdFrom?: string;
  /** Inclusive upper bound on createdAt (ISO 8601 / `YYYY-MM-DD`). */
  createdTo?: string;
}

export interface ShipmentPagination {
  limit?: number;
  offset?: number;
}

export interface PaginatedShipments {
  items: Shipment[];
  total: number;
  limit: number;
  offset: number;
}

/** One shared cause among failed shipments, across every page (#4043). */
export interface ShipmentFailedCauseGroupSummary {
  connectionId: string;
  providerCode: string | null;
  /** One member's carrier message; `REDACTED_ERROR_MESSAGE` for a viewer. */
  sampleReason: string;
  count: number;
}

/**
 * `GET /shipments/summary` (#4043): the list's counts for the same filters,
 * each axis counted with its own filter removed.
 */
export interface ShipmentSummary {
  total: number;
  byStatus: Record<ShipmentStatus, number>;
  /** Count per view of the list; the views add up to `total`. */
  byView: Record<ShipmentView, number>;
  byProcessor: { omp: number; carrier: number };
  byMethod: Record<ShippingMethod, number>;
  /** Connections with no shipments are left out, not reported as 0. */
  byConnection: Record<string, number>;
  waybillRelayStuck: number;
  toSend: number;
  failedCauseGroups: ShipmentFailedCauseGroupSummary[];
}

/**
 * One entry of a shipping connection's service catalog (#4497), from
 * `GET /connections/:connectionId/shipping-services`. A broker (e.g. Furgonetka)
 * resells several carrier services; a routing rule names one by `id`.
 */
export interface ShippingServiceOption {
  id: string;
  name: string;
  /** Kebab-case carrier (`'dpd'`, `'inpost'`), or null when the provider does not say. */
  carrier: string | null;
  methods: ShippingMethod[];
}

/** Wire envelope of `GET /connections/:connectionId/shipping-services`. */
export interface ShippingServicesResponse {
  services: ShippingServiceOption[];
}

/** What happened to one parcel in a courier handover (#831). */
export const HANDOVER_SHIPMENT_OUTCOME_VALUES = [
  'handed-over',
  'already-handed-over',
  'not-eligible',
  'do-not-send',
  'other-connection',
  'not-found',
] as const;
export type HandoverShipmentOutcome = (typeof HANDOVER_SHIPMENT_OUTCOME_VALUES)[number];

/** One carrier account's parcels handed to the courier together (#831). */
export interface CourierHandover {
  id: string;
  connectionId: string;
  shipmentIds: string[];
  /** False when the carrier issues no protocol for this handover. */
  hasProtocol: boolean;
  protocolContentType: string | null;
  /** Why there is no protocol although the carrier issues them: `later` = not yet, `failed` = refused. */
  protocolIssue: 'later' | 'failed' | null;
  /** The carrier's own words when `protocolIssue` is set. */
  protocolIssueMessage: string | null;
  createdAt: string;
  /**
   * `carrier` when the carrier reported the pickup itself (a locker drop-off,
   * a courier scan) and nobody clicked; absent reads as `operator`.
   */
  source?: 'operator' | 'carrier';
  /** Each parcel with its waybill and order; on `GET /courier-handovers` only. */
  parcels?: HandoverParcel[];
  /**
   * The stored protocol parts, in order: one for most carriers, one per label
   * day for DHL, whose protocol cannot cover two days at once.
   */
  protocols?: HandoverProtocolPart[];
}

export interface HandoverProtocolPart {
  part: number;
  /** What tells the parts apart (DHL: the label day `2026-12-08`); null for a single protocol. */
  label: string | null;
}

/** One parcel on a listed handover. */
export interface HandoverParcel {
  shipmentId: string;
  trackingNumber: string | null;
  orderId: string;
  /** The parcel's order (number, first product); absent when it could not be read. */
  orderSummary?: OrderSummary | null;
}

export interface CreateCourierHandoverInput {
  connectionId: string;
  shipmentIds: string[];
}

/** `POST /courier-handovers`. `handover` is null when no parcel was handed over. */
export interface CourierHandoverResult {
  handover: CourierHandover | null;
  shipments: Array<{ shipmentId: string; outcome: HandoverShipmentOutcome;
  /** Why the parcel must stay, with `do-not-send` only. */
  doNotSend?: DoNotSendReason; relayQueued: boolean }>;
}

/** What a connection's carrier lets OpenLinker do with a courier pickup (#831). */
export interface CourierPickupCapabilities {
  canBook: boolean;
  /** False = the carrier picks the time itself; the booking goes without a window. */
  proposesWindows: boolean;
  canCancel: boolean;
  /** Whether the handover will bring a protocol for these parcels; `null` = not known before it. */
  issuesProtocol: boolean | null;
  /** False when only a booking still waiting at the carrier can be called off (Furgonetka, InPost). */
  canCancelConfirmed: boolean;
  /** Shipping methods whose parcels the seller drops off at a locker: no courier, no protocol. */
  dropOffMethods: string[];
  /** Where the courier comes, from the connection's settings; null when they lack it. */
  pickupAddress: {
    name: string | null;
    street: string;
    postalCode: string;
    city: string;
    countryCode: string;
  } | null;
  /** Whether a phone for the courier reaches the carrier. */
  acceptsPhone?: boolean;
  /** Whether a note for the courier reaches the carrier. */
  acceptsNote?: boolean;
  /** True when a booking with no carrier answer can be sent again; otherwise check the carrier first. Absent: false. */
  canRetryBooking?: boolean;
}

/** One pickup slot: `YYYY-MM-DD` and `HH:mm` times. */
export interface PickupWindow {
  date: string;
  from: string;
  to: string;
}

/** The windows for a day; `dayOnly` = none, but the carrier books the day alone and sets the hour. */
export interface PickupWindowsAnswer {
  windows: PickupWindow[];
  dayOnly: boolean;
}

export const COURIER_PICKUP_STATUS_VALUES = [
  'draft',
  'requested',
  'confirmed',
  'refused',
  'cancelled',
  'failed',
  /** The operator recorded that the courier never came; the parcels are free again. */
  'missed',
] as const;
export type CourierPickupStatus = (typeof COURIER_PICKUP_STATUS_VALUES)[number];

/** A courier booked to collect one carrier account's parcels (#831). */
export interface CourierPickup {
  id: string;
  connectionId: string;
  carrier: string | null;
  status: CourierPickupStatus;
  shipmentIds: string[];
  window: PickupWindow | null;
  /** The number the courier company uses. */
  carrierPickupReference: string | null;
  providerCode: string | null;
  /** The carrier's message for a refusal or failure. */
  errorMessage: string | null;
  /** The parcels the carrier named when it refused; empty when it named none. */
  rejectedShipmentIds?: string[];
  /** The parcels this booking still holds; fewer than `shipmentIds` once some were released. */
  activeShipmentIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PickupBatchInput {
  connectionId: string;
  shipmentIds: string[];
  /** `YYYY-MM-DD`; omitted = the carrier's earliest day. */
  readyDate?: string;
}

export interface BookCourierPickupInput extends PickupBatchInput {
  /** Required when the carrier proposes windows. */
  window?: PickupWindow;
  /** For the courier; the panel offers them only when the carrier takes them. */
  contactPhone?: string;
  note?: string;
}

export type CourierPickupAction = 'refresh' | 'retry' | 'cancel' | 'missed';
