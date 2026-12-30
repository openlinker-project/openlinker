/**
 * Coerces a regulatory status string from the wire into the resolver's union.
 * A value this build does not know is `null` ("not reported"), never
 * `not-applicable`, so an unknown status cannot read as "no KSeF involved".
 *
 * @module apps/web/src/features/sales-documents/lib
 */
import type { SalesDocumentRegulatoryStatus } from './sales-document-card-state.types';

const KNOWN: readonly string[] = [
  'not-applicable',
  'pending-submission',
  'submitted',
  'cleared',
  'accepted',
  'rejected',
];

export function toRegulatoryStatus(value: string | null | undefined): SalesDocumentRegulatoryStatus | null {
  return value !== null && value !== undefined && KNOWN.includes(value)
    ? (value as SalesDocumentRegulatoryStatus)
    : null;
}

/** Platforms whose invoices reach KSeF, whichever of them sends the document. */
const KSEF_PLATFORMS: readonly string[] = ['ksef', 'infakt', 'fakturownia', 'wfirma', 'subiekt-gt', 'subiekt-nexo'];

export function isKsefPlatform(platformType: string | null | undefined): boolean {
  return platformType !== null && platformType !== undefined && KSEF_PLATFORMS.includes(platformType);
}
