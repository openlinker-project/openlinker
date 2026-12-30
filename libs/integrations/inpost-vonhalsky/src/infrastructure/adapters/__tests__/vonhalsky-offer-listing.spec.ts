/**
 * InPost Von Halsky listing - unit tests
 *
 * Runs through the plugin against a fake InPost that behaves as Stage did, so
 * the wiring, the login and the real HTTP client are part of every case.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import {
  isCategoryBrowser,
  isCategoryParametersReader,
  isCategoryPathReader,
  isEanCategoryMatcher,
  isOfferCreator,
  isTaxonomyIdentityProvider,
  OfferCreateRejectedException,
  OfferNotFoundOnMarketplaceException,
  type OfferManagerPort,
  type UpdateOfferFieldsCommand,
} from '@openlinker/core/listings';
import type { AdapterPlugin, HostServices } from '@openlinker/plugin-sdk';

import { FakeInPostListing } from '../../../__tests__/fake-inpost-listing';
import { InMemoryListingAttemptRepository } from '../../../__tests__/in-memory-listing-attempt.repository';
import { InMemoryStockWriteRepository } from '../../../__tests__/in-memory-stock-write.repository';
import { createCommand, DESCRIPTION, EAN, VARIANT_ID } from '../../../__tests__/vonhalsky-listing.fixture';
import {
  answer,
  caught,
  connectionFixture,
  credentialsResolver,
} from '../../../__tests__/vonhalsky-test.helper';
import { createVonHalskyPlugin } from '../../../vonhalsky-plugin';
import type { VonHalskyOfferManagerAdapter } from '../vonhalsky-offer-manager.adapter';
import { VONHALSKY_HIDDEN_OFFER_MS } from '../vonhalsky-offer-lister';

const MINUTE = 60_000;

describe('VonHalskyOfferManagerAdapter: listing', () => {
  let inpost: FakeInPostListing;
  let attempts: InMemoryListingAttemptRepository;
  let plugin: AdapterPlugin;
  let adapter: VonHalskyOfferManagerAdapter;

  function newAdapter(from: AdapterPlugin = plugin): Promise<VonHalskyOfferManagerAdapter> {
    return from.createCapabilityAdapter(connectionFixture(), 'OfferManager', {
      credentialsResolver: credentialsResolver(),
      http: { forConnection: () => inpost.fetch },
    } as unknown as HostServices);
  }

  const newPlugin = (): AdapterPlugin =>
    createVonHalskyPlugin({
      stockWrites: () => new InMemoryStockWriteRepository(),
      listingAttempts: () => attempts,
    });

  beforeEach(async () => {
    inpost = new FakeInPostListing();
    attempts = new InMemoryListingAttemptRepository();
    plugin = newPlugin();
    adapter = await newAdapter();
  });

  const creates = (): number => inpost.callsTo('POST', '/offers').length;
  const refusalOf = async (work: Promise<unknown>): Promise<OfferCreateRejectedException> => {
    const error = await caught(work);
    expect(error).toBeInstanceOf(OfferCreateRejectedException);
    return error as OfferCreateRejectedException;
  };

  it('should declare every part of a listing', () => {
    const port: OfferManagerPort = adapter;
    expect(
      [
        isOfferCreator,
        isCategoryBrowser,
        isCategoryPathReader,
        isCategoryParametersReader,
        isTaxonomyIdentityProvider,
        isEanCategoryMatcher,
      ].map((guard) => guard(port)),
    ).toEqual([true, true, true, true, true, true]);
  });

  it('should keep the category trees of Stage and production apart', async () => {
    const production = await plugin.createCapabilityAdapter<VonHalskyOfferManagerAdapter>(
      connectionFixture({
        config: { ...connectionFixture().config, environment: 'production' },
      }),
      'OfferManager',
      {
        credentialsResolver: credentialsResolver(),
        http: { forConnection: () => inpost.fetch },
      } as unknown as HostServices,
    );
    expect(adapter.getTaxonomyIdentity()).toBe('inpost-vonhalsky:stage');
    expect(production.getTaxonomyIdentity()).toBe('inpost-vonhalsky');
  });

  describe('a new offer', () => {
    it('should create it under the variant id and report it as in review', async () => {
      expect(await adapter.createOffer(createCommand())).toEqual({
        externalOfferId: 'offer-1',
        status: 'validating',
      });
      expect(inpost.offers[0]).toMatchObject({ externalId: VARIANT_ID, product: { ean: EAN } });
    });

    it('should not create anything when the look-up fails', async () => {
      inpost.next.set('GET /offers', answer(400, { errorCode: 'BAD_REQUEST' }));
      await caught(adapter.createOffer(createCommand()));
      expect(creates()).toBe(0);
      expect(attempts.rows.size).toBe(0);
    });

    it('should not create anything when a listed offer cannot be read', async () => {
      inpost.next.set(
        'GET /offers',
        answer(200, { data: [{ offer: { status: 'PUBLISHED' } }], page: { limit: 30, offset: 0, total: 1 } }),
      );
      expect(await caught(adapter.createOffer(createCommand()))).toMatchObject({
        name: 'VonHalskyUnreadableAnswerException',
      });
      expect(creates()).toBe(0);
    });

    it('should report a refusal of InPost with its fields and allow a corrected create', async () => {
      inpost.next.set(
        'POST /offers',
        answer(400, {
          errorCode: 'CONSTRAINT_VIOLATION',
          details: [{ field: 'product.brand', detail: 'nieznana marka' }],
        }),
      );
      const refusal = await refusalOf(adapter.createOffer(createCommand()));
      expect(refusal.errors).toEqual([
        { field: 'product.brand', code: 'CONSTRAINT_VIOLATION', message: 'nieznana marka' },
      ]);
      expect(await adapter.createOffer(createCommand())).toMatchObject({ status: 'validating' });
      expect(inpost.offers).toHaveLength(1);
    });
  });

  describe('a create repeated after a lost answer', () => {
    beforeEach(async () => {
      inpost.loseCreateAnswer = true;
      expect(await caught(adapter.createOffer(createCommand()))).toMatchObject({
        name: 'VonHalskyAmbiguousWriteException',
      });
      adapter = await newAdapter();
    });

    it('should use the offer that InPost made', async () => {
      expect(await adapter.createOffer(createCommand())).toEqual({
        externalOfferId: 'offer-1',
        status: 'validating',
      });
      expect(creates()).toBe(1);
      expect(inpost.offers).toHaveLength(1);
    });

    it('should find it in the events while InPost still hides it', async () => {
      inpost.offers[0].hidden = true;
      expect(await adapter.createOffer(createCommand())).toMatchObject({ externalOfferId: 'offer-1' });
      expect(creates()).toBe(1);
      expect(await adapter.getOfferStatus('offer-1')).toMatchObject({ publicationStatus: 'activating' });
    });

    it('should find it in the list after the events are gone', async () => {
      inpost.events.length = 0;
      expect(await adapter.createOffer(createCommand())).toMatchObject({ externalOfferId: 'offer-1' });
      expect(creates()).toBe(1);
    });

    it('should refuse while InPost shows no trace of a recent attempt', async () => {
      inpost.offers[0].hidden = true;
      inpost.events.length = 0;
      const refusal = await refusalOf(adapter.createOffer(createCommand()));
      expect(refusal.errors).toMatchObject([{ code: 'PREVIOUS_ATTEMPT_UNFINISHED' }]);
      expect(creates()).toBe(1);
    });

    it('should create again when the lost attempt left nothing behind', async () => {
      inpost.offers.length = 0;
      inpost.events.length = 0;
      attempts.age(VONHALSKY_HIDDEN_OFFER_MS + MINUTE);
      expect(await adapter.createOffer(createCommand())).toMatchObject({ status: 'validating' });
      expect(inpost.offers).toHaveLength(1);
    });

    it('should not create when the events cannot be read', async () => {
      inpost.next.set('GET /offers/events', answer(400, { errorCode: 'BAD_REQUEST' }));
      await caught(adapter.createOffer(createCommand()));
      expect(creates()).toBe(1);
    });
  });

  it('should make one offer when two jobs list the same variant at once', async () => {
    const other = await newAdapter(newPlugin());
    const results = await Promise.allSettled([
      adapter.createOffer(createCommand()),
      other.createOffer(createCommand()),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(inpost.offers).toHaveLength(1);
  });

  describe('an offer that already exists', () => {
    it('should use a published one and change nothing', async () => {
      inpost.add('mine', { externalId: VARIANT_ID });
      expect(await adapter.createOffer(createCommand())).toEqual({
        externalOfferId: 'mine',
        status: 'active',
        alreadyExisted: true,
        publicationStatus: 'active',
      });
      expect(inpost.calls.every(({ method }) => method === 'GET')).toBe(true);
    });

    it('should send the correction to an offer that waits for one', async () => {
      inpost.add('mine', {
        externalId: VARIANT_ID,
        status: 'PENDING',
        product: { ean: EAN },
        stock: { quantity: 1, unit: 'PAIR' },
        metadata: { validationErrors: [{ validationCode: 'PRODUCT_DESCRIPTION_NOT_VALID' }] },
      });
      expect(await adapter.createOffer(createCommand())).toEqual({
        externalOfferId: 'mine',
        status: 'validating',
      });
      const [{ body }] = inpost.callsTo('PATCH', '/offers/mine');
      expect(body).toMatchObject({ product: { name: 'Buty do biegania' }, stock: { quantity: 7, unit: 'PAIR' } });
      expect(body).not.toHaveProperty('externalId');
      expect(body).not.toHaveProperty('product.ean');
      expect(creates()).toBe(0);
    });

    it('should change and reopen a closed one', async () => {
      inpost.add('mine', { externalId: VARIANT_ID, status: 'CLOSED', product: { ean: `0${EAN}` } });
      expect(await adapter.createOffer(createCommand())).toEqual({
        externalOfferId: 'mine',
        status: 'validating',
      });
      expect(inpost.calls.filter(({ method }) => method !== 'GET').map(({ method, path }) => [method, path])).toEqual([
        ['PATCH', '/offers/mine'],
        ['POST', '/offers/mine/reopen'],
      ]);
      expect(inpost.offers).toHaveLength(1);
    });

    it('should make a new offer when the closed one sells another EAN', async () => {
      inpost.add('old', { externalId: VARIANT_ID, status: 'CLOSED', product: { ean: '5901234123457' } });
      expect(await adapter.createOffer(createCommand())).toMatchObject({ externalOfferId: 'offer-2' });
      expect(inpost.offers[0].status).toBe('CLOSED');
    });

    it('should make a new offer when InPost rejected the old one', async () => {
      inpost.add('old', { externalId: VARIANT_ID, status: 'REJECTED' });
      expect(await adapter.createOffer(createCommand())).toMatchObject({ externalOfferId: 'offer-2' });
    });

    it('should find it past the first page of the list', async () => {
      Array.from({ length: 65 }, (_, index) => inpost.add(`other-${index}`, { externalId: `SKU-${index}` }));
      inpost.add('mine', { externalId: VARIANT_ID });
      expect(await adapter.createOffer(createCommand())).toMatchObject({ externalOfferId: 'mine' });
    });

    it('should read only the end of the list for the next variant of a batch', async () => {
      Array.from({ length: 65 }, (_, index) => inpost.add(`other-${index}`));
      await adapter.createOffer(createCommand());
      inpost.calls.length = 0;
      const next = await newAdapter();
      await next.createOffer(createCommand({ internalVariantId: VARIANT_ID.replace('0', '9') }));
      expect(inpost.callsTo('GET', '/offers').map(({ query }) => query.get('offset'))).toEqual(['35', '65']);
      expect(inpost.offers).toHaveLength(67);
    });
  });

  describe('the status after a create', () => {
    beforeEach(async () => {
      inpost.hideNewOffers = true;
      await adapter.createOffer(createCommand());
      adapter = await newAdapter();
    });

    it('should be in progress while InPost answers 404', async () => {
      expect(await adapter.getOfferStatus('offer-1')).toEqual({
        publicationStatus: 'activating',
        validationErrors: [],
        commercial: { price: null, availableQuantity: null },
      });
    });

    it('should name the reason when InPost did not make the offer', async () => {
      inpost.commandStatus = 'FAILURE';
      expect(await adapter.getOfferStatus('offer-1')).toMatchObject({
        publicationStatus: 'inactive',
        validationErrors: [
          { code: 'LISTING_FAILED', field: 'product.name', message: 'Nazwa jest niedozwolona' },
        ],
      });
      inpost.hideNewOffers = false;
      expect(await adapter.createOffer(createCommand())).toMatchObject({ externalOfferId: 'offer-2' });
    });

    it('should be "not found" when InPost still hides it after 15 minutes', async () => {
      attempts.age(VONHALSKY_HIDDEN_OFFER_MS + MINUTE);
      expect(await caught(adapter.getOfferStatus('offer-1'))).toBeInstanceOf(
        OfferNotFoundOnMarketplaceException,
      );
    });

    it('should not make a second offer while the first one is hidden', async () => {
      expect(await adapter.createOffer(createCommand())).toEqual({
        externalOfferId: 'offer-1',
        status: 'validating',
      });
      expect(creates()).toBe(1);
    });

    it('should follow the offer once InPost shows it', async () => {
      inpost.reveal();
      inpost.offers[0].status = 'REJECTED';
      inpost.offers[0].metadata = { rejectionReasons: [{ reasonMessage: 'Produkt zabroniony' }] };
      expect(await adapter.getOfferStatus('offer-1')).toMatchObject({
        publicationStatus: 'inactive',
        validationErrors: [{ code: 'REJECTED', message: 'Produkt zabroniony' }],
      });
    });
  });

  it('should show a reopened offer as in progress until InPost processed the reopen', async () => {
    const offer = inpost.add('mine', { externalId: VARIANT_ID, status: 'CLOSED' });
    await adapter.createOffer(createCommand());
    offer.status = 'CLOSED';
    expect(await adapter.getOfferStatus('mine')).toMatchObject({ publicationStatus: 'activating' });
    attempts.age(VONHALSKY_HIDDEN_OFFER_MS + MINUTE);
    expect(await adapter.getOfferStatus('mine')).toMatchObject({ publicationStatus: 'ended' });
  });

  describe('a change of the content', () => {
    const update = (fields: UpdateOfferFieldsCommand['fields']): Promise<unknown> =>
      adapter.updateOfferFields({ externalOfferId: 'mine', fields });
    const text = (...parts: string[]): UpdateOfferFieldsCommand['fields']['description'] => ({
      sections: [{ items: parts.map((content) => ({ type: 'TEXT', content })) }],
    });

    it('should change the title, the description and the tax rate of the open offer in one call', async () => {
      inpost.add('mine', { price: { grossPrice: { amount: 10, currency: 'PLN' }, taxRateInfo: '23%' } });
      await update({ title: ' Nowa nazwa ', description: text(DESCRIPTION, 'Koniec'), taxRate: '8' });
      expect(inpost.calls.filter(({ method }) => method !== 'GET')).toMatchObject([
        {
          method: 'PATCH',
          path: '/offers/mine',
          body: {
            product: { name: 'Nowa nazwa', description: `${DESCRIPTION}

Koniec` },
            price: { grossPrice: { amount: 10, currency: 'PLN' }, taxRateInfo: '8%' },
          },
        },
      ]);
    });

    it.each([
      ['a short description', { description: text('Krótki') }, 'content_not_valid'],
      ['an empty title', { title: ' ' }, 'content_not_valid'],
      ['a long title', { title: 'a'.repeat(151) }, 'content_not_valid'],
      ['an exempt tax rate', { taxRate: 'zw' }, 'tax_rate_not_supported'],
    ])('should refuse %s before any call', async (_case, fields, refusal) => {
      inpost.add('mine');
      expect(await caught(update(fields))).toMatchObject({ refusal });
      expect(inpost.calls).toEqual([]);
    });

    it.each(['CLOSED', 'REJECTED'])('should not change a %s offer', async (status) => {
      inpost.add('mine', { status });
      const price = { amount: '12.00', currency: 'PLN' };
      for (const fields of [{ title: 'Nowa nazwa' }, { taxRate: '8' }, { title: 'Nowa nazwa', price }]) {
        expect(await caught(update(fields))).toMatchObject({
          name: 'VonHalskyOfferWriteRefusedException',
        });
      }
      expect(inpost.callsTo('PATCH', '/offers/mine')).toEqual([]);
    });
  });
});
