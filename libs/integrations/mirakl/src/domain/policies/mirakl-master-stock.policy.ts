/**
 * Mirakl Master Stock Policy
 *
 * Rules for writing stock when Mirakl is the inventory master (#4284).
 *
 * OpenLinker adjusts by a DELTA; STO01 only takes an ABSOLUTE quantity, and
 * Mirakl accepts one STO01 file per shop roughly every 30 seconds (measured on
 * Empik staging: a second file inside the window answers 429). So an
 * adjustment is never sent on its own: it queues `current + delta` in
 * `mirakl_offer_writes`, and the offer-writes pass sends everything queued as
 * one file, the #4277 path.
 *
 * A queued stock row keeps the DELTA not yet sent beside the target computed
 * from it. "Current" is the fresh OF21 number plus that delta: a sale made on
 * the marketplace since the last OF21 read is only visible there, so the
 * target is never built on the previous target. A row counts until it is
 * SETTLED (`applied`/`failed`) - not merely `pending` - because `submitted`
 * only means a file is in flight to Mirakl, with no confirmed outcome yet;
 * reading fresh OF21 as authoritative before then would make the reconciler
 * (`MiraklOfferWriteReconciler`/`MiraklInventoryMasterAdapter.resolveStockLine`)
 * re-add a delta already on its way once OF21 catches up, double-applying it.
 * The reconciler FREEZES a row to its resolved absolute quantity (`delta:
 * null`) right before sending it, under the offer's lock, so the frozen
 * target - not a stale delta - is what a later read or adjustment sees.
 *
 * @module libs/integrations/mirakl/src/domain/policies
 */
import type { MiraklOfferWriteStatus } from '../types/mirakl-offer-write.types';

/** The newest stock write for an offer, as the queue holds it. */
export interface MiraklQueuedStock {
  readonly status: MiraklOfferWriteStatus;
  readonly value: string;
}

/** A queued stock row: the target and the delta it was computed from. */
export interface MiraklStockQueueValue {
  readonly target: number;
  /** `null` for a row queued as a plain quantity, before deltas were kept. */
  readonly delta: number | null;
}

export function encodeMiraklStockQueueValue(target: number, delta: number): string {
  return JSON.stringify({ target, delta });
}

/** The queued value, or `null` when it is neither the JSON form nor a quantity. */
export function readMiraklStockQueueValue(value: string): MiraklStockQueueValue | null {
  const plain = Number(value);
  if (value.trim() !== '' && Number.isInteger(plain)) {
    return plain >= 0 ? { target: plain, delta: null } : null;
  }
  try {
    const { target, delta } = JSON.parse(value) as { target?: unknown; delta?: unknown };
    if (
      typeof target === 'number' &&
      Number.isInteger(target) &&
      target >= 0 &&
      typeof delta === 'number' &&
      Number.isInteger(delta)
    ) {
      return { target, delta };
    }
  } catch {
    // Not JSON: unreadable.
  }
  return null;
}

/** The delta waiting to be sent, plus the new one. */
export function accumulateMiraklStockDelta(
  observed: number,
  queued: MiraklQueuedStock | null,
  delta: number
): number {
  return pendingMiraklStockDelta(observed, queued) + delta;
}

function pendingMiraklStockDelta(observed: number, queued: MiraklQueuedStock | null): number {
  if (!queued || (queued.status !== 'pending' && queued.status !== 'submitted')) {
    return 0;
  }
  const value = readMiraklStockQueueValue(queued.value);
  if (!value) {
    return 0;
  }
  return value.delta ?? value.target - observed;
}

/** The quantity to treat as current: OF21's, plus the delta waiting to be sent. */
export function resolveMiraklCurrentStock(
  observed: number,
  queued: MiraklQueuedStock | null
): number {
  return Math.max(0, observed + pendingMiraklStockDelta(observed, queued));
}

/** The quantity to write: never below zero, never fractional. */
export function computeMiraklStockTarget(
  current: number,
  delta: number
): { readonly target: number; readonly clamped: boolean } {
  const raw = Math.floor(current + delta);
  return raw < 0 ? { target: 0, clamped: true } : { target: raw, clamped: false };
}

/** A quantity as OF21 reports it, read defensively: a missing value is zero. */
export function readMiraklOfferQuantity(quantity: number | undefined): number {
  return typeof quantity === 'number' && Number.isFinite(quantity) && quantity > 0
    ? Math.floor(quantity)
    : 0;
}
