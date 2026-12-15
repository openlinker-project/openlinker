import { describe, expect, it } from 'vitest';
import type { CourierPickup, Shipment } from '../api/shipments.types';
import {
  cardHasProblem,
  daysWaiting,
  handoverUrgency,
  summarizeHandoverDay,
  type CardFacts,
} from './courier-handover-day';

const NOW = new Date(2026, 11, 15, 14, 0);

function parcel(id: string, createdAt = '2026-12-15T09:00:00', grams = 1000): Shipment {
  return { id, createdAt, parcel: { weightGrams: grams } } as unknown as Shipment;
}

function pickup(over: Partial<CourierPickup>): CourierPickup {
  return {
    id: 'p1',
    status: 'confirmed',
    window: { date: '2026-12-16', from: '10:00', to: '17:30' },
    createdAt: '2026-12-15T10:00:00',
    shipmentIds: [],
    ...over,
  } as CourierPickup;
}

function card(over: Partial<CardFacts>): CardFacts {
  return { courierParcels: [parcel('s1')], dropOffParcels: [], pickup: null, uncoveredCount: 1, ...over };
}

describe('courier handover day', () => {
  it('should count calendar days a parcel waited, not hours', () => {
    expect(daysWaiting('2026-12-15T00:10:00', NOW)).toBe(0);
    expect(daysWaiting('2026-12-14T23:50:00', NOW)).toBe(1);
    expect(daysWaiting('2026-12-08T12:00:00', NOW)).toBe(7);
  });

  it('should rank a refused booking first and a locker-only card last', () => {
    const refused = card({ pickup: pickup({ status: 'refused' }) });
    const today = card({ pickup: pickup({ window: { date: '2026-12-15', from: '15:00', to: '18:00' } }), uncoveredCount: 0 });
    const notBooked = card({});
    const later = card({ pickup: pickup({}), uncoveredCount: 0 });
    const lockers = card({ courierParcels: [], dropOffParcels: [parcel('d1')], uncoveredCount: 0 });
    expect([lockers, later, notBooked, today, refused].map((c) => handoverUrgency(c, NOW))).toEqual([4, 3, 2, 1, 0]);
  });

  it('should treat a confirmed window that has passed with parcels still waiting as a problem', () => {
    const over = card({ pickup: pickup({ window: { date: '2026-12-15', from: '08:00', to: '12:00' } }), uncoveredCount: 0 });
    expect(cardHasProblem(over, NOW)).toBe(true);
  });

  it('should sum the day the way the cards count it, with the soonest courier still to come', () => {
    const early = pickup({ id: 'early', window: { date: '2026-12-15', from: '15:00', to: '18:00' } });
    const summary = summarizeHandoverDay(
      [
        card({ courierParcels: [parcel('a'), parcel('b', '2026-12-12T09:00:00', 500)], pickup: pickup({}), uncoveredCount: 1 }),
        card({ pickup: early, uncoveredCount: 0 }),
        card({ courierParcels: [], dropOffParcels: [parcel('d1'), parcel('d2')], uncoveredCount: 0 }),
      ],
      NOW
    );
    expect(summary).toMatchObject({ waiting: 3, waitingGrams: 2500, notBooked: 1, stale: 1, dropOff: 2, problems: 0 });
    expect(summary.nextPickup?.id).toBe('early');
  });
});
