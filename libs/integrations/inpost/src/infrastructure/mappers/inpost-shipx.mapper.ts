/**
 * InPost ShipX Mapper
 *
 * Pure translation between the carrier-neutral `@openlinker/core/shipping`
 * types and the ShipX wire shapes. The single seam where ShipX field names,
 * the `service` discriminator, the parcel object-vs-array split, and the full
 * status code table live — keeping the adapter free of wire-format detail.
 *
 * All functions are pure (no I/O, no logging). The unknown-status policy is
 * expressed by `mapShipXStatus` returning `null`; the adapter logs the WARN
 * and falls back to a non-terminal status (it owns the logger).
 *
 * @module libs/integrations/inpost/src/infrastructure/mappers
 */
import type {
  GenerateLabelCommand,
  GenerateLabelResult,
  ShipmentCod,
  ShipmentInsuredValue,
  ShipmentStatus,
  ShipmentAddress,
  TrackingException,
  TrackingSnapshot,
  PickupPoint,
  PickupPointAddress,
  PickupPointStatus,
  PickupPointType,
  FindPickupPointsQuery,
  BookPickupInput,
  PickupBookingSnapshot,
} from '@openlinker/core/shipping';
import { PICKUP_POINT_STATUS, PICKUP_POINT_TYPE } from '@openlinker/core/shipping';
import type { InpostConnectionConfig, InpostSenderContact } from '../../domain/types/inpost-config.types';
import type {
  ShipXAddress,
  ShipXCod,
  ShipXInsurance,
  ShipXCreateShipmentRequest,
  ShipXCreateDispatchOrderRequest,
  ShipXDispatchOrder,
  ShipXDispatchOrderStatus,
  ShipXPeer,
  ShipXPoint,
  ShipXShipment,
} from '../../domain/types/inpost-shipx.types';
import { ShippingProviderRejectionException } from '@openlinker/core/shipping';

/**
 * ISO 4217 currencies InPost ShipX accepts for COD. InPost COD is a domestic-PL
 * service, so `PLN` is the only supported value; a non-PLN COD is rejected at
 * preflight rather than silently sent.
 */
const SHIPX_COD_CURRENCIES: readonly string[] = ['PLN'];

/**
 * ISO 4217 currencies InPost ShipX accepts for declared-value insurance. Like
 * COD, InPost insurance is a domestic-PL service, so `PLN` is the only supported
 * value; a non-PLN insured value is rejected at preflight rather than silently
 * sent.
 */
const SHIPX_INSURANCE_CURRENCIES: readonly string[] = ['PLN'];

/**
 * Full ShipX status → OpenLinker bucket table (verified against the ShipX
 * "Statuses" doc). Codes absent here are unknown → `mapShipXStatus` returns
 * `null` and the adapter maps them to a non-terminal `in-transit` + WARN.
 */
const SHIPX_STATUS_TO_OL: Readonly<Record<string, ShipmentStatus>> = {
  // Pre-dispatch (created → ready-for-handoff) → label exists / generated.
  created: 'generated',
  offers_prepared: 'generated',
  offer_selected: 'generated',
  confirmed: 'generated',
  // Handed off to InPost.
  dispatched_by_sender: 'dispatched',
  dispatched_by_sender_to_pok: 'dispatched',
  collected_from_sender: 'dispatched',
  taken_by_courier: 'dispatched',
  taken_by_courier_from_pok: 'dispatched',
  adopted_at_source_branch: 'dispatched',
  sent_from_source_branch: 'dispatched',
  adopted_at_sorting_center: 'dispatched',
  taken_by_courier_from_customer_service_point: 'dispatched',
  // In the network / out for delivery / awaiting pickup.
  out_for_delivery: 'in-transit',
  out_for_delivery_to_address: 'in-transit',
  ready_to_pickup: 'in-transit',
  ready_to_pickup_from_pok: 'in-transit',
  ready_to_pickup_from_branch: 'in-transit',
  pickup_reminder_sent: 'in-transit',
  pickup_reminder_sent_address: 'in-transit',
  avizo: 'in-transit',
  readdressed: 'in-transit',
  redirect_to_box: 'in-transit',
  oversized: 'in-transit',
  delay_in_delivery: 'in-transit',
  stack_in_customer_service_point: 'in-transit',
  unstack_from_customer_service_point: 'in-transit',
  courier_avizo_in_customer_service_point: 'in-transit',
  stack_in_box_machine: 'in-transit',
  unstack_from_box_machine: 'in-transit',
  claimed: 'in-transit',
  // Terminal — delivered.
  delivered: 'delivered',
  // Terminal — cancelled.
  canceled: 'cancelled',
  canceled_redirect_to_box: 'cancelled',
  // Terminal — non-delivery outcomes.
  returned_to_sender: 'failed',
  rejected_by_receiver: 'failed',
  undelivered: 'failed',
  undelivered_wrong_address: 'failed',
  undelivered_cod_cash_receiver: 'failed',
  pickup_time_expired: 'failed',
  stack_parcel_pickup_time_expired: 'failed',
  stack_parcel_in_box_machine_pickup_time_expired: 'failed',
};

/** ShipX statuses that say more than their bucket does (#4517). */
const SHIPX_STATUS_TO_EXCEPTION: Readonly<Record<string, TrackingException>> = {
  returned_to_sender: 'returned',
  delay_in_delivery: 'delivery-problem',
  rejected_by_receiver: 'delivery-problem',
  undelivered: 'delivery-problem',
  undelivered_wrong_address: 'delivery-problem',
  undelivered_cod_cash_receiver: 'delivery-problem',
  pickup_time_expired: 'delivery-problem',
  stack_parcel_pickup_time_expired: 'delivery-problem',
  stack_parcel_in_box_machine_pickup_time_expired: 'delivery-problem',
};

/** Maps a raw ShipX status to an OL bucket; `null` for unknown codes. */
export function mapShipXStatus(raw: string): ShipmentStatus | null {
  return SHIPX_STATUS_TO_OL[raw] ?? null;
}

/** Build the simplified-mode create-shipment request for the command's method. */
export function buildCreateShipmentRequest(
  cmd: GenerateLabelCommand,
  config: InpostConnectionConfig,
): ShipXCreateShipmentRequest {
  const sender = toSenderPeer(config.senderAddress);

  // Defense-in-depth: `parcel` and `recipient` are required on the typed
  // GenerateLabelCommand, but nothing guarantees their presence at runtime (an
  // API client can omit them). Guard here — the single entry point for both the
  // locker and courier builders — so a missing field is a neutral preflight
  // rejection (clean 4xx) rather than an unhandled TypeError deeper in the
  // builders / toReceiverPeer (#1518).
  if (!cmd.parcel) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.missing-parcel',
      'parcel is required to generate a label',
    );
  }
  if (!cmd.recipient) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.missing-recipient',
      'recipient is required to generate a label',
    );
  }

  if (cmd.direction === 'return') {
    return buildReturnLockerRequest(cmd, config);
  }
  if (cmd.shippingMethod === 'paczkomat') {
    return buildLockerRequest(cmd, sender);
  }
  if (cmd.shippingMethod === 'kurier') {
    return buildCourierRequest(cmd, sender);
  }
  throw new ShippingProviderRejectionException(
    'inpost',
    'preflight.unsupported-method',
    `Unsupported shipping method: ${String(cmd.shippingMethod)}`,
  );
}

/** Map a ShipX shipment (create response / shipment-by-id) to the port result. */
export function toGenerateLabelResult(shipment: ShipXShipment): GenerateLabelResult {
  return {
    providerShipmentId: String(shipment.id),
    trackingNumber: shipment.tracking_number,
    labelPdfRef: `shipx:label:${shipment.id}`,
    ...(shipment.service ? { serviceCode: shipment.service } : {}),
  };
}

/**
 * Build a tracking snapshot from the already-mapped status + the raw ShipX
 * code. v1 reads status from `GET /v1/shipments/:id`, which doesn't carry the
 * `tracking_details` timeline, so `dispatchedAt` / `deliveredAt` are left
 * unset (the tracking-number timeline endpoint is unavailable in sandbox).
 *
 * `carrier` is always `'inpost'` for this adapter (own-contract InPost
 * shipments; no brokerage layer to disambiguate, unlike Allegro Delivery —
 * see `KnownCarrierValues` in core).
 */
export function toTrackingSnapshot(
  status: ShipmentStatus,
  providerStatus: string,
  trackingNumber?: string,
): TrackingSnapshot {
  // Backfill the waybill once ShipX mints it at confirmation — the status-sync
  // service diffs this onto `Shipment.trackingNumber` (never overwrites).
  return {
    status,
    providerStatus,
    carrier: 'inpost',
    ...(trackingNumber ? { trackingNumber } : {}),
    ...(SHIPX_STATUS_TO_EXCEPTION[providerStatus] ? { exception: SHIPX_STATUS_TO_EXCEPTION[providerStatus] } : {}),
  };
}

/** Map a ShipX point to the neutral `PickupPoint`. */
export function toPickupPoint(point: ShipXPoint): PickupPoint {
  const type = normalizePointTypeTokens(point.type);
  const result: PickupPoint = {
    providerId: point.name,
    name: point.name,
    address: toPickupPointAddress(point),
    status: mapPickupPointStatus(point.status),
    lat: point.location?.latitude,
    lon: point.location?.longitude,
    pointType: classifyInpostPointType({ id: point.name, name: point.display_name, type }),
  };
  if (type !== undefined) {
    result.type = type;
  }
  return result;
}

/**
 * Classify an InPost pickup point as a Paczkomat (`apm`) or a PaczkoPunkt
 * (`pop`), #1433.
 *
 * Authoritative when the ShipX `type` list is present: a list carrying `pop`
 * or `parcel_locker_superpop` is a PaczkoPunkt, otherwise a Paczkomat (both
 * carry the shared `parcel_locker` token, so it never discriminates). When
 * `type` is absent, falls back to a heuristic on the point `id`
 * (`POP-` prefix, case-insensitive) or display `name` (contains
 * "PaczkoPunkt"). Pure — no I/O.
 *
 * The Allegro order-source adapter (`AllegroOrderSourceAdapter.
 * classifyPickupPointType`) carries a deliberately-duplicated copy of the
 * fallback branch only (no ShipX `type` list at ingestion). Keep the two in
 * sync — a change to this heuristic should prompt an equivalent edit there.
 */
export function classifyInpostPointType(input: {
  id?: string;
  name?: string;
  type?: readonly string[];
}): PickupPointType {
  if (input.type && input.type.length > 0) {
    const tokens = input.type.map((t) => t.toLowerCase());
    return tokens.includes('pop') || tokens.includes('parcel_locker_superpop')
      ? PICKUP_POINT_TYPE.PartnerPoint
      : PICKUP_POINT_TYPE.Automat;
  }
  const idIsPop = (input.id ?? '').toLowerCase().startsWith('pop-');
  const nameIsPop = (input.name ?? '').toLowerCase().includes('paczkopunkt');
  return idIsPop || nameIsPop ? PICKUP_POINT_TYPE.PartnerPoint : PICKUP_POINT_TYPE.Automat;
}

/** Normalize the ShipX `type` (string | string[]) to a token array. */
function normalizePointTypeTokens(raw?: readonly string[] | string): readonly string[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  return typeof raw === 'string' ? [raw] : raw;
}

/** Build the `GET /v1/points` query string from the neutral finder query. */
export function buildPointsQuery(
  query: FindPickupPointsQuery,
): Record<string, string | number | undefined> {
  return {
    city: query.city,
    post_code: query.postalCode,
    name: query.searchText,
    per_page: query.limit,
  };
}

/**
 * Build the query for the handover-protocol printout
 * (`GET /v1/organizations/:org/dispatch_orders/printouts`). ShipX renders one
 * manifest PDF over the given already-confirmed shipments — it accepts the
 * `shipment_ids[]` batch whether or not those shipments carry a dispatch order,
 * so no courier-pickup order has to be created first. `format` has a single
 * documented value (`Pdf`); ShipX rejects the call itself if any id is not
 * `confirmed`, so that stays carrier-enforced. The 100-shipment-per-request
 * cap is preflighted here (mirroring the empty-batch guard) so an oversized
 * batch fails with a clear domain error instead of a raw carrier rejection.
 */
export const MAX_PROTOCOL_SHIPMENTS = 100;

export function buildProtocolQuery(
  providerShipmentIds: readonly string[],
): { shipment_ids: readonly string[]; format: 'Pdf' } {
  if (providerShipmentIds.length === 0) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.empty-protocol-batch',
      'At least one shipment id is required to generate a handover protocol',
    );
  }
  if (providerShipmentIds.length > MAX_PROTOCOL_SHIPMENTS) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.protocol-batch-too-large',
      `A handover protocol accepts at most ${MAX_PROTOCOL_SHIPMENTS} shipments per request, got ${providerShipmentIds.length}`,
    );
  }
  return { shipment_ids: providerShipmentIds, format: 'Pdf' };
}

// --- internals ---------------------------------------------------------------

function buildLockerRequest(cmd: GenerateLabelCommand, sender: ShipXPeer): ShipXCreateShipmentRequest {
  if (!cmd.paczkomatId) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.missing-paczkomat-id',
      'paczkomatId is required for a paczkomat shipment',
    );
  }
  if (!cmd.parcel.template) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.missing-parcel-template',
      'parcel.template (locker size) is required for a paczkomat shipment',
    );
  }
  const request: ShipXCreateShipmentRequest = {
    sender,
    receiver: toReceiverPeer(cmd, false),
    parcels: { template: cmd.parcel.template },
    service: 'inpost_locker_standard',
    reference: cmd.shipmentId,
    // Paczkomat is a sender self-drop at a locker → `parcel_locker` is the ShipX
    // sending method documented for `inpost_locker_standard`. `dispatch_order`
    // (courier collects from the sender) routed locker shipments into the
    // courier pickup-order flow (#1427).
    custom_attributes: { sending_method: 'parcel_locker', target_point: cmd.paczkomatId },
  };
  // InPost lockers support cash-on-delivery ("paczkomat za pobraniem"), modelled
  // the same way as the courier path (#1541): a `cod` add-on on the standard
  // locker service, not a distinct COD-capable service (#1554).
  if (cmd.cod) {
    request.cod = toShipXCod(cmd.cod);
  }
  const insured = declaredValue(cmd);
  if (insured) {
    request.insurance = toShipXInsurance(insured);
  }
  return request;
}

/**
 * A return label (#4624 E5): the buyer drops the parcel at any locker and it
 * arrives at the merchant's receiving locker. The parties swap - the command's
 * recipient is the buyer, the connection's sender contact is the destination.
 */
function buildReturnLockerRequest(cmd: GenerateLabelCommand, config: InpostConnectionConfig): ShipXCreateShipmentRequest {
  if (!cmd.paczkomatId) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.missing-paczkomat-id',
      "the merchant's receiving locker is required for a return label",
    );
  }
  if (!cmd.parcel.template) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.missing-parcel-template',
      'parcel.template (locker size) is required for a return label',
    );
  }
  const merchant = config.senderAddress;
  return {
    sender: toReceiverPeer(cmd, true),
    receiver: { company_name: merchant.name, email: merchant.email, phone: merchant.phone },
    parcels: { template: cmd.parcel.template },
    service: 'inpost_locker_standard',
    reference: cmd.shipmentId,
    custom_attributes: { sending_method: 'parcel_locker', target_point: cmd.paczkomatId },
  };
}

function buildCourierRequest(cmd: GenerateLabelCommand, sender: ShipXPeer): ShipXCreateShipmentRequest {
  if (!cmd.recipient.address) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.missing-recipient-address',
      'recipient.address is required for a courier shipment',
    );
  }
  const { dimensions, weightGrams } = cmd.parcel;
  if (!dimensions || weightGrams === undefined) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.missing-dimensions-or-weight',
      'parcel.dimensions and parcel.weightGrams are required for a courier shipment',
    );
  }
  const request: ShipXCreateShipmentRequest = {
    sender,
    receiver: toReceiverPeer(cmd, true),
    parcels: [
      {
        dimensions: {
          length: String(dimensions.length),
          width: String(dimensions.width),
          height: String(dimensions.height),
          unit: 'mm',
        },
        weight: { amount: (weightGrams / 1000).toFixed(2), unit: 'kg' },
        is_non_standard: false,
      },
    ],
    service: 'inpost_courier_standard',
    reference: cmd.shipmentId,
    custom_attributes: { sending_method: 'dispatch_order' },
  };
  if (cmd.cod) {
    request.cod = toShipXCod(cmd.cod);
  }
  const insured = declaredValue(cmd);
  if (insured) {
    request.insurance = toShipXInsurance(insured);
  }
  return request;
}

/**
 * Translate the carrier-neutral COD descriptor to the ShipX `cod` object. OL
 * carries `amount` as a decimal string (to cross the boundary without float
 * rounding); ShipX expects a JSON number, so it is parsed here after validation.
 * A malformed amount or an unsupported currency is a preflight rejection.
 */
function toShipXCod(cod: ShipmentCod): ShipXCod {
  // Deliberate decimal-string -> JSON-number boundary: ShipX requires a numeric
  // `amount`, so `Number()` re-introduces a float here. Safe for 2-decimal PLN
  // COD values, which round-trip cleanly through IEEE-754.
  const amount = Number(cod.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.cod-amount-invalid',
      `COD amount must be a positive number; got '${cod.amount}'`,
    );
  }
  if (!SHIPX_COD_CURRENCIES.includes(cod.currency)) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.cod-currency-unsupported',
      `InPost COD currency must be one of ${SHIPX_COD_CURRENCIES.join(', ')}; got '${cod.currency}'`,
    );
  }
  return { amount, currency: cod.currency };
}

/**
 * Translate the carrier-neutral insured-value descriptor to the ShipX
 * `insurance` object. Mirrors `toShipXCod`: OL carries `amount` as a decimal
 * string (to cross the boundary without float rounding); ShipX expects a JSON
 * number, so it is parsed here after validation. A malformed amount or an
 * unsupported currency is a preflight rejection.
 */
/**
 * What the parcel is insured for: the value the operator entered, otherwise the
 * order value. The order value is a default, so a currency ShipX cannot insure
 * drops it instead of refusing a label nobody asked to insure.
 */
function declaredValue(cmd: GenerateLabelCommand): ShipmentInsuredValue | undefined {
  if (cmd.insuredValue) return cmd.insuredValue;
  const order = cmd.orderValue;
  if (!order || !(Number(order.amount) > 0)) return undefined;
  return SHIPX_INSURANCE_CURRENCIES.includes(order.currency) ? order : undefined;
}

function toShipXInsurance(insured: ShipmentInsuredValue): ShipXInsurance {
  // Deliberate decimal-string -> JSON-number boundary (see toShipXCod). Safe for
  // 2-decimal PLN values, which round-trip cleanly through IEEE-754.
  const amount = Number(insured.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.insurance-amount-invalid',
      `Insured amount must be a positive number; got '${insured.amount}'`,
    );
  }
  if (!SHIPX_INSURANCE_CURRENCIES.includes(insured.currency)) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.insurance-currency-unsupported',
      `InPost insurance currency must be one of ${SHIPX_INSURANCE_CURRENCIES.join(', ')}; got '${insured.currency}'`,
    );
  }
  return { amount, currency: insured.currency };
}

function toSenderPeer(sender: InpostSenderContact): ShipXPeer {
  return {
    company_name: sender.name,
    email: sender.email,
    phone: sender.phone,
    address: toShipXAddress(sender.address),
  };
}

function toReceiverPeer(cmd: GenerateLabelCommand, includeAddress: boolean): ShipXPeer {
  const recipient = cmd.recipient;
  const peer: ShipXPeer = {
    company_name: recipient.name,
    first_name: recipient.firstName,
    last_name: recipient.lastName,
    email: recipient.email,
    phone: recipient.phone,
  };
  if (includeAddress && recipient.address) {
    peer.address = toShipXAddress(recipient.address);
  }
  return peer;
}

function toShipXAddress(address: ShipmentAddress): ShipXAddress {
  return {
    street: address.street,
    building_number: address.buildingNumber,
    city: address.city,
    post_code: address.postCode,
    country_code: address.countryCode,
  };
}

function toPickupPointAddress(point: ShipXPoint): PickupPointAddress {
  return {
    line1: point.address?.line1 ?? point.address_details?.street ?? '',
    line2: point.address?.line2,
    city: point.address_details?.city ?? '',
    postalCode: point.address_details?.post_code ?? '',
    country: 'PL',
  };
}

function mapPickupPointStatus(raw?: string): PickupPointStatus {
  if (!raw) {
    return PICKUP_POINT_STATUS.Active;
  }
  const normalized = raw.toLowerCase();
  return normalized.includes('operating') && !normalized.includes('non')
    ? PICKUP_POINT_STATUS.Active
    : PICKUP_POINT_STATUS.TemporarilyUnavailable;
}

/**
 * `POST /v1/organizations/{org}/dispatch_orders` body (#831). The courier comes
 * to the connection's sender address. `input.window` is never sent: ShipX has
 * no date or time field, InPost assigns the visit. The OL pickup id goes in
 * `comment`, the only free field, so a duplicate can be recognised in the panel.
 */
/** ShipX documents no length for `comment`; a short limit keeps the reference legible. */
const DISPATCH_COMMENT_MAX = 200;

export function buildDispatchOrderRequest(
  input: BookPickupInput,
  config: InpostConnectionConfig,
): ShipXCreateDispatchOrderRequest {
  if (input.providerShipmentIds.length === 0) {
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.empty-pickup-batch',
      'An InPost courier pickup needs at least one shipment',
    );
  }
  const sender = config.senderAddress;
  const name = sender.name?.trim();
  if (!name) {
    // ShipX requires `name` for the dispatch point; the connection config makes it optional.
    throw new ShippingProviderRejectionException(
      'inpost',
      'preflight.missing-sender-name',
      'InPost needs a sender name to order a courier. Set it in the InPost connection settings.',
    );
  }
  return {
    shipments: [...input.providerShipmentIds],
    // The courier reads the comment; ours stays after the operator's note, which ShipX caps.
    comment: [input.contact?.note?.trim(), `OpenLinker ${input.reference}`]
      .filter(Boolean)
      .join(' | ')
      .slice(0, DISPATCH_COMMENT_MAX),
    name,
    phone: input.contact?.phone?.trim() || sender.phone,
    email: sender.email,
    address: toShipXAddress(sender.address),
  };
}

const DISPATCH_ORDER_STATUS_MAP: Record<ShipXDispatchOrderStatus, PickupBookingSnapshot['status']> = {
  new: 'requested',
  sent: 'requested',
  accepted: 'confirmed',
  done: 'confirmed',
  rejected: 'refused',
  canceled: 'cancelled',
};

/** Returns null for a status this build does not know; the caller logs and treats it as still pending. */
export function mapDispatchOrderStatus(raw: string): PickupBookingSnapshot['status'] | null {
  return Object.prototype.hasOwnProperty.call(DISPATCH_ORDER_STATUS_MAP, raw)
    ? DISPATCH_ORDER_STATUS_MAP[raw as ShipXDispatchOrderStatus]
    : null;
}

export function toPickupBookingSnapshot(
  order: ShipXDispatchOrder,
  status: PickupBookingSnapshot['status'],
): PickupBookingSnapshot {
  return {
    status,
    ref: { commandId: null, pickupId: String(order.id) },
    // `external_id` is the order number InPost shows; it arrives after ShipX processed the order.
    carrierPickupReference:
      order.external_id === undefined || order.external_id === null ? null : String(order.external_id),
    window: null,
    refusalReason: status === 'refused' ? dispatchOrderRefusalReason(order) : null,
  };
}

function dispatchOrderRefusalReason(order: ShipXDispatchOrder): string {
  const errors = order.errors;
  if (typeof errors?.details === 'string' && errors.details.trim()) return errors.details;
  return errors?.message ?? errors?.error ?? 'InPost rejected the courier pickup';
}
