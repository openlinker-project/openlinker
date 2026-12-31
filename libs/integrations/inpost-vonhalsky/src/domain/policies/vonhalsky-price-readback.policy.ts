/**
 * InPost Von Halsky Price Read-back Policy (#4764)
 *
 * Decides what a read of an offer says about the price that OpenLinker wrote.
 * A batch command that ends as `SUCCESS` proves nothing, because InPost answers
 * the same for an offer that does not exist.
 *
 *   - Same regular gross price: `confirmed`.
 *   - Another price, no such offer, or a command that InPost ended as
 *     `FAILURE`: `failed`. Nothing on InPost changes the price by itself, so
 *     there is no state like the stock's `lower`.
 *
 * The price compared is `grossPrice`, the regular price. A promotion does not
 * change it. The waits are the stock's: a read right after a write can still
 * show the old price.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { VonHalskyPriceWrite } from '../entities/vonhalsky-price-write.entity';
import type { VonHalskyCommandState } from '../types/vonhalsky-command.types';
import type { VonHalskyOffer } from '../types/vonhalsky-offer.types';
import type { VonHalskyPriceOutcome } from '../types/vonhalsky-price-write.types';
import { toVonHalskyMinorUnits } from './vonhalsky-json.policy';
import {
  VONHALSKY_READ_LAG_MS,
  VONHALSKY_RUNNING_COMMAND_WAIT_MS,
  VONHALSKY_UNANSWERED_WRITE_WAIT_MS,
} from './vonhalsky-stock-readback.policy';

export type VonHalskyPriceJudgement = Omit<VonHalskyPriceOutcome, 'id' | 'version'> | 'wait';

type JudgedWrite = Pick<VonHalskyPriceWrite, 'amountMinor' | 'amountBeforeMinor' | 'sentAt' | 'updatedAt'>;

/** The regular gross price of an offer in grosze, or null when InPost sent none. */
export function readVonHalskyOfferPriceMinor(offer: VonHalskyOffer | null): number | null {
  return offer?.price ? toVonHalskyMinorUnits(offer.price.grossAmount) : null;
}

/** True when the read settles the write without asking about its command. */
export function isVonHalskyPriceConfirmed(
  write: Pick<VonHalskyPriceWrite, 'amountMinor'>,
  offer: VonHalskyOffer | null,
): boolean {
  return readVonHalskyOfferPriceMinor(offer) === write.amountMinor;
}

/** True when a difference is too young to mean anything. */
export function isVonHalskyPriceReadTooEarly(write: JudgedWrite, now: Date): boolean {
  return write.sentAt === null
    ? now.getTime() - write.updatedAt.getTime() < VONHALSKY_UNANSWERED_WRITE_WAIT_MS
    : now.getTime() - write.sentAt.getTime() < VONHALSKY_READ_LAG_MS;
}

/** `offer` is null when InPost has no such offer, `command` when there is none to read. */
export function judgeVonHalskyPrice(
  write: JudgedWrite,
  offer: VonHalskyOffer | null,
  command: VonHalskyCommandState | null,
  now: Date,
): VonHalskyPriceJudgement {
  if (isVonHalskyPriceConfirmed(write, offer)) {
    return { status: 'confirmed', amountReadMinor: write.amountMinor, reason: null };
  }
  if (isVonHalskyPriceReadTooEarly(write, now)) {
    return 'wait';
  }
  const amountReadMinor = readVonHalskyOfferPriceMinor(offer);
  if (command?.state === 'failed') {
    const said = command.reasons.map(({ message }) => message).join('; ');
    return {
      status: 'failed',
      amountReadMinor,
      reason: `InPost refused the price ${formatMinor(write.amountMinor)}${said.length > 0 ? `: ${said}` : ''}`,
    };
  }
  if (offer === null) {
    return { status: 'failed', amountReadMinor, reason: 'InPost has no offer with this id' };
  }
  if (
    command?.state === 'running' &&
    now.getTime() - (write.sentAt ?? write.updatedAt).getTime() < VONHALSKY_RUNNING_COMMAND_WAIT_MS
  ) {
    return 'wait';
  }
  if (amountReadMinor === null) {
    return { status: 'failed', amountReadMinor, reason: 'InPost did not report the price of this offer' };
  }
  const unchanged = amountReadMinor === write.amountBeforeMinor;
  return {
    status: 'failed',
    amountReadMinor,
    reason:
      `InPost shows ${formatMinor(amountReadMinor)}, but OpenLinker wrote ${formatMinor(write.amountMinor)}. ` +
      (unchanged
        ? 'This is also the price from before the write, so InPost did not apply it'
        : 'Someone may have changed the price in the InPost panel'),
  };
}

function formatMinor(amountMinor: number): string {
  return `${(amountMinor / 100).toFixed(2)} PLN`;
}
