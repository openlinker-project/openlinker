import { describe, expect, it } from 'vitest';
import type { OrderRecord } from '../api/orders.types';
import { bulkShipBlock, countBulkShipBlocks } from './bulk-ship-block';

const order = (extra: object): OrderRecord => extra as unknown as OrderRecord;

describe('bulkShipBlock', () => {
  it.each([
    ['cancelled', { displayStatus: { kind: 'off', reason: 'cancelled-with-label' }, parcel: { status: 'generated' } }],
    ['held', { displayStatus: { kind: 'hold', reason: 'held-with-label' }, parcel: { status: 'generated' } }],
    ['hasLabel', { displayStatus: { kind: 'todo', reason: 'label-ready' }, parcel: { status: 'generated' }, fulfillmentState: 'dispatched' }],
    ['shipped', { displayStatus: { kind: 'sent', reason: 'handed-over' } }],
    ['shipped', { displayStatus: { kind: 'bad', reason: 'past-deadline' }, fulfillmentState: 'dispatched' }],
    [null, { displayStatus: { kind: 'todo', reason: 'no-label' } }],
    [null, { displayStatus: { kind: 'bad', reason: 'label-refused' } }],
  ])('should answer %s', (expected, extra) => {
    expect(bulkShipBlock(order(extra))).toBe(expected);
  });

  it('should count each reason once, in order, without zeros', () => {
    const held = order({ displayStatus: { kind: 'hold', reason: 'held' } });
    const sent = order({ displayStatus: { kind: 'sent', reason: 'handed-over' } });
    expect(countBulkShipBlocks([held, sent, held])).toEqual([
      { reason: 'shipped', count: 1 },
      { reason: 'held', count: 2 },
    ]);
  });
});
