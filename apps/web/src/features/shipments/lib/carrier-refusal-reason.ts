/**
 * Carrier Refusal Reason (#4340)
 *
 * Turns a refused label's `providerCode` into a sentence a person can act on,
 * for the codes OpenLinker's core names as cross-provider
 * (`KnownProviderRejectionCodeValues`, which keeps `target_point` there so the
 * UI can say "pick another point" without knowing which carrier refused). An
 * opaque carrier code gets no sentence: guessing at what it means would put
 * words in the carrier's mouth, so the card falls back to the carrier's own text.
 *
 * @module apps/web/src/features/shipments/lib
 */
import { interpolate } from '../../../shared/i18n/interpolate';

export interface CarrierRefusalCopy {
  readonly pickupPointMissing: string;
  readonly pickupPointMissingNoId: string;
  readonly pickupPointMissingFix: string;
}

export interface CarrierRefusalReason {
  /** What went wrong, in the reader's words. */
  readonly reason: string;
  /** What fixes it; shown only to a role that can do it. */
  readonly fix: string;
}

export function describeCarrierRefusal(
  providerCode: string | null | undefined,
  pickupPointId: string | null | undefined,
  copy: CarrierRefusalCopy,
): CarrierRefusalReason | null {
  if (providerCode !== 'target_point') return null;
  return {
    reason:
      pickupPointId == null || pickupPointId === ''
        ? copy.pickupPointMissingNoId
        : interpolate(copy.pickupPointMissing, { id: pickupPointId }),
    fix: copy.pickupPointMissingFix,
  };
}
