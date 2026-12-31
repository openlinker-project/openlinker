/**
 * InPost Von Halsky batch stock, price and status - unit tests
 *
 * Runs through the plugin against a fake InPost that behaves as Stage did, so
 * the wiring, the login and the real HTTP client are part of every case.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import {
  isOfferCurrencyDeclarer,
  isOfferFieldUpdater,
  isOfferPriceBatchUpdater,
  isOfferQuantityBatchUpdater,
  isOfferStatusReader,
  isOfferStockRestorer,
  isPendingQuantityAckReconciler,
  OfferNotFoundOnMarketplaceException,
  type OfferManagerPort,
} from '@openlinker/core/listings';
import type { HostServices } from '@openlinker/plugin-sdk';

import { FakeInPostOffers } from '../../../__tests__/fake-inpost-offers';
import { InMemoryPriceWriteRepository } from '../../../__tests__/in-memory-price-write.repository';
import { InMemoryStockWriteRepository } from '../../../__tests__/in-memory-stock-write.repository';
import {
  answer,
  caught,
  connectionFixture,
  credentialsResolver,
} from '../../../__tests__/vonhalsky-test.helper';
import { VONHALSKY_READ_LAG_MS, VONHALSKY_UNANSWERED_WRITE_WAIT_MS } from '../../../domain/policies/vonhalsky-stock-readback.policy';
import { createVonHalskyPlugin } from '../../../vonhalsky-plugin';
import type { VonHalskyOfferManagerAdapter } from '../vonhalsky-offer-manager.adapter';
import { VonHalskyRetryClassifierAdapter } from '../vonhalsky-retry-classifier.adapter';

const LAST_PAGE = '/offers?limit=30&offset=0&sort=createdAt';

describe('VonHalskyOfferManagerAdapter: batch stock, price and status', () => {
  let inpost: FakeInPostOffers;
  let writes: InMemoryStockWriteRepository;
  let priceWrites: InMemoryPriceWriteRepository;
  let adapter: VonHalskyOfferManagerAdapter;

  function newAdapter(): Promise<VonHalskyOfferManagerAdapter> {
    return createVonHalskyPlugin({
      stockWrites: () => writes,
      priceWrites: () => priceWrites,
    }).createCapabilityAdapter(
      connectionFixture(),
      'OfferManager',
      {
        credentialsResolver: credentialsResolver(),
        http: { forConnection: () => inpost.fetch },
      } as unknown as HostServices,
    );
  }

  beforeEach(async () => {
    inpost = new FakeInPostOffers();
    writes = new InMemoryStockWriteRepository();
    priceWrites = new InMemoryPriceWriteRepository();
    adapter = await newAdapter();
  });

  const write = (...items: Array<[string, number]>): ReturnType<typeof adapter.updateOfferQuantitiesBatch> =>
    adapter.updateOfferQuantitiesBatch({ items: items.map(([offerId, quantity]) => ({ offerId, quantity })) });

  it('should declare every part of OfferManager that it delivers', () => {
    const port: OfferManagerPort = adapter;
    expect(
      [
        isOfferQuantityBatchUpdater,
        isPendingQuantityAckReconciler,
        isOfferFieldUpdater,
        isOfferCurrencyDeclarer,
        isOfferStatusReader,
        isOfferStockRestorer,
      ].map((guard) => guard(port)),
    ).toEqual([true, true, true, true, true, true]);
  });

  describe('batch stock', () => {
    it('should send many offers in one call, each with its own unit', async () => {
      inpost.add('a').add('b', { stock: { quantity: 1, unit: 'SET' } });
      expect(await write(['a', 7], ['b', 0])).toEqual({ succeeded: ['a', 'b'], failed: [] });
      expect(inpost.callsTo('PATCH')).toEqual([
        {
          method: 'PATCH',
          path: '/offers/stocks',
          body: [
            { offerId: 'a', stock: { quantity: 7, unit: 'PAIR' } },
            { offerId: 'b', stock: { quantity: 0, unit: 'SET' } },
          ],
        },
      ]);
    });

    it('should confirm a write only after the offer shows the new quantity', async () => {
      inpost.add('a').add('b');
      await write(['a', 7], ['b', 8]);
      expect(writes.row('a')).toMatchObject({ status: 'pending', commandId: 'command-a', quantityBefore: 5 });

      expect(await adapter.reconcilePendingQuantityAcks(50)).toEqual({ reconciled: 2, stillPending: 0 });
      expect(writes.row('a')).toMatchObject({ status: 'confirmed', quantityRead: 7 });
      expect(inpost.callsTo('GET').filter(({ path }) => path.includes('commands'))).toEqual([]);
    });

    it('should fail a write that InPost lost, although its command succeeded', async () => {
      inpost.add('a', { stock: { quantity: 9, unit: 'UNIT' } }).add('b');
      inpost.ignored.add('a');
      await write(['a', 2], ['b', 8]);

      expect(await adapter.reconcilePendingQuantityAcks(50)).toEqual({ reconciled: 1, stillPending: 1 });
      writes.age(VONHALSKY_READ_LAG_MS);
      expect(await adapter.reconcilePendingQuantityAcks(50)).toEqual({ reconciled: 1, stillPending: 0 });
      expect(writes.row('a')).toMatchObject({ status: 'failed', quantityRead: 9 });
    });

    it('should fail a lower quantity when InPost says that it refused the write', async () => {
      inpost.add('a').add('b');
      inpost.ignored.add('a');
      inpost.commandStatus = 'FAILURE';
      await write(['a', 7], ['b', 8]);
      writes.age(VONHALSKY_READ_LAG_MS);
      await adapter.reconcilePendingQuantityAcks(50);
      expect(writes.row('a')).toMatchObject({
        status: 'failed',
        reason: 'InPost refused the quantity 7: Not allowed',
      });
    });

    it('should decide by the quantity when the command cannot be read', async () => {
      inpost.add('a').add('b');
      inpost.ignored.add('a');
      inpost.brokenCommands = true;
      await write(['a', 7], ['b', 8]);
      writes.age(VONHALSKY_READ_LAG_MS);
      expect(await adapter.reconcilePendingQuantityAcks(50)).toEqual({ reconciled: 2, stillPending: 0 });
      expect(writes.row('a')).toMatchObject({ status: 'lower', quantityRead: 5 });
    });

    it('should report an offer that does not exist, and write the others', async () => {
      inpost.add('a').add('b');
      const { succeeded, failed } = await write(['a', 7], ['ghost', 3], ['b', 8]);
      expect(succeeded).toEqual(['a', 'b']);
      expect(failed).toMatchObject([{ offerId: 'ghost', errorCode: 'offer_not_found' }]);
      expect(new VonHalskyRetryClassifierAdapter().isNonRetryable(failed[0].cause)).toBe(true);
    });

    it('should fail a write whose offer is gone at the read-back', async () => {
      inpost.add('a').add('b');
      await write(['a', 7], ['b', 8]);
      inpost.offers.delete('a');
      writes.age(VONHALSKY_READ_LAG_MS);
      await adapter.reconcilePendingQuantityAcks(50);
      expect(writes.row('a')).toMatchObject({ status: 'failed', reason: 'InPost has no offer with this id' });
      expect(writes.row('b')).toMatchObject({ status: 'confirmed' });
    });

    it('should not call a sale after the write a failure', async () => {
      inpost.add('a').add('b');
      await write(['a', 7], ['b', 8]);
      inpost.sell('a', 2);
      writes.age(VONHALSKY_READ_LAG_MS);
      await adapter.reconcilePendingQuantityAcks(50);
      expect(writes.row('a')).toMatchObject({ status: 'lower', quantityRead: 5 });
    });

    it('should send the offers one by one when an invalid item refuses the batch', async () => {
      inpost.add('a').add('bad').add('b');
      inpost.invalid.add('bad');
      const { succeeded, failed } = await write(['a', 7], ['bad', 8], ['b', 9]);

      expect(succeeded).toEqual(['a', 'b']);
      expect(failed).toMatchObject([{ offerId: 'bad', errorCode: 'refused_by_inpost' }]);
      expect(inpost.offer('a').stock.quantity).toBe(7);
      expect(inpost.offer('b').stock.quantity).toBe(9);
      expect(writes.row('a')).toMatchObject({ status: 'confirmed' });
      expect(writes.row('bad')).toMatchObject({ status: 'failed' });
    });

    it('should write the others when InPost refuses to show one offer', async () => {
      inpost.add('a').add('b');
      inpost.unreadable.add('bad');
      const { succeeded, failed } = await write(['a', 7], ['bad', 1], ['b', 8]);
      expect(succeeded).toEqual(['a', 'b']);
      expect(failed).toMatchObject([{ offerId: 'bad', errorCode: 'refused_by_inpost' }]);
    });

    it('should settle the others when one offer cannot be read back', async () => {
      inpost.add('a').add('b');
      await write(['a', 7], ['b', 8]);
      inpost.offers.delete('a');
      inpost.unreadable.add('a');
      writes.age(VONHALSKY_READ_LAG_MS);
      expect(await adapter.reconcilePendingQuantityAcks(50)).toEqual({ reconciled: 1, stillPending: 1 });
      expect(writes.row('b')).toMatchObject({ status: 'confirmed' });
    });

    it('should write no more units than InPost accepts', async () => {
      inpost.add('a').add('b');
      await adapter.updateOfferQuantity({ offerId: 'a', quantity: 5_000_000 });
      await write(['b', 5_000_000]);
      expect(inpost.offer('a').stock.quantity).toBe(999_999);
      expect(inpost.offer('b').stock.quantity).toBe(999_999);
    });

    it('should not write to a closed or rejected offer', async () => {
      inpost.add('closed', { status: 'CLOSED' }).add('rejected', { status: 'REJECTED' });
      const { succeeded, failed } = await write(['closed', 7], ['rejected', 8]);
      expect(succeeded).toEqual([]);
      expect(failed.map(({ errorCode }) => errorCode)).toEqual(['offer_closed', 'offer_rejected']);
      expect(inpost.callsTo('PATCH')).toEqual([]);
      expect(writes.row('closed')).toBeUndefined();
    });

    it('should keep a write with a lost answer pending and settle it later', async () => {
      inpost.add('a').add('b');
      inpost.nextWrite = new Error('socket hang up');
      const { succeeded, failed } = await write(['a', 7], ['b', 8]);
      expect(succeeded).toEqual([]);
      expect(failed).toHaveLength(2);
      expect(new VonHalskyRetryClassifierAdapter().isNonRetryable(failed[0].cause)).toBe(false);
      expect(writes.row('a')).toMatchObject({ status: 'pending', sentAt: null });

      writes.age(VONHALSKY_UNANSWERED_WRITE_WAIT_MS);
      await adapter.reconcilePendingQuantityAcks(50);
      expect(writes.row('a')).toMatchObject({ status: 'lower', quantityRead: 5 });
    });

    it.each([
      ['a server error', (): Response | Error => answer(503)],
      ['a network error', (): Response | Error => new Error('socket hang up')],
    ])('should fail every item but keep the rows pending after %s', async (_name, broken) => {
      inpost.add('a').add('b');
      inpost.nextWrite = broken();
      const { succeeded, failed } = await write(['a', 7], ['b', 8]);
      expect(succeeded).toEqual([]);
      expect(failed).toMatchObject([
        { offerId: 'a', errorCode: 'write_failed' },
        { offerId: 'b', errorCode: 'write_failed' },
      ]);
      expect(inpost.callsTo('PATCH')).toHaveLength(1);
      expect(writes.row('a')).toMatchObject({ status: 'pending' });
      expect(writes.row('b')).toMatchObject({ status: 'pending' });
    });

    it('should keep the results of the other calls when the database fails in one', async () => {
      const ids = Array.from({ length: 101 }, (_, index) => `offer-${index}`);
      ids.forEach((id) => inpost.add(id));
      const expectWrites = writes.expect.bind(writes);
      jest
        .spyOn(writes, 'expect')
        .mockImplementationOnce(expectWrites)
        .mockRejectedValueOnce(new Error('database is down'));
      const { succeeded, failed } = await write(...ids.map((id): [string, number] => [id, 1]));
      expect(succeeded).toHaveLength(100);
      expect(failed).toMatchObject([
        { offerId: 'offer-100', errorCode: 'write_failed', message: 'database is down' },
      ]);
    });

    it('should let a single write replace the quantity that a batch expects', async () => {
      inpost.add('a').add('b');
      await write(['a', 7], ['b', 8]);
      await adapter.updateOfferQuantity({ offerId: 'a', quantity: 2 });
      expect(writes.row('a')).toMatchObject({ status: 'confirmed', quantity: 2, version: 2 });

      writes.age(VONHALSKY_READ_LAG_MS);
      expect(await adapter.reconcilePendingQuantityAcks(50)).toEqual({ reconciled: 1, stillPending: 0 });
      expect(writes.row('a')).toMatchObject({ status: 'confirmed', quantity: 2 });
    });

    it('should not settle a write that a newer one replaced during the read', async () => {
      inpost.add('a').add('b');
      await write(['a', 7], ['b', 8]);
      const settle = writes.settle.bind(writes);
      jest.spyOn(writes, 'settle').mockImplementationOnce(async (outcomes) => {
        await writes.expect('connection-1', [{ offerId: 'a', quantity: 1, quantityBefore: 7 }]);
        return settle(outcomes);
      });
      expect(await adapter.reconcilePendingQuantityAcks(50)).toEqual({ reconciled: 1, stillPending: 1 });
      expect(writes.row('a')).toMatchObject({ status: 'pending', quantity: 1 });
    });

    it('should split more than 100 offers into several calls', async () => {
      const ids = Array.from({ length: 101 }, (_, index) => `offer-${index}`);
      ids.forEach((id) => inpost.add(id));
      const { succeeded } = await write(...ids.map((id): [string, number] => [id, 1]));
      expect(succeeded).toHaveLength(101);
      expect(inpost.callsTo('PATCH').map(({ body }) => (body as unknown[]).length)).toEqual([100, 1]);
      // Four list pages, not 101 single reads.
      expect(inpost.callsTo('GET')).toHaveLength(4);
    });

    it('should read the offers one by one when the list is longer than the batch', async () => {
      Array.from({ length: 200 }, (_, index) => inpost.add(`offer-${index}`));
      await write(['offer-150', 1], ['offer-151', 2]);
      expect(inpost.callsTo('GET').map(({ path }) => path)).toEqual([
        LAST_PAGE,
        '/offers/offer-150',
        '/offers/offer-151',
      ]);
    });

    it('should make no call when nothing waits for a read-back', async () => {
      expect(await adapter.reconcilePendingQuantityAcks(50)).toEqual({ reconciled: 0, stillPending: 0 });
      expect(inpost.calls).toEqual([]);
    });
  });

  describe('stock restore', () => {
    it('should write the given quantity', async () => {
      inpost.add('a', { status: 'SOLDOUT', stock: { quantity: 0, unit: 'UNIT' } }).add('b');
      await adapter.restoreStockOnCancellation([
        { externalOfferId: 'a', quantity: 2 },
        { externalOfferId: 'b', quantity: 6 },
      ]);
      expect(inpost.offer('a').stock).toEqual({ quantity: 2, unit: 'UNIT' });
    });

    it('should restore the others and then report the offer that failed', async () => {
      inpost.add('a').add('b');
      const error = await caught(
        adapter.restoreStockOnCancellation([
          { externalOfferId: 'ghost', quantity: 2 },
          { externalOfferId: 'a', quantity: 6 },
        ]),
      );
      expect(error).toMatchObject({ cause: { refusal: 'offer_not_found' } });
      expect((error as Error).message).toContain('ghost');
      expect(new VonHalskyRetryClassifierAdapter().isNonRetryable(error)).toBe(true);
      expect(inpost.offer('a').stock.quantity).toBe(6);
    });

    it('should stay retryable when a temporary failure is beside a closed offer', async () => {
      inpost.add('closed', { status: 'CLOSED' }).add('a');
      inpost.nextWrite = answer(503);
      const restore = (): Promise<void> =>
        adapter.restoreStockOnCancellation([
          { externalOfferId: 'closed', quantity: 2 },
          { externalOfferId: 'a', quantity: 6 },
        ]);
      const error = await caught(restore());
      expect(new VonHalskyRetryClassifierAdapter().isNonRetryable(error)).toBe(false);
      expect((error as Error).message).toMatch(/2 of 2 .*closed: .*; a: /);

      expect(new VonHalskyRetryClassifierAdapter().isNonRetryable(await caught(restore()))).toBe(true);
      expect(inpost.offer('a').stock.quantity).toBe(6);
    });
  });

  describe('price', () => {
    const price = { amount: '12.50', currency: 'PLN' };

    it('should declare PLN, so that core does not block a price change', () => {
      expect(adapter.getDestinationCurrency()).toBe('PLN');
    });

    it('should send only the price, with the tax rate that the offer has', async () => {
      inpost.add('a', { price: { grossPrice: { amount: 10, currency: 'PLN' }, taxRateInfo: '8%' } });
      await adapter.updateOfferFields({ externalOfferId: 'a', fields: { price } });
      expect(inpost.callsTo('PATCH')).toEqual([
        {
          method: 'PATCH',
          path: '/offers/a',
          body: { price: { grossPrice: { amount: 12.5, currency: 'PLN' }, taxRateInfo: '8%' } },
        },
      ]);
      expect(inpost.offer('a').stock).toEqual({ quantity: 5, unit: 'PAIR' });
    });

    it('should send container deposits back unchanged', async () => {
      const deposits = [{ quantity: 1, depositType: 'PLASTIC_BOTTLE' }];
      inpost.add('a', { price: { grossPrice: { amount: 10, currency: 'PLN' }, taxRateInfo: '23%', deposits } });
      await adapter.updateOfferFields({ externalOfferId: 'a', fields: { price } });
      expect(inpost.offer('a').price).toMatchObject({ deposits });
    });

    it('should not write a price without the tax rate', async () => {
      inpost.add('a', { price: { grossPrice: { amount: 10, currency: 'PLN' } } });
      const error = await caught(adapter.updateOfferFields({ externalOfferId: 'a', fields: { price } }));
      expect(error).toMatchObject({ name: 'VonHalskyUnreadableAnswerException' });
      expect(inpost.callsTo('PATCH')).toEqual([]);
    });

    it.each([
      ['a title', { title: 'New' }, 'title'],
      ['a description', { description: { sections: [] } }, 'description'],
      ['a tax rate', { taxRate: '8' }, 'taxRate'],
      ['a title with a price', { title: 'New', price }, 'title'],
    ])('should refuse %s with a clear message and write nothing', async (_case, fields, named) => {
      inpost.add('a');
      const error = await caught(adapter.updateOfferFields({ externalOfferId: 'a', fields }));
      expect(error).toMatchObject({ refusal: 'field_not_supported' });
      expect((error as Error).message).toContain(`Not supported: ${named}`);
      expect(new VonHalskyRetryClassifierAdapter().isNonRetryable(error)).toBe(true);
      expect(inpost.calls).toEqual([]);
    });

    it.each([
      { amount: '0', currency: 'PLN' },
      { amount: '', currency: 'PLN' },
      { amount: 'abc', currency: 'PLN' },
      { amount: '1.005', currency: 'PLN' },
      { amount: '1000000', currency: 'PLN' },
      { amount: '10', currency: 'EUR' },
    ])('should refuse the price $amount $currency before any call', async (wrong) => {
      const error = await caught(
        adapter.updateOfferFields({ externalOfferId: 'a', fields: { price: wrong } }),
      );
      expect(error).toMatchObject({ refusal: 'price_not_valid' });
      expect(inpost.calls).toEqual([]);
    });

    it.each(['CLOSED', 'REJECTED'])('should report the price of a %s offer as frozen', async (status) => {
      inpost.add('a', { status });
      expect(await adapter.updateOfferFields({ externalOfferId: 'a', fields: { price } })).toEqual({
        frozenFields: [{ field: 'price', currentValue: '10.00' }],
      });
      expect(inpost.callsTo('PATCH')).toEqual([]);
    });

    it('should fail a price for an offer that does not exist', async () => {
      const error = await caught(adapter.updateOfferFields({ externalOfferId: 'ghost', fields: { price } }));
      expect(error).toMatchObject({ refusal: 'offer_not_found' });
    });

    it('should confirm a single price from the answer of InPost', async () => {
      inpost.add('a');
      await adapter.updateOfferFields({ externalOfferId: 'a', fields: { price } });
      expect(priceWrites.row('a')).toMatchObject({ status: 'confirmed', amountMinor: 1250, amountBeforeMinor: 1000 });
    });
  });

  describe('batch price (#4764)', () => {
    const item = (externalOfferId: string, amount: string): {
      externalOfferId: string;
      price: { amount: string; currency: string };
      idempotencyKey: string;
    } => ({ externalOfferId, price: { amount, currency: 'PLN' }, idempotencyKey: `key-${externalOfferId}` });

    const writePrices = (
      ...items: Array<[string, string]>
    ): ReturnType<typeof adapter.updateOfferPricesBatch> =>
      adapter.updateOfferPricesBatch({ items: items.map(([id, amount]) => item(id, amount)) });

    it('should declare the batch price write', () => {
      expect(isOfferPriceBatchUpdater(adapter)).toBe(true);
    });

    it('should send many prices in one call with the amount only, and keep them pending', async () => {
      ['a', 'b'].forEach((id) => inpost.add(id));

      expect(await writePrices(['a', '12.50'], ['b', '20'])).toEqual({
        succeeded: ['a', 'b'],
        frozen: [],
        failed: [],
      });

      expect(inpost.callsTo('PATCH')).toEqual([
        {
          method: 'PATCH',
          path: '/offers/prices',
          body: [
            { offerId: 'a', price: { amount: 12.5, currency: 'PLN' } },
            { offerId: 'b', price: { amount: 20, currency: 'PLN' } },
          ],
        },
      ]);
      expect(priceWrites.row('a')).toMatchObject({
        status: 'pending',
        amountMinor: 1250,
        commandId: 'price-command-a',
      });
    });

    it('should confirm a written price and fail a lost one, although InPost reports success', async () => {
      ['a', 'b'].forEach((id) => inpost.add(id));
      inpost.ignored.add('b');
      await writePrices(['a', '12.50'], ['b', '30']);
      priceWrites.age(VONHALSKY_READ_LAG_MS);

      expect(await adapter.reconcilePendingQuantityAcks(50)).toEqual({ reconciled: 2, stillPending: 0 });

      expect(priceWrites.row('a')).toMatchObject({ status: 'confirmed', amountReadMinor: 1250 });
      expect(priceWrites.row('b')).toMatchObject({ status: 'failed', amountReadMinor: 1000 });
      expect(priceWrites.row('b')?.reason).toContain('did not apply it');
    });

    it('should wait for a price that InPost may still show late', async () => {
      inpost.add('a');
      inpost.ignored.add('a');
      await writePrices(['a', '12.50']);

      expect(await adapter.reconcilePendingQuantityAcks(50)).toEqual({ reconciled: 0, stillPending: 1 });
      expect(priceWrites.row('a')).toMatchObject({ status: 'pending' });
    });

    it('should never write a price to a closed or rejected offer', async () => {
      inpost.add('closed', { status: 'CLOSED' }).add('rejected', { status: 'REJECTED' }).add('live');

      const result = await writePrices(['closed', '5'], ['rejected', '6'], ['live', '7']);

      expect(result.frozen).toEqual([
        { externalOfferId: 'closed', currentValue: '10.00' },
        { externalOfferId: 'rejected', currentValue: '10.00' },
      ]);
      expect(result.succeeded).toEqual(['live']);
      expect(inpost.callsTo('PATCH')).toEqual([
        { method: 'PATCH', path: '/offers/prices', body: [{ offerId: 'live', price: { amount: 7, currency: 'PLN' } }] },
      ]);
    });

    it('should fail an invalid price or a missing offer and still send the others', async () => {
      inpost.add('a');

      const result = await writePrices(['a', '7'], ['ghost', '8'], ['a2', '1.005']);

      expect(result.succeeded).toEqual(['a']);
      expect(result.failed.map(({ externalOfferId, errorCode }) => [externalOfferId, errorCode])).toEqual([
        ['a2', 'price_not_valid'],
        ['ghost', 'offer_not_found'],
      ]);
    });

    it('should send the prices one by one when InPost refuses the batch call', async () => {
      ['a', 'b'].forEach((id) => inpost.add(id));
      inpost.invalid.add('b');

      const result = await writePrices(['a', '12.50'], ['b', '30']);

      expect(result.succeeded).toEqual(['a']);
      expect(result.failed.map(({ externalOfferId }) => externalOfferId)).toEqual(['b']);
      expect(inpost.callsTo('PATCH').map(({ path }) => path)).toEqual([
        '/offers/prices',
        '/offers/a',
        '/offers/b',
      ]);
      expect(priceWrites.row('a')).toMatchObject({ status: 'confirmed' });
      expect(priceWrites.row('b')).toMatchObject({ status: 'failed' });
    });

    it('should let a newer price replace an older one that is still pending', async () => {
      inpost.add('a');
      await writePrices(['a', '12.50']);
      const older = priceWrites.row('a');
      await writePrices(['a', '13']);

      expect(priceWrites.row('a')).toMatchObject({ amountMinor: 1300, version: (older?.version ?? 0) + 1 });
    });
  });

  describe('status', () => {
    it('should return the live price and quantity with the status', async () => {
      inpost.add('a', { status: 'SOLDOUT', stock: { quantity: 0, unit: 'UNIT' } });
      expect(await adapter.getOfferStatus('a')).toEqual({
        publicationStatus: 'inactive',
        validationErrors: [],
        commercial: { price: { amount: '10.00', currency: 'PLN' }, availableQuantity: 0 },
      });
    });

    it('should report an unknown price and quantity as null, never as zero', async () => {
      inpost.add('a', { stock: {} as { quantity: number }, price: {} });
      expect((await adapter.getOfferStatus('a')).commercial).toEqual({ price: null, availableQuantity: null });
    });

    it('should tell core that an offer does not exist', async () => {
      expect(await caught(adapter.getOfferStatus('ghost'))).toBeInstanceOf(OfferNotFoundOnMarketplaceException);
    });

    it('should serve a status sync from the list', async () => {
      ['a', 'b', 'c', 'd'].forEach((id) => inpost.add(id));
      for (const id of ['a', 'b', 'c', 'd']) await adapter.getOfferStatus(id);
      expect(inpost.callsTo('GET').map(({ path }) => path)).toEqual(['/offers/a', LAST_PAGE]);
    });

    it('should read each offer by itself when the list is long', async () => {
      Array.from({ length: 301 }, (_, index) => inpost.add(`offer-${index}`));
      for (const id of ['offer-1', 'offer-2', 'offer-3']) await adapter.getOfferStatus(id);
      expect(inpost.callsTo('GET').map(({ path }) => path)).toEqual([
        '/offers/offer-1',
        LAST_PAGE,
        '/offers/offer-2',
        '/offers/offer-3',
      ]);
    });
  });

  it('should leave a throttled single write to a job retry and trace it', async () => {
    inpost.add('a');
    inpost.nextWrite = answer(429, undefined, { 'Retry-After': '7' });
    const error = await caught(adapter.updateOfferQuantity({ offerId: 'a', quantity: 3 }));
    expect(new VonHalskyRetryClassifierAdapter().getRetryDeferral(error)).toMatchObject({ delaySeconds: 7 });
    expect(writes.row('a')).toMatchObject({ status: 'failed' });
  });
});
