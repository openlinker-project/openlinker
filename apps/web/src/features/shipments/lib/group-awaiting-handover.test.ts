import { describe, expect, it } from 'vitest';
import type { Shipment } from '../api/shipments.types';
import { groupAwaitingHandover } from './group-awaiting-handover';

function parcel(id: string, connectionId: string, carrier: string | null): Shipment {
  return { id, connectionId, carrier } as Shipment;
}

describe('groupAwaitingHandover', () => {
  it('should make one group per connection and carrier, in arrival order', () => {
    const groups = groupAwaitingHandover([
      parcel('a', 'allegro', 'dpd'),
      parcel('b', 'allegro', 'inpost'),
      parcel('c', 'dpd-own', 'dpd'),
      parcel('d', 'allegro', 'dpd'),
    ]);

    expect(groups.map((g) => [g.connectionId, g.carrier, g.shipments.map((s) => s.id)])).toEqual([
      ['allegro', 'dpd', ['a', 'd']],
      ['allegro', 'inpost', ['b']],
      ['dpd-own', 'dpd', ['c']],
    ]);
  });

  it('should keep parcels with no known carrier in their own group rather than guess one', () => {
    const groups = groupAwaitingHandover([parcel('a', 'allegro', null), parcel('b', 'allegro', 'dpd')]);

    expect(groups.map((g) => g.carrier)).toEqual([null, 'dpd']);
  });
});
