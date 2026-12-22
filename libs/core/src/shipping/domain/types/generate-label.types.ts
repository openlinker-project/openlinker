/**
 * Generate Label Types
 *
 * Port-input/output types for `ShippingProviderManagerPort.generateLabel`.
 * Lives in a dedicated `*.types.ts` file per engineering-standards §"Type
 * Definitions in Separate Files" (mirrors listings'
 * `offer-create.types.ts` precedent — port files contain only the port
 * interface; their types live here).
 *
 * #764 (InPost) added the `recipient` + `parcel` fields below. They're
 * carrier-neutral — every shipping provider needs a recipient and a parcel
 * descriptor — so they live on the canonical command rather than behind a
 * `platformParams` escape hatch. Provider-specific translation (ShipX
 * `service` / `custom_attributes.target_point`, courier-vs-locker parcel
 * shape, etc.) stays inside each adapter. A future provider needing a
 * genuinely adapter-specific input should add a typed optional field here
 * (or a `GenerateLabelOverrides` interface) — never an untyped bag.
 *
 * @module libs/core/src/shipping/domain/types
 */

import type { ShippingMethod } from './shipping-method.types';
import type { ShipmentRecipient } from './shipment-recipient.types';
import type { ShipmentParcel } from './shipment-parcel.types';
import type { ShipmentCod } from './shipment-cod.types';
import type { ShipmentInsuredValue } from './shipment-insured-value.types';
import type { ShipmentDirection } from './shipment-direction.types';

export interface GenerateLabelCommand {
  /** Internal Shipment id (`ol_shipment_*`). */
  shipmentId: string;
  /**
   * `return` (#4624 E5): the buyer sends the parcel back. `recipient` is then
   * the BUYER (the sender) and `paczkomatId` the merchant's receiving point;
   * the adapter swaps the parties. Absent = outbound, as before.
   */
  direction?: ShipmentDirection;
  /** Internal order id (`ol_order_*`). */
  orderId: string;
  /** Shipping-provider connection that should issue the label. */
  connectionId: string;
  /** Which shipping shape the adapter should produce. Adapters MUST throw
   * if this value isn't in their `getSupportedMethods()`. */
  shippingMethod: ShippingMethod;
  /** Resolved provider-side delivery-method id the adapter sends to its API
   * (e.g. Allegro `/shipment-management` `deliveryMethodId`). Resolved
   * upstream at dispatch from the source method behind a seam (#833 ADR-012);
   * own-contract adapters (InPost) ignore it. Source-brokered adapters that
   * require it MUST throw a readable error when it is absent. */
  deliveryMethodId?: string;
  /** Pickup-point id the parcel ships to. Required for the point-delivery
   * methods — `'paczkomat'` (locker id, e.g. InPost `'POZ08A'`) and `'pickup'`
   * (parcel-shop / PUDO id, e.g. DPD `'PL11033'`, #963). The field name is
   * historical (InPost locker); it carries any provider's pickup-point id.
   * Absent for `'kurier'`. */
  paczkomatId?: string;
  /** Recipient (buyer) — name, contact, optional postal address. The caller
   * resolves it from the order. Adapters require `recipient.address` for
   * courier methods. */
  recipient: ShipmentRecipient;
  /** Parcel descriptor — a carrier size `template` (locker) or
   * `dimensions` + `weightGrams` (courier). The adapter validates the right
   * combination per method. */
  parcel: ShipmentParcel;
  /** Cash-on-delivery to collect on delivery. Carrier-neutral and
   * **caller-supplied** (operator input / #966), not order-sourced — adapters
   * that don't support COD ignore it; COD-capable adapters (DPD Polska #962)
   * translate it to their provider's wire format. */
  cod?: ShipmentCod;
  /** Declared value to insure the parcel for. Carrier-neutral and
   * **caller-supplied** (operator input), not order-sourced — adapters that
   * don't support insurance ignore it; insurance-capable adapters (InPost ShipX
   * #1542) translate it to their provider's wire format. */
  insuredValue?: ShipmentInsuredValue;
  /**
   * The order's value, from the order itself. A parcel is insured for its order
   * value by default: an insurance-capable adapter declares this when
   * `insuredValue` is absent, and quietly skips it in a currency it cannot
   * insure (a default must never block a label the operator did not configure).
   */
  orderValue?: ShipmentInsuredValue;
  /** Broker service the label should be bought for (#4497) - an id from the
   * processor's `ShippingServiceCatalogReader` catalog, taken from the matched
   * routing rule. Absent when the rule names none; own-contract carriers ignore
   * it, and a broker that needs one fails its preflight readably. */
  providerServiceId?: string;
}

export interface GenerateLabelResult {
  /** Provider-issued shipment id. Used to look up tracking + cancel. */
  providerShipmentId: string;
  /** Carrier tracking number when the provider returns one synchronously.
   * Some providers issue tracking asynchronously (separate webhook); in
   * that case this stays null at label-generation time and is set later
   * via `ShipmentRepositoryPort.update`. */
  trackingNumber: string | null;
  /** Adapter-supplied opaque reference to the generated label PDF. Shape
   * is adapter-defined (absolute URL, blob id, signed link, …); consumers
   * should not interpret it beyond passing it back to the adapter or
   * rendering as a link. */
  labelPdfRef: string;
  /**
   * The carrier service the label was bought for, as the carrier names it (an
   * opaque string; core never interprets it). Omitted by a carrier that reports
   * none, which leaves the shipment's `serviceCode` null (#4337).
   */
  serviceCode?: string;
  /**
   * The carrier-of-record the label was bought with, in the canonical kebab
   * vocabulary (`KnownCarrier` in `tracking-snapshot.types.ts`, open `string` at this boundary like
   * `TrackingSnapshot.carrier`). A broker (one connection, many carriers) knows
   * it at label time, so persisting it here lets the tracking link and the
   * marketplace waybill name the real carrier without waiting for a status poll
   * (#4496). Omitted by an adapter that does not know it; own-contract carriers
   * may set it to their own name or leave it unset.
   */
  carrier?: string;
}
