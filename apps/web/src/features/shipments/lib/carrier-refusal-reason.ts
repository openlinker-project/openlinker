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
  readonly missingService: string;
  readonly missingServiceFix: string;
  readonly preflightFix: string;
}

export interface CarrierRefusalReason {
  /** What went wrong, in the reader's words. */
  readonly reason: string;
  /** What fixes it; shown only to a role that can do it. */
  readonly fix: string;
  /**
   * OpenLinker refused before asking the carrier (a `preflight.*` code): no
   * request left OpenLinker, so the card must not say the carrier rejected it.
   */
  readonly own: boolean;
}

export function describeCarrierRefusal(
  providerCode: string | null | undefined,
  pickupPointId: string | null | undefined,
  copy: CarrierRefusalCopy,
  message?: string | null,
): CarrierRefusalReason | null {
  if (providerCode === 'target_point') {
    return {
      reason:
        pickupPointId == null || pickupPointId === ''
          ? copy.pickupPointMissingNoId
          : interpolate(copy.pickupPointMissing, { id: pickupPointId }),
      fix: copy.pickupPointMissingFix,
      own: false,
    };
  }
  if (providerCode === 'preflight.missing-service') {
    return { reason: copy.missingService, fix: copy.missingServiceFix, own: true };
  }
  // Every other preflight code is OpenLinker's own check; its message is
  // already written for an operator, so it is the reason as it stands.
  if (providerCode?.startsWith('preflight.') && message != null && message.trim() !== '') {
    return { reason: message.trim().replace(/\.?$/, '.'), fix: copy.preflightFix, own: true };
  }
  return null;
}
