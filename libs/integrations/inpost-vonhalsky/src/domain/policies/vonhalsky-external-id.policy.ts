/**
 * InPost Von Halsky External Id Policy
 *
 * An offer that OpenLinker creates carries the OpenLinker variant id as its
 * `externalId`. An offer that the seller made in the InPost panel usually
 * carries the SKU there. Only the second one may be shown as a SKU.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
const VARIANT_ID = /^ol_variant_[0-9a-f]{32}$/;

/** The seller's SKU in an `externalId`, or null when OpenLinker wrote it. */
export function readSkuFromVonHalskyExternalId(externalId: string | null): string | null {
  return externalId === null || VARIANT_ID.test(externalId) ? null : externalId;
}
