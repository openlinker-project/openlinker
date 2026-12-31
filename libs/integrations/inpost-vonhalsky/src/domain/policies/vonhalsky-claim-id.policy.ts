/**
 * InPost Von Halsky Claim Id Policy
 *
 * OpenLinker keeps a claim beside the returns, under one id for each. A claim
 * needs its own prefix, so that no return call can reach it. It also needs the
 * order, because InPost gives a claim only under its order.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { VonHalskyClaimKey } from '../types/vonhalsky-claim.types';

const PREFIX = 'claim:';

export function formatVonHalskyClaimId({ orderId, claimId }: VonHalskyClaimKey): string {
  return `${PREFIX}${orderId}:${claimId}`;
}

/** Null when the id is a return. The claim id is a UUID, so the last colon ends the order id. */
export function parseVonHalskyClaimId(externalReturnId: string): VonHalskyClaimKey | null {
  if (!externalReturnId.startsWith(PREFIX)) {
    return null;
  }
  const separator = externalReturnId.lastIndexOf(':');
  const orderId = externalReturnId.slice(PREFIX.length, separator);
  const claimId = externalReturnId.slice(separator + 1);
  return orderId === '' || claimId === '' ? null : { orderId, claimId };
}
