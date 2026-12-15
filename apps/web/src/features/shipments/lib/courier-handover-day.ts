/**
 * Courier handover day (#831)
 *
 * The rules the "Odbiór kuriera" page and its cards share, kept in one place so
 * the day summary at the top and each card count the same parcels the same
 * way: which bookings still hold their parcels, how long a parcel has waited,
 * and how urgent a card is (the courier at the door before a locker drop-off).
 *
 * @module features/shipments/lib
 */
import type { CourierPickup, CourierPickupStatus, Shipment } from '../api/shipments.types';
import { parseLocalYmd } from './pickup-days';

/** Bookings that hold their parcels; a refused, cancelled or missed one frees them. */
export const LIVE_PICKUP: ReadonlySet<CourierPickupStatus> = new Set([
  'draft',
  'requested',
  'confirmed',
  'failed',
]);

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(now: Date): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Whole days a parcel has waited since its label, counted in calendar days. */
export function daysWaiting(createdAt: string, now: Date = new Date()): number {
  const created = startOfDay(new Date(createdAt)).getTime();
  return Math.max(0, Math.round((startOfDay(now).getTime() - created) / DAY_MS));
}

/** The moment the courier's window ends, or null for a booking with no window. */
export function pickupWindowEnd(pickup: CourierPickup): Date | null {
  if (!pickup.window) return null;
  const end = parseLocalYmd(pickup.window.date);
  const [h, m] = pickup.window.to.split(':').map(Number);
  end.setHours(h ?? 23, m ?? 59, 0, 0);
  return end;
}

/** The moment the courier's window starts, or null for a booking with no window. */
export function pickupWindowStart(pickup: CourierPickup): Date | null {
  if (!pickup.window) return null;
  const start = parseLocalYmd(pickup.window.date);
  const [h, m] = pickup.window.from.split(':').map(Number);
  start.setHours(h ?? 0, m ?? 0, 0, 0);
  return start;
}

/** Whether the courier's time is over: the window's end, or the day after a booking with no window. */
export function pickupTimeIsOver(pickup: CourierPickup, now: Date = new Date()): boolean {
  const end = pickupWindowEnd(pickup);
  if (end) return end.getTime() < now.getTime();
  return new Date(pickup.createdAt).getTime() < startOfDay(now).getTime();
}

/** Urgency of a card, lower first: a problem, a courier due today, parcels with no booking, later, lockers. */
export type HandoverUrgency = 0 | 1 | 2 | 3 | 4;

export interface CardFacts {
  /** Parcels a courier collects (locker drop-offs excluded). */
  courierParcels: readonly Shipment[];
  /** Parcels the seller drops at a locker. */
  dropOffParcels: readonly Shipment[];
  /** The card's booking, or null. */
  pickup: CourierPickup | null;
  /** Parcels outside any live booking. */
  uncoveredCount: number;
}

/** Whether the card needs the operator now: a refusal, no answer, a missed courier or a window gone by. */
export function cardHasProblem(card: CardFacts, now: Date = new Date()): boolean {
  const p = card.pickup;
  if (!p || card.courierParcels.length === 0) return false;
  if (p.status === 'refused' || p.status === 'failed' || p.status === 'missed') return true;
  return p.status === 'confirmed' && pickupTimeIsOver(p, now);
}

export function handoverUrgency(card: CardFacts, now: Date = new Date()): HandoverUrgency {
  if (card.courierParcels.length === 0) return 4;
  if (cardHasProblem(card, now)) return 0;
  const p = card.pickup;
  const today = startOfDay(now).getTime();
  const start = p ? pickupWindowStart(p) : null;
  if (p && LIVE_PICKUP.has(p.status) && (!start || startOfDay(start).getTime() <= today)) return 1;
  if (card.uncoveredCount > 0) return 2;
  return 3;
}

export interface HandoverDaySummary {
  /** Parcels waiting for a courier. */
  waiting: number;
  waitingGrams: number;
  /** Of `waiting`, how many no live booking covers. */
  notBooked: number;
  /** The soonest booking still to come, or null. */
  nextPickup: CourierPickup | null;
  /** Cards needing the operator now. */
  problems: number;
  /** Parcels older than today still waiting. */
  stale: number;
  /** Parcels for a locker drop-off. */
  dropOff: number;
}

export function summarizeHandoverDay(
  cards: readonly CardFacts[],
  now: Date = new Date()
): HandoverDaySummary {
  let waiting = 0;
  let waitingGrams = 0;
  let notBooked = 0;
  let problems = 0;
  let stale = 0;
  let dropOff = 0;
  let nextPickup: CourierPickup | null = null;
  for (const card of cards) {
    waiting += card.courierParcels.length;
    notBooked += card.uncoveredCount;
    dropOff += card.dropOffParcels.length;
    for (const s of card.courierParcels) {
      waitingGrams += s.parcel?.weightGrams ?? 0;
      if (daysWaiting(s.createdAt, now) > 0) stale += 1;
    }
    if (cardHasProblem(card, now)) problems += 1;
    const p = card.pickup;
    if (p && p.status === 'confirmed' && !pickupTimeIsOver(p, now)) {
      const start = pickupWindowStart(p)?.getTime() ?? Number.POSITIVE_INFINITY;
      const best = nextPickup ? (pickupWindowStart(nextPickup)?.getTime() ?? Infinity) : Infinity;
      if (!nextPickup || start < best) nextPickup = p;
    }
  }
  return { waiting, waitingGrams, notBooked, nextPickup, problems, stale, dropOff };
}
