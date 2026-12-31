/**
 * InPost Von Halsky offer events - unit tests
 *
 * Runs `listOfferEvents` through the plugin against a fake InPost that lists
 * events as the specification says: newest first, paged back with `untilId`.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import { isOfferEventReader, type OfferFeedOutput } from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';
import type { HostServices } from '@openlinker/plugin-sdk';

import { FakeInPostOffers } from '../../../__tests__/fake-inpost-offers';
import { InMemoryPriceWriteRepository } from '../../../__tests__/in-memory-price-write.repository';
import { InMemoryStockWriteRepository } from '../../../__tests__/in-memory-stock-write.repository';
import { connectionFixture, credentialsResolver } from '../../../__tests__/vonhalsky-test.helper';
import { createVonHalskyPlugin } from '../../../vonhalsky-plugin';
import type { VonHalskyOfferManagerAdapter } from '../vonhalsky-offer-manager.adapter';

const NOW = new Date('2026-12-31T12:00:00.000Z');

function minutesAgo(minutes: number): string {
  return new Date(NOW.getTime() - minutes * 60_000).toISOString();
}

describe('VonHalskyOfferManagerAdapter: offer events', () => {
  let inpost: FakeInPostOffers;
  let adapter: VonHalskyOfferManagerAdapter;
  let warn: jest.SpyInstance;

  beforeEach(async () => {
    jest.useFakeTimers({
      now: NOW,
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'clearTimeout'],
    });
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    inpost = new FakeInPostOffers();
    adapter = await createVonHalskyPlugin({
      stockWrites: () => new InMemoryStockWriteRepository(),
      priceWrites: () => new InMemoryPriceWriteRepository(),
    }).createCapabilityAdapter(connectionFixture(), 'OfferManager', {
      credentialsResolver: credentialsResolver(),
      http: { forConnection: () => inpost.fetch },
    } as unknown as HostServices);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const read = (cursor: string | null, limit = 30): Promise<OfferFeedOutput> =>
    adapter.listOfferEvents({ cursor, limit });

  const eventReads = (): string[] =>
    inpost.callsTo('GET').map(({ path }) => path).filter((path) => path.startsWith('/offers/events'));

  it('should be found by the core guard', () => {
    expect(isOfferEventReader(adapter)).toBe(true);
  });

  describe('first read', () => {
    it('should start at the newest event and link nothing, because the full scan covers the rest', async () => {
      inpost.addEvent('offer-1', 'CREATED', minutesAgo(30), 'SKU-1');
      const newest = inpost.addEvent('offer-1', 'PUBLISHED', minutesAgo(20), 'SKU-1');

      const result = await read(null);

      expect(result).toEqual({ items: [], nextCursor: `${minutesAgo(20)}|${newest.id}` });
      expect(eventReads()).toEqual(['/offers/events?limit=1']);
    });

    it('should start at now when InPost has no event', async () => {
      expect(await read(null)).toEqual({ items: [], nextCursor: `${NOW.toISOString()}|` });
    });

    it('should start again from the newest event when the cursor cannot be read', async () => {
      const newest = inpost.addEvent('offer-1', 'UPDATED', minutesAgo(1));

      expect(await read('offset:30')).toEqual({ items: [], nextCursor: `${minutesAgo(1)}|${newest.id}` });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('cannot be read'));
    });
  });

  describe('new events', () => {
    it('should link the offers that the events since the cursor name', async () => {
      inpost.add('offer-1', { externalId: 'SKU-1', product: { ean: '5901234123457' } });
      inpost.add('offer-2', { status: 'CLOSED', externalId: 'SKU-2' });
      const seen = inpost.addEvent('offer-9', 'UPDATED', minutesAgo(40));
      inpost.addEvent('offer-1', 'CREATED', minutesAgo(10), 'SKU-1');
      inpost.addEvent('offer-2', 'CLOSED', minutesAgo(8), 'SKU-2');
      const newest = inpost.addEvent('offer-1', 'PUBLISHED', minutesAgo(5), 'SKU-1');

      const result = await read(`${minutesAgo(40)}|${seen.id}`);

      expect(result).toEqual({
        items: [{ offerId: 'offer-1', externalRef: 'SKU-1', ean: '5901234123457' }],
        nextCursor: `${minutesAgo(5)}|${newest.id}`,
      });
      expect(eventReads()).toEqual(['/offers/events?limit=100']);
    });

    it('should link an offer that InPost does not show yet by the externalId of its event', async () => {
      const seen = inpost.addEvent('offer-9', 'UPDATED', minutesAgo(40));
      inpost.addEvent('offer-1', 'CREATED', minutesAgo(1), 'SKU-1');
      inpost.addEvent('offer-2', 'CREATED', minutesAgo(1));
      inpost.addEvent('offer-3', 'CREATED', minutesAgo(1), 'SKU-3');
      inpost.addEvent('offer-3', 'REJECTED', minutesAgo(1), 'SKU-3');

      const { items } = await read(`${minutesAgo(40)}|${seen.id}`);

      expect(items).toEqual([{ offerId: 'offer-1', externalRef: 'SKU-1' }]);
    });

    it('should change nothing when no event came since the cursor', async () => {
      const seen = inpost.addEvent('offer-1', 'UPDATED', minutesAgo(40));
      const cursor = `${minutesAgo(40)}|${seen.id}`;

      expect(await read(cursor)).toEqual({ items: [], nextCursor: cursor });
      expect(inpost.callsTo('GET').filter(({ path }) => !path.startsWith('/offers/events'))).toEqual([]);
    });

    it('should move the time of a quiet cursor once a day, so that it never looks 72 hours old', async () => {
      const seen = inpost.addEvent('offer-1', 'UPDATED', minutesAgo(25 * 60));

      expect(await read(`${minutesAgo(25 * 60)}|${seen.id}`)).toEqual({
        items: [],
        nextCursor: `${NOW.toISOString()}|${seen.id}`,
      });
    });

    it('should stop at the time of the cursor when its event is gone', async () => {
      inpost.add('offer-1', { externalId: 'SKU-1' });
      inpost.add('offer-2', { externalId: 'SKU-2' });
      inpost.addEvent('offer-2', 'UPDATED', minutesAgo(60), 'SKU-2');
      inpost.addEvent('offer-1', 'UPDATED', minutesAgo(10), 'SKU-1');

      const { items } = await read(`${minutesAgo(30)}|gone-event`);

      expect(items.map(({ offerId }) => offerId)).toEqual(['offer-1']);
    });

    it('should page back with untilId until it reaches the cursor', async () => {
      inpost.eventPageCap = 100;
      inpost.add('offer-1', { externalId: 'SKU-1' });
      const seen = inpost.addEvent('offer-0', 'UPDATED', minutesAgo(50));
      for (let index = 0; index < 150; index += 1) {
        inpost.addEvent('offer-1', 'UPDATED', minutesAgo(40), 'SKU-1');
      }

      const result = await read(`${minutesAgo(50)}|${seen.id}`);

      expect(result.items).toEqual([{ offerId: 'offer-1', externalRef: 'SKU-1', ean: null }]);
      expect(eventReads()).toEqual([
        '/offers/events?limit=100',
        `/offers/events?limit=100&untilId=${inpost.events[99].id}`,
      ]);
    });

    it('should take the oldest offers first and stop the cursor where it stopped', async () => {
      inpost.add('offer-1', { externalId: 'SKU-1' });
      inpost.add('offer-2', { externalId: 'SKU-2' });
      const seen = inpost.addEvent('offer-0', 'UPDATED', minutesAgo(50));
      const first = inpost.addEvent('offer-1', 'UPDATED', minutesAgo(30), 'SKU-1');
      const second = inpost.addEvent('offer-2', 'UPDATED', minutesAgo(20), 'SKU-2');

      const one = await read(`${minutesAgo(50)}|${seen.id}`, 1);
      expect(one).toEqual({
        items: [{ offerId: 'offer-1', externalRef: 'SKU-1', ean: null }],
        nextCursor: `${minutesAgo(30)}|${first.id}`,
      });

      const two = await read(one.nextCursor, 1);
      expect(two).toEqual({
        items: [{ offerId: 'offer-2', externalRef: 'SKU-2', ean: null }],
        nextCursor: `${minutesAgo(20)}|${second.id}`,
      });
    });

    it('should log and take the newest events when more came than one read takes', async () => {
      inpost.eventPageCap = 100;
      inpost.add('offer-1', { externalId: 'SKU-1' });
      for (let index = 0; index < 1_050; index += 1) {
        inpost.addEvent('offer-1', 'UPDATED', minutesAgo(10), 'SKU-1');
      }

      const result = await read(`${minutesAgo(60)}|event-gone`);

      expect(eventReads()).toHaveLength(10);
      expect(result).toEqual({
        items: [{ offerId: 'offer-1', externalRef: 'SKU-1', ean: null }],
        nextCursor: `${minutesAgo(10)}|${inpost.events[0].id}`,
      });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('than one read takes'));
    });
  });

  describe('a cursor older than 72 hours', () => {
    it('should not page through the gap: it starts from the newest event, logs and does not fail', async () => {
      const old = inpost.addEvent('offer-1', 'UPDATED', minutesAgo(73 * 60));
      for (let index = 0; index < 5; index += 1) {
        inpost.addEvent('offer-1', 'UPDATED', minutesAgo(30));
      }

      const result = await read(`${minutesAgo(73 * 60)}|${old.id}`);

      expect(result).toEqual({ items: [], nextCursor: `${minutesAgo(30)}|${inpost.events[0].id}` });
      expect(eventReads()).toEqual(['/offers/events?limit=1']);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('older than the 72 hours'));
    });
  });
});
