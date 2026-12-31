/**
 * InPost Von Halsky Stock Read-back Policy
 *
 * Decides what a read of an offer says about the quantity that OpenLinker
 * wrote. A command that ends as `SUCCESS` proves nothing, because InPost
 * answers the same for an offer that does not exist.
 *
 *   - Same quantity: `confirmed`.
 *   - More units, or no such offer: `failed`. A sale only lowers the stock, so
 *     it cannot explain a higher number.
 *   - Fewer units: `lower`. InPost lowers the stock at a sale without any
 *     event, so a sale and a lost write look the same. The offer cannot
 *     oversell, so this is not a failure. The reason names the quantity from
 *     before the write, because an unchanged number is the sign of a lost write.
 *   - A command that InPost ended as `FAILURE` makes any difference `failed`.
 *
 * A difference counts only after a wait: a read right after a write can still
 * show the old number. The wait is longer when InPost never answered the
 * write, because the write may still be on its way.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { VonHalskyStockWrite } from '../entities/vonhalsky-stock-write.entity';
import type { VonHalskyCommandState } from '../types/vonhalsky-command.types';
import type { VonHalskyOffer } from '../types/vonhalsky-offer.types';
import type { VonHalskyStockOutcome } from '../types/vonhalsky-stock-write.types';

export const VONHALSKY_READ_LAG_MS = 60_000;
export const VONHALSKY_UNANSWERED_WRITE_WAIT_MS = 10 * 60_000;
export const VONHALSKY_RUNNING_COMMAND_WAIT_MS = 60 * 60_000;

export type VonHalskyStockJudgement = Omit<VonHalskyStockOutcome, 'id' | 'version'> | 'wait';

type JudgedWrite = Pick<VonHalskyStockWrite, 'quantity' | 'quantityBefore' | 'sentAt' | 'updatedAt'>;

/** True when the read settles the write without asking about its command. */
export function isVonHalskyStockConfirmed(
  write: Pick<VonHalskyStockWrite, 'quantity'>,
  offer: VonHalskyOffer | null,
): boolean {
  return offer !== null && offer.stockQuantity === write.quantity;
}

/** True when a difference is too young to mean anything. */
export function isVonHalskyStockReadTooEarly(write: JudgedWrite, now: Date): boolean {
  return write.sentAt === null
    ? now.getTime() - write.updatedAt.getTime() < VONHALSKY_UNANSWERED_WRITE_WAIT_MS
    : now.getTime() - write.sentAt.getTime() < VONHALSKY_READ_LAG_MS;
}

/** `offer` is null when InPost has no such offer, `command` when there is none to read. */
export function judgeVonHalskyStock(
  write: JudgedWrite,
  offer: VonHalskyOffer | null,
  command: VonHalskyCommandState | null,
  now: Date,
): VonHalskyStockJudgement {
  if (isVonHalskyStockConfirmed(write, offer)) {
    return { status: 'confirmed', quantityRead: write.quantity, reason: null };
  }
  if (isVonHalskyStockReadTooEarly(write, now)) {
    return 'wait';
  }
  const quantityRead = offer?.stockQuantity ?? null;
  if (command?.state === 'failed') {
    const said = command.reasons.map(({ message }) => message).join('; ');
    return {
      status: 'failed',
      quantityRead,
      reason: `InPost refused the quantity ${write.quantity}${said.length > 0 ? `: ${said}` : ''}`,
    };
  }
  if (offer === null) {
    return { status: 'failed', quantityRead, reason: 'InPost has no offer with this id' };
  }
  if (
    command?.state === 'running' &&
    now.getTime() - (write.sentAt ?? write.updatedAt).getTime() < VONHALSKY_RUNNING_COMMAND_WAIT_MS
  ) {
    return 'wait';
  }
  if (quantityRead === null) {
    return { status: 'failed', quantityRead, reason: 'InPost did not report the stock of this offer' };
  }
  if (quantityRead > write.quantity) {
    return {
      status: 'failed',
      quantityRead,
      reason:
        `InPost shows ${quantityRead}, but OpenLinker wrote ${write.quantity}. ` +
        'The offer can sell units that you do not have',
    };
  }
  const unchanged = quantityRead === write.quantityBefore;
  return {
    status: 'lower',
    quantityRead,
    reason:
      `InPost shows ${quantityRead}, but OpenLinker wrote ${write.quantity}. ` +
      (unchanged
        ? 'This is also the quantity from before the write, so InPost may not have applied it'
        : 'A sale on InPost lowers the stock, so OpenLinker does not treat this as an error'),
  };
}
