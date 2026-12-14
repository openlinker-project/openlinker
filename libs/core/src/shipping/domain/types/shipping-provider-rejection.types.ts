/**
 * Shipping Provider Rejection Types
 *
 * Closed-core well-known vocabulary for the open-runtime
 * `ShippingProviderRejectionException.providerCode` discriminator (#885).
 *
 * **Closed core, open runtime** — `providerCode` is `string | null` at the
 * wire level (plugins free-string their own carrier-surfaced codes), but
 * this closed list gives FE / structured-log consumers compile-time
 * coverage on the cross-provider conventional codes. Same pattern as
 * `KnownCarrierValues` from #769.
 *
 * **What's enumerated here:**
 * - Cross-provider pre-flight gates (every shipping adapter has these
 *   shapes today: missing-paczkomat-id, missing-delivery-method-id, etc.).
 * - Conceptually-cross-provider codes the FE may want to render distinct
 *   copy for (`'target_point'` → "pick another locker").
 * - Adapter pseudo-codes for malformed-provider-responses.
 *
 * **What's NOT enumerated:**
 * - Carrier-surfaced codes (the provider's own — `'DELIVERY_METHOD_NOT_AVAILABLE'`,
 *   `'PARCEL_TOO_LARGE'`, …) — adapters carry these verbatim; the set is
 *   open and out of scope for closed-core enumeration.
 * - Dynamic `api.http-{status}` codes (one per HTTP status; computed at
 *   throw time, not enumerated statically).
 *
 * @module libs/core/src/shipping/domain/types
 */
export const KnownProviderRejectionCodeValues = [
  // Cross-provider pre-flight gates (every shipping adapter currently emits
  // these shapes; new plugins should reuse the same code names so consumer
  // logic can narrow without per-plugin branching).
  'preflight.unsupported-method',
  'preflight.missing-recipient-address',
  'preflight.missing-dimensions-or-weight',
  'preflight.missing-parcel-template',
  'preflight.missing-parcel-dimensions',
  'preflight.missing-paczkomat-id',
  'preflight.missing-delivery-method-id',
  // Conceptually-cross-provider rejection (locker unavailable). InPost
  // today; future DPD-direct / ORLEN-direct lockers will emit the same.
  'target_point',
  // Adapter pseudo-codes for malformed provider responses (the provider
  // didn't surface its own code, but the adapter knows what's wrong).
  'command.success-without-shipment-id',
  // Courier pickup (#831). A carrier that proposes windows refuses a booking
  // without one; `pickup.refused` is a carrier "no" that carried no code.
  'preflight.pickup-window-required',
  'pickup.refused',
] as const;

/**
 * Closed union of the cross-provider well-known rejection codes. Use this
 * when narrowing the discriminator with compile-time coverage (e.g. an
 * exhaustive `switch` for operator-facing error copy). For the open
 * runtime shape (any plugin-supplied string), keep using `string | null`.
 */
export type KnownProviderRejectionCode = (typeof KnownProviderRejectionCodeValues)[number];

/**
 * Coarse retryability classes (#1918) derivable purely from a
 * `providerCode`'s STRING SHAPE — the family conventions documented above
 * (`preflight.*`, `command.*`, `api.http-{status}`) — never from a per-code
 * lookup table, since that would require per-adapter knowledge this closed
 * core module doesn't have.
 *
 * - `'transient'`: the provider was briefly unavailable / rate-limited;
 *   regenerating is the fix.
 * - `'permanent'`: a pre-flight gate or a non-auth 4xx rejection — something
 *   about the request/order needs fixing before retrying.
 * - `'auth'`: the connection's credentials are the problem, not this
 *   shipment.
 * - `'unknown'`: an opaque carrier-surfaced code (or no code at all) — no
 *   family convention applies, so no classification claim is made.
 *
 * See `deriveRetryabilityClass` (`../provider-code-retryability.ts`) for the
 * derivation.
 */
export const RETRYABILITY_CLASS_VALUES = ['transient', 'permanent', 'auth', 'unknown'] as const;
export type RetryabilityClass = (typeof RETRYABILITY_CLASS_VALUES)[number];
