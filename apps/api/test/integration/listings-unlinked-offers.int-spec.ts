/**
 * Offers Without A Product Integration Test (#4749)
 *
 * Real Postgres and HTTP. What only this tier proves: the array upsert and its
 * "a failed read erases nothing" rule, that a link made ANYWHERE takes an offer off
 * the list (the read joins `identifier_mappings`), and that an offer read before its
 * product was imported gets the product from OpenLinker's own data.
 *
 * @module apps/api/test/integration
 */
import {
  OFFER_MAPPING_SYNC_SERVICE_TOKEN,
  UNLINKED_OFFER_REPOSITORY_TOKEN,
  type IOfferMappingSyncService,
  type RecordUnlinkedOfferInput,
} from '@openlinker/core/listings';
import {
  ORDER_RECORD_SERVICE_TOKEN,
  type IncomingOrder,
  type IOrderRecordService,
} from '@openlinker/core/orders';
import {
  getTestHarness,
  resetTestHarness,
  teardownTestHarness,
  type IntegrationTestHarness,
} from './setup';
import { createTestConnection } from './helpers/test-connection.helper';
import { loginAsAdmin, loginAsViewer } from './helpers/test-auth.helper';

const EAN = '5901234123457';

/** The part of the store this spec drives; the port itself belongs to `listings`. */
interface OfferStore {
  record(
    connectionId: string,
    offers: readonly RecordUnlinkedOfferInput[],
    seenAt: Date
  ): Promise<void>;
  findOne(connectionId: string, externalOfferId: string): Promise<unknown>;
  removeNotSeenSince(connectionId: string, before: Date): Promise<number>;
}

const offer = (
  externalOfferId: string,
  overrides: Partial<RecordUnlinkedOfferInput> = {}
): RecordUnlinkedOfferInput => ({
  externalOfferId,
  name: `Offer ${externalOfferId}`,
  externalRef: null,
  sku: null,
  ean: null,
  gtin: null,
  publicationStatus: 'active',
  reason: 'no_match',
  ...overrides,
});

describe('Offers without a product (#4749)', () => {
  let harness: IntegrationTestHarness;
  let repository: OfferStore;
  let token: string;
  let connectionId: string;

  beforeAll(async () => {
    harness = await getTestHarness();
    repository = harness
      .getApp()
      .get<OfferStore>(UNLINKED_OFFER_REPOSITORY_TOKEN, { strict: false });
  });

  beforeEach(async () => {
    token = await loginAsAdmin(harness.getHttp(), harness.getDataSource());
    connectionId = (
      await createTestConnection(harness.getDataSource(), {
        platformType: 'allegro',
        name: 'Allegro',
        adapterKey: 'allegro.publicapi.v1',
      })
    ).id;
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  const list = (query = '') =>
    harness
      .getHttp()
      .get(`/v1/listings/unlinked-offers${query}`)
      .set({ Authorization: `Bearer ${token}` });
  const link = (externalOfferId: string, variantId: string, bearer = token) =>
    harness
      .getHttp()
      .post(`/v1/listings/connections/${connectionId}/unlinked-offers/${externalOfferId}/link`)
      .set({ Authorization: `Bearer ${bearer}` })
      .send({ variantId });
  const ids = (body: { items: Array<{ externalOfferId: string }> }) =>
    body.items.map((item) => item.externalOfferId).sort();

  async function importProduct(variantId: string, sku: string): Promise<void> {
    const productId = `${variantId}_product`;
    await harness
      .getDataSource()
      .query(`INSERT INTO products (id, name, sku) VALUES ($1, $2, $3)`, [
        productId,
        productId,
        sku,
      ]);
    await harness
      .getDataSource()
      .query(
        `INSERT INTO product_variants (id, "productId", sku, attributes) VALUES ($1, $2, $3, '{}')`,
        [variantId, productId, sku]
      );
  }

  it('should keep one row per offer and never erase what an earlier scan read', async () => {
    const first = new Date('2026-12-01T10:00:00Z');
    const second = new Date('2026-12-02T10:00:00Z');
    await repository.record(connectionId, [offer('1', { externalRef: 'SKU-1', ean: EAN })], first);
    await repository.record(
      connectionId,
      [
        offer('1', {
          name: null,
          externalRef: 'SKU-1',
          publicationStatus: null,
          reason: 'details_not_read',
        }),
      ],
      second
    );

    await expect(repository.findOne(connectionId, '1')).resolves.toMatchObject({
      name: 'Offer 1',
      ean: EAN,
      publicationStatus: 'active',
      reason: 'no_match',
      firstSeenAt: first,
      lastSeenAt: second,
    });
  });

  it('should hide ended offers, and an offer that was linked in another way', async () => {
    await repository.record(
      connectionId,
      [offer('live'), offer('ended', { publicationStatus: 'ended' }), offer('linked')],
      new Date()
    );
    await harness.getDataSource().query(
      `INSERT INTO identifier_mappings
         ("entityType", "internalId", "externalId", "platformType", "connectionId")
       VALUES ('Offer', 'ol_variant_x', 'linked', 'allegro', $1)`,
      [connectionId]
    );

    const response = await list().expect(200);
    expect(ids(response.body)).toEqual(['live']);
    expect(response.body.total).toBe(1);
    expect(ids((await list('?includeEnded=true').expect(200)).body)).toEqual(['ended', 'live']);
    await harness
      .getHttp()
      .get('/v1/listings/unlinked-offers/count')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200, { total: 1 });
  });

  it('should filter by reason, channel and text', async () => {
    await repository.record(
      connectionId,
      [
        offer('a', { externalRef: 'RED_1' }),
        offer('b', { externalRef: 'REDX1', reason: 'ambiguous_sku' }),
      ],
      new Date()
    );

    expect(ids((await list('?reason=ambiguous_sku').expect(200)).body)).toEqual(['b']);
    // `_` is a character of the SKU here, not a wildcard.
    expect(ids((await list('?search=red_1').expect(200)).body)).toEqual(['a']);
    expect(
      ids(
        (await list('?connectionId=11111111-1111-4111-8111-111111111111').expect(200)).body
      )
    ).toEqual([]);
    await list('?reason=nonsense').expect(400);
  });

  it('should leave out a connection that works without a catalogue, and an archived one', async () => {
    await repository.record(connectionId, [offer('1')], new Date());
    const dataSource = harness.getDataSource();

    await dataSource.query(
      `UPDATE connections SET config = '{"catalogueMode":"none"}' WHERE id = $1`,
      [connectionId]
    );
    expect((await list().expect(200)).body.total).toBe(0);

    await dataSource.query(`UPDATE connections SET config = '{}', status = 'archived' WHERE id = $1`, [
      connectionId,
    ]);
    expect((await list().expect(200)).body.total).toBe(0);
  });

  it('should give an offer its product after the import, and leave a double match alone', async () => {
    const sync = harness
      .getApp()
      .get<IOfferMappingSyncService>(OFFER_MAPPING_SYNC_SERVICE_TOKEN, { strict: false });
    await repository.record(
      connectionId,
      [offer('one', { externalRef: 'SKU-ONE' }), offer('two', { externalRef: 'SKU-TWO' })],
      new Date()
    );
    await expect(sync.relink(connectionId)).resolves.toEqual({ checked: 2, linkedOfferIds: [] });

    await importProduct('ol_variant_one', 'SKU-ONE');
    await importProduct('ol_variant_two_a', 'SKU-TWO');
    await importProduct('ol_variant_two_b', 'SKU-TWO');

    await expect(sync.relink(connectionId)).resolves.toEqual({
      checked: 2,
      linkedOfferIds: ['one'],
    });
    const { body } = await list().expect(200);
    expect(body.items).toEqual([
      expect.objectContaining({ externalOfferId: 'two', reason: 'ambiguous_sku' }),
    ]);
  });

  it('should wait until every product catalogue was imported once', async () => {
    const dataSource = harness.getDataSource();
    const master = await createTestConnection(dataSource, {
      platformType: 'prestashop',
      name: 'Shop',
      adapterKey: 'prestashop.webservice.v1',
      enabledCapabilities: ['ProductMaster'],
    });
    const sync = harness
      .getApp()
      .get<IOfferMappingSyncService>(OFFER_MAPPING_SYNC_SERVICE_TOKEN, { strict: false });
    await repository.record(connectionId, [offer('one', { externalRef: 'SKU-ONE' })], new Date());
    await importProduct('ol_variant_one', 'SKU-ONE');

    await expect(sync.relink(connectionId)).resolves.toEqual({ checked: 1, linkedOfferIds: [] });
    expect((await list().expect(200)).body.items[0].reason).toBe('import_running');

    await dataSource.query(
      `INSERT INTO connection_cursors ("connectionId", "cursorKey", "value") VALUES ($1, $2, $3)`,
      [
        master.id,
        `master.product.firstImportedAt:connection:${master.id}`,
        new Date().toISOString(),
      ]
    );
    await expect(sync.relink(connectionId)).resolves.toEqual({
      checked: 1,
      linkedOfferIds: ['one'],
    });
  });

  it('should page through more stored offers than one try reads at once', async () => {
    await repository.record(
      connectionId,
      Array.from({ length: 501 }, (_, index) => offer(`o-${index}`, { externalRef: `S-${index}` })),
      new Date()
    );
    await importProduct('ol_variant_last', 'S-500');
    await importProduct('ol_variant_first', 'S-0');

    const result = await harness
      .getApp()
      .get<IOfferMappingSyncService>(OFFER_MAPPING_SYNC_SERVICE_TOKEN, { strict: false })
      .relink(connectionId);

    expect(result.checked).toBe(501);
    expect([...result.linkedOfferIds].sort()).toEqual(['o-0', 'o-500']);
  });

  it('should drop only the offers a complete scan did not see', async () => {
    await repository.record(connectionId, [offer('old')], new Date('2026-12-01T10:00:00Z'));
    await repository.record(connectionId, [offer('new')], new Date('2026-12-03T10:00:00Z'));

    await expect(
      repository.removeNotSeenSince(connectionId, new Date('2026-12-02T00:00:00Z'))
    ).resolves.toBe(1);
    expect(ids((await list().expect(200)).body)).toEqual(['new']);
  });

  it('should link by hand, start the waiting order again and refuse a second product', async () => {
    await importProduct('ol_variant_a', 'A');
    await importProduct('ol_variant_b', 'B');
    await repository.record(connectionId, [offer('off-1')], new Date());
    const records = harness
      .getApp()
      .get<IOrderRecordService>(ORDER_RECORD_SERVICE_TOKEN, { strict: false });
    const orderId = 'ol_order_waits_for_offer';
    await records.persistIncomingSnapshot(
      {
        externalOrderId: 'ext-1',
        status: 'BOUGHT',
        items: [
          {
            id: 'line-1',
            productRef: { type: 'offer', externalId: 'off-1' },
            quantity: 1,
            price: 10,
            name: 'T-shirt',
          },
        ],
        totals: { subtotal: 10, tax: 0, shipping: 0, total: 10, currency: 'PLN' },
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      } as IncomingOrder,
      orderId,
      null,
      connectionId,
      'evt-1'
    );
    await records.markItemResolutionFailure(orderId, {
      status: 'awaiting_mapping',
      reason: 'no mapping off-1',
    });
    await harness.getDataSource().query(
      `INSERT INTO identifier_mappings
         ("entityType", "internalId", "externalId", "platformType", "connectionId")
       VALUES ('Order', $1, 'ext-1', 'allegro', $2)`,
      [orderId, connectionId]
    );

    const linked = await link('off-1', 'ol_variant_a').expect(200);
    expect(linked.body).toEqual({ ordersEnqueued: 1 });
    expect((await list().expect(200)).body.total).toBe(0);

    await link('off-1', 'ol_variant_a').expect(200);
    const refused = await link('off-1', 'ol_variant_b').expect(409);
    expect(refused.body.code).toBe('UNLINKED_OFFER_ALREADY_LINKED');
  });

  it('should refuse an unknown offer, an unknown product and a viewer', async () => {
    await importProduct('ol_variant_a', 'A');
    await repository.record(connectionId, [offer('off-1')], new Date());

    expect((await link('typed-by-hand', 'ol_variant_a').expect(404)).body.code).toBe(
      'UNLINKED_OFFER_NOT_FOUND'
    );
    expect((await link('off-1', 'ol_variant_gone').expect(400)).body.code).toBe(
      'UNLINKED_OFFER_VARIANT_NOT_FOUND'
    );
    const viewer = await loginAsViewer(harness.getHttp(), harness.getDataSource());
    await link('off-1', 'ol_variant_a', viewer).expect(403);
    await harness
      .getHttp()
      .get('/v1/listings/unlinked-offers')
      .set({ Authorization: `Bearer ${viewer}` })
      .expect(200);
  });
});
