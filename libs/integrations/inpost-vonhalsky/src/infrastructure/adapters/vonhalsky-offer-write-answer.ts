/**
 * InPost Von Halsky Offer Write Answer
 *
 * How the stock and the price writers read an answer or an error of an offer
 * write. Both batch calls answer the same way and fail the same way.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import { VonHalskyApiException } from '../../domain/exceptions/vonhalsky-api.exception';
import { VonHalskyNetworkException } from '../../domain/exceptions/vonhalsky-network.exception';
import { VonHalskyOfferWriteRefusedException } from '../../domain/exceptions/vonhalsky-offer-write-refused.exception';
import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';

/** InPost refuses the whole batch call with these when one item is invalid. */
export const VONHALSKY_REFUSED_DATA_STATUSES: ReadonlySet<number> = new Set([400, 404, 409, 422]);

/** True for an error after which InPost may still have applied the write. */
export function mayVonHalskyWriteHaveBeenApplied(error: unknown): boolean {
  return (
    error instanceof VonHalskyNetworkException ||
    error instanceof VonHalskyUnreadableAnswerException ||
    (error instanceof VonHalskyApiException && error.statusCode >= 500)
  );
}

/** True for a batch call that InPost refused as a whole, so its items can go one by one. */
export function isVonHalskyRefusedBatch(error: unknown): error is VonHalskyApiException {
  return error instanceof VonHalskyApiException && VONHALSKY_REFUSED_DATA_STATUSES.has(error.statusCode);
}

/** `[{ commandId, offerId, status }]`. An unreadable row costs only its early signal. */
export function readVonHalskyCommandIds(answer: unknown): Map<string, string> {
  const commands = new Map<string, string>();
  for (const row of Array.isArray(answer) ? (answer as unknown[]) : []) {
    const { commandId, offerId } = (typeof row === 'object' && row !== null ? row : {}) as {
      commandId?: unknown;
      offerId?: unknown;
    };
    if (typeof commandId === 'string' && typeof offerId === 'string') {
      commands.set(offerId, commandId);
    }
  }
  return commands;
}

/** The error code that core reports for a failed offer of a batch. */
export function readVonHalskyWriteErrorCode(error: Error): string {
  if (error instanceof VonHalskyOfferWriteRefusedException) {
    return error.refusal;
  }
  return isVonHalskyRefusedBatch(error) ? 'refused_by_inpost' : 'write_failed';
}

export function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
