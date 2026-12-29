/**
 * Dispatch Carrier Hint
 *
 * Neutral carrier reference carried on the `OrderStatusWriteback` `dispatched`
 * event when attaching a waybill to the order source. The orchestration sources
 * it from the shipping processor connection's `platformType` (a stable carrier
 * identity for an own-contract single-carrier integration, e.g. `'inpost'`)
 * plus, when known, the shipment's real carrier-of-record (a broker's
 * subcarrier, #4496); the source adapter maps it to its own carrier
 * vocabulary (#837 Q5).
 *
 * Kept platform-agnostic by design — the core never knows a given marketplace's
 * carrier id set; that mapping lives behind the source adapter.
 *
 * @module libs/core/src/orders/domain/types
 */
export interface DispatchCarrierHint {
  /**
   * The shipping processor connection's `platformType` (e.g. `'inpost'`).
   *
   * `platformType` ≈ carrier holds for own-contract single-carrier
   * integrations. For a multi-carrier broker it names the broker, not the
   * carrier, so source adapters prefer {@link DispatchCarrierHint.carrier}
   * and fall back to this.
   */
  platformType: string;
  /**
   * The real carrier-of-record, in the canonical kebab vocabulary
   * (`KnownCarrier`, e.g. `'ups'`), taken from the shipment's `carrier` (#4496).
   * Absent when the shipment has no carrier yet; the source adapter then maps
   * `platformType` exactly as before.
   */
  carrier?: string;
}
