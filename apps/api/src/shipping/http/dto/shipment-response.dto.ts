/**
 * Shipment Response DTO
 *
 * HTTP projection of the `Shipment` domain entity for the `/shipments` read +
 * command API (#846). Exposes only shipment fields — no secrets/credentials;
 * `connectionId` is a UUID reference, not a credential. Timestamps are
 * serialized as ISO-8601 strings.
 *
 * `errorMessage` redaction (#1826): the raw carrier rejection text may embed
 * address fragments (a rejected sender/recipient postcode), which the
 * `viewer` role is not trusted to see (see `PermissionValues['shipments:write']`
 * in `@openlinker/core/users`). The FE's own redaction of this field is
 * enforced HERE too — not just client-side — because a `viewer` session can
 * otherwise read the raw value directly off this endpoint's JSON regardless
 * of what the UI hides. `fromDomain`'s `canWrite` parameter (resolved by the
 * controller from the requester's role) is the single choke point every read
 * path goes through.
 *
 * @module apps/api/src/shipping/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import {
  ShipmentDirectionValues,
  ShipmentLabelReasonValues,
  ShipmentStatusValues,
  ShippingMethodValues,
  DeliveryIntentValues,
  ShipmentStatus,
  ShippingMethod,
  carrierRefusalText,
  toParcelFacts,
 ShipmentDirection } from '@openlinker/core/shipping';
import type { Shipment, DeliveryIntent, ShipmentLabelReason } from '@openlinker/core/shipping';
import {
  DoNotSendReasonValues,
  readParcelDisplayStatus,
  resolveDoNotSend,
} from '@openlinker/core/orders';
import type {
  DoNotSendReason,
  OrderParcelContext,
  OrderSummary,
  ShipTo,
} from '@openlinker/core/orders';
import { DisplayStatusDto } from '../../../orders/http/dto/display-status.dto';
import { OrderSummaryProjectionDto } from '../../../orders/http/dto/order-summary-projection.dto';
import { WaybillRelayResponseDto } from './waybill-relay-response.dto';

/** Mirrors the FE's redaction placeholder (`shipments-page.tsx`,
 *  `shipment-row-detail.tsx`) so the copy is identical regardless of which
 *  layer ends up doing the redacting for a given caller. */
export const REDACTED_ERROR_MESSAGE = 'Details hidden for this role.';

export class ShipmentParcelResponseDto {
  @ApiProperty({ nullable: true, type: String, description: 'Carrier size code (locker shipments).' })
  template!: string | null;

  @ApiProperty({ nullable: true, type: Number, description: 'Millimetres.' })
  lengthMm!: number | null;

  @ApiProperty({ nullable: true, type: Number, description: 'Millimetres.' })
  widthMm!: number | null;

  @ApiProperty({ nullable: true, type: Number, description: 'Millimetres.' })
  heightMm!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  weightGrams!: number | null;
}

export class ShipmentCashOnDeliveryResponseDto {
  @ApiProperty({ type: Number, description: 'Amount to collect, in the currency below.' })
  amount!: number;

  @ApiProperty({ description: 'ISO 4217 currency code.' })
  currency!: string;
}

export class ShipmentShipToResponseDto {
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Recipient name from the order shipping address (person, else company). Null when absent or stored redacted.',
  })
  name!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'City from the order shipping address. Null when absent or stored redacted.',
  })
  city!: string | null;
}

export class ShipmentResponseDto {
  @ApiProperty({ description: 'Internal shipment id (ol_shipment_*)' })
  id!: string;

  @ApiProperty({ description: 'Internal order id (ol_order_*)' })
  orderId!: string;

  @ApiProperty({
    nullable: true,
    description:
      "Internal customer id (ol_customer_*) of the shipment's order, resolved at the API layer; null when the order has no customer or is unknown. The client resolves the display name from it.",
  })
  customerId!: string | null;

  @ApiProperty({ description: 'Shipping-provider connection id (UUID)' })
  connectionId!: string;

  @ApiProperty({
    enum: ShipmentDirectionValues,
    description: "Which way the goods travel. 'outbound' is a seller-to-buyer shipment.",
  })
  direction!: ShipmentDirection;

  @ApiProperty({ enum: ShippingMethodValues })
  shippingMethod!: ShippingMethod;

  @ApiProperty({ enum: ShipmentStatusValues })
  status!: ShipmentStatus;

  @ApiProperty({ nullable: true, description: 'Provider-issued shipment id' })
  providerShipmentId!: string | null;

  @ApiProperty({ nullable: true, description: 'Paczkomat / pickup-point id' })
  paczkomatId!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'Source marketplace delivery-method id this shipment was routed from',
  })
  sourceDeliveryMethodId!: string | null;

  @ApiProperty({
    enum: DeliveryIntentValues,
    nullable: true,
    description:
      'Carrier-neutral delivery intent the dispatch was requested with (#979, ADR-020). Null for branch-1/omp projection rows (no label, no intent).',
  })
  deliveryIntent!: DeliveryIntent | null;

  @ApiProperty({ nullable: true })
  trackingNumber!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      'Actual carrier-of-record — distinct from the dispatcher (`connectionId.platformType`). Lowercase-kebab canonical form: `inpost`, `dpd`, `dhl`, `orlen`, `allegro-one-box`, etc. (see `KnownCarrierValues` in core). For Allegro Delivery brokered shipments this is the underlying courier resolved from `transportingInfo[].carrierId`; for InPost own-contract always `inpost`. Plugin-registered values pass through as-is (open string set). Drives the FE public-tracker URL composition.',
  })
  carrier!: string | null;

  @ApiProperty({ nullable: true, description: 'Opaque adapter reference to the label PDF' })
  labelPdfRef!: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  dispatchedAt!: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  deliveredAt!: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  cancelledAt!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'When a void the carrier did not confirm was recorded. The label must not be trusted while this is set.',
  })
  voidInDoubtAt!: string | null;

  @ApiProperty({
    nullable: true,
    type: () => ShipmentParcelResponseDto,
    description:
      'The parcel the label was bought with. Null for a shipment created before it was stored; nothing is backfilled.',
  })
  parcel!: ShipmentParcelResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "The carrier service the label was bought for, as the carrier names it. Null when the carrier reported none, or for a shipment created before it was stored.",
  })
  serviceCode!: string | null;

  @ApiProperty({
    nullable: true,
    type: () => ShipmentCashOnDeliveryResponseDto,
    description: 'The cash on delivery the label was bought with. Null when none.',
  })
  cashOnDelivery!: ShipmentCashOnDeliveryResponseDto | null;

  @ApiProperty({
    nullable: true,
    enum: ShipmentLabelReasonValues,
    description:
      'Why this label was added after the order\'s first one (#4467). Null for an ordinary label.',
  })
  labelReason!: ShipmentLabelReason | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The shipment this replacement took over from (#4467). Null otherwise.',
  })
  replacesShipmentId!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description:
      'When a replacement took over from this label although the carrier did not cancel it (#4467). ' +
      'The label still exists at the carrier but no longer counts for the order.',
  })
  supersededAt!: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  failedAt!: string | null;

  @ApiProperty({ nullable: true, description: 'Last provider/dispatch failure message' })
  errorMessage!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      'Structured rejection-code discriminator (#1918) from the same provider rejection that produced `errorMessage` — e.g. `preflight.missing-parcel-template`, `api.http-503`, or a carrier-surfaced code. Unlike `errorMessage`, this is NOT redacted for the `viewer` role: it is a short discriminator, not carrier prose that could embed address fragments.',
  })
  providerCode!: string | null;

  @ApiProperty({
    nullable: true,
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
    description:
      "The carrier's per-field rejection reasons (#4462) that came with `errorMessage`, e.g. `{ \"custom_attributes.target_point\": [\"does_not_exist\"] }`. Redacted (null) for callers without `shipments:write`, like `errorMessage`.",
  })
  providerFieldErrors!: Record<string, string[]> | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'What the carrier refused, in one line: `field: reason` when it named a field, else `errorMessage`. Null for callers without `shipments:write`.',
  })
  refusalText!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({
    nullable: true,
    type: OrderSummaryProjectionDto,
    description:
      "Order-identity projection (#1995) for the unified Order cell — null when no order record resolves for `orderId`, or its snapshot has no parseable items. Only populated on the list endpoint (`GET /shipments`); single-shipment reads pass null (not fetched there).",
  })
  orderSummary!: OrderSummaryProjectionDto | null;

  @ApiProperty({
    nullable: true,
    type: () => ShipmentShipToResponseDto,
    description:
      "Recipient and city from the order's shipping address. Null for a caller without `shipments:write` (viewer, packer get no address data), when no order record resolves, and on single-shipment reads (only `GET /shipments` populates it). With `OL_STORE_PII=false` the fields are null; nothing is invented.",
  })
  shipTo!: ShipmentShipToResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: DisplayStatusDto,
    description:
      'The status an operator reads (#4662), from the parcel and its order together. Null only on ' +
      'a write response, which is refetched.',
  })
  displayStatus!: DisplayStatusDto | null;

  @ApiProperty({
    nullable: true,
    enum: DoNotSendReasonValues,
    description:
      'Why this parcel must not be handed over although it has not left yet. Null when nothing ' +
      'stops it, and for a parcel already on its way.',
  })
  doNotSend!: DoNotSendReason | null;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'Until when the sales channel promised the delivery. Null when it did not say.',
  })
  deliverBy!: string | null;

  @ApiProperty({
    nullable: true,
    type: WaybillRelayResponseDto,
    description:
      "Consecutive waybill-relay failures (#2073) — null when this shipment's relay has never failed, or when a successful relay cleared the history. Carries a server-derived `stuck` flag; filter the escalated bucket with `?waybillRelayStuck=true`.",
  })
  waybillRelay!: WaybillRelayResponseDto | null;

  /**
   * @param canWrite Whether the requester holds `shipments:write` (resolved
   *   by the controller from `@CurrentUser()`'s role via `ROLE_PERMISSIONS`).
   *   Deliberately REQUIRED and un-defaulted: a default would make "forgot to
   *   thread the requester through a new read endpoint" a silent disclosure
   *   instead of a compile error.
   * @param orderSummary Batched order-identity projection (#1995), or `null`
   *   when not resolved for this call site. Also required (not defaulted) so
   *   a future read path can't silently omit it.
   * @param shipTo The order's shipping recipient and city, or `null` when not
   *   resolved. Redacted to `null` here, at the same choke point as
   *   `errorMessage`, for a caller without `shipments:write`.
   */
  /**
   * `waybillRelayAlertThreshold` is REQUIRED (#2073), like `canWrite` beside
   * it and for the same reason: an optional parameter with a default would let
   * a call site silently render a different escalation rule from the one the
   * list filter selected rows with. Every caller resolves it through
   * `resolveWaybillRelayThresholdFromEnv()`, the single reader of the variable.
   */
  static fromDomain(
    shipment: Shipment,
    customerId: string | null,
    canWrite: boolean,
    orderSummary: OrderSummary | null,
    waybillRelayAlertThreshold: number,
    shipTo: ShipTo | null,
    /** What the order says about the parcel; `null` on a write response. */
    parcelContext: OrderParcelContext | null,
  ): ShipmentResponseDto {
    const dto = new ShipmentResponseDto();
    dto.id = shipment.id;
    dto.orderId = shipment.orderId;
    dto.customerId = customerId;
    dto.connectionId = shipment.connectionId;
    dto.direction = shipment.direction;
    dto.shippingMethod = shipment.shippingMethod;
    dto.status = shipment.status;
    dto.providerShipmentId = shipment.providerShipmentId;
    dto.paczkomatId = shipment.paczkomatId;
    dto.sourceDeliveryMethodId = shipment.sourceDeliveryMethodId;
    dto.deliveryIntent = shipment.deliveryIntent;
    dto.trackingNumber = shipment.trackingNumber;
    dto.carrier = shipment.carrier;
    dto.labelPdfRef = shipment.labelPdfRef;
    dto.dispatchedAt = shipment.dispatchedAt?.toISOString() ?? null;
    dto.deliveredAt = shipment.deliveredAt?.toISOString() ?? null;
    dto.cancelledAt = shipment.cancelledAt?.toISOString() ?? null;
    dto.voidInDoubtAt = shipment.voidInDoubtAt?.toISOString() ?? null;
    dto.parcel = shipment.parcel === null ? null : { ...shipment.parcel };
    dto.serviceCode = shipment.serviceCode;
    dto.cashOnDelivery =
      shipment.cod === null
        ? null
        : { amount: Number(shipment.cod.amount), currency: shipment.cod.currency };
    dto.labelReason = shipment.labelReason;
    dto.replacesShipmentId = shipment.replacesShipmentId;
    dto.supersededAt = shipment.supersededAt?.toISOString() ?? null;
    dto.failedAt = shipment.failedAt?.toISOString() ?? null;
    dto.errorMessage =
      canWrite || shipment.errorMessage === null ? shipment.errorMessage : REDACTED_ERROR_MESSAGE;
    dto.providerCode = shipment.providerCode;
    // Carrier wording, so hidden from a reader exactly as `errorMessage` is.
    dto.providerFieldErrors = canWrite ? shipment.providerFieldErrors : null;
    dto.refusalText = canWrite ? carrierRefusalText(shipment) : null;
    dto.createdAt = shipment.createdAt.toISOString();
    dto.updatedAt = shipment.updatedAt.toISOString();
    dto.orderSummary = orderSummary ? OrderSummaryProjectionDto.fromSummary(orderSummary) : null;
    dto.shipTo = canWrite && shipTo ? { ...shipTo } : null;
    const facts = toParcelFacts(shipment);
    dto.displayStatus =
      parcelContext && readParcelDisplayStatus(facts, parcelContext, new Date());
    dto.doNotSend = parcelContext && resolveDoNotSend(facts, parcelContext.stop);
    dto.deliverBy = parcelContext?.deliverBy?.toISOString() ?? null;
    dto.waybillRelay = WaybillRelayResponseDto.fromDomain(
      shipment.waybillRelayFailure,
      waybillRelayAlertThreshold,
    );
    return dto;
  }
}
