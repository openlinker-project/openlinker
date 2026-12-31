/**
 * Parcel link check (#4692)
 *
 * Some channels find a parcel by themselves, from the data on the carrier's
 * label, and have no call for a tracking number. The link can fail without any
 * error, so OpenLinker reads the order back and compares tracking numbers. The
 * answer is kept in the channel's shipping-notice entry.
 *
 * The number of reads is part of the entry, so the limit survives a restart of
 * the worker. The entry also names the tracking numbers it is about: a new
 * label is a new question and starts a new count.
 *
 * Pure rule beside its type (the `*.types.ts` pure-rule exception).
 *
 * @module libs/core/src/orders/domain/types
 */
import type { ParcelLinkCheck, ShippingNoticeEntry } from './shipping-notice.types';

/**
 * How long a parcel may be missing before the notice says "not linked".
 *
 * An assumption, not a measurement: no parcel has linked on InPost Stage yet.
 * One that did not link was still missing after 33 minutes.
 */
export const PARCEL_LINK_WAIT_MS = 60 * 60 * 1000;

/** Reads per set of tracking numbers, the failed ones included: 12 hours at one read every 15 minutes. */
export const MAX_PARCEL_LINK_CHECKS = 48;

/** `unreadable`: the channel gave no answer about parcels. It is never read as `missing`. */
export const ParcelLinkAnswerValues = ['found', 'missing', 'unreadable'] as const;
export type ParcelLinkAnswer = (typeof ParcelLinkAnswerValues)[number];

/** The check of `entry`, when the entry is about exactly these tracking numbers. */
function checkOf(
  entry: ShippingNoticeEntry | undefined,
  waybills: readonly string[]
): ParcelLinkCheck | undefined {
  const check = entry?.linkCheck;
  if (check === undefined || check.waybills.length !== waybills.length) return undefined;
  return waybills.every((waybill) => check.waybills.includes(waybill)) ? check : undefined;
}

/** True when these parcels need no further read: they are linked, or the reads are used up. */
export function isParcelLinkCheckDone(
  entry: ShippingNoticeEntry | undefined,
  waybills: readonly string[]
): boolean {
  const check = checkOf(entry, waybills);
  return check !== undefined && (entry?.state === 'linked' || check.checks >= MAX_PARCEL_LINK_CHECKS);
}

/**
 * The entry after one more read. An unreadable answer uses up a read and keeps
 * the last known state. The last allowed read always decides when it has an
 * answer, also when a short schedule used the reads up before the wait was over.
 */
export function nextParcelLinkEntry(input: {
  previous: ShippingNoticeEntry | undefined;
  waybills: readonly string[];
  answer: ParcelLinkAnswer;
  now: Date;
}): ShippingNoticeEntry {
  const known = checkOf(input.previous, input.waybills);
  const nowIso = input.now.toISOString();
  const current =
    known !== undefined && input.previous !== undefined
      ? { state: input.previous.state, at: input.previous.at }
      : { state: 'awaiting-link' as const, at: nowIso };
  const checks = (known?.checks ?? 0) + 1;
  const linkCheck: ParcelLinkCheck = { waybills: [...input.waybills], checks };

  if (input.answer === 'found') {
    return { state: 'linked', at: nowIso, linkCheck };
  }
  if (input.answer === 'missing' && current.state === 'awaiting-link') {
    // An unparseable `at` is NaN, so it compares false and only the count decides.
    const waited = input.now.getTime() - Date.parse(current.at) >= PARCEL_LINK_WAIT_MS;
    if (waited || checks >= MAX_PARCEL_LINK_CHECKS) {
      return { state: 'not-linked', at: nowIso, linkCheck };
    }
  }
  return { ...current, linkCheck };
}
