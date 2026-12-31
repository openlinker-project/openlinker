/**
 * InPost Von Halsky listing on real Postgres (#4694)
 *
 * Runs the offer creator and the taxonomy sync through the real plugin wiring
 * and the plugin's own table. Only InPost is a fake, reached through
 * `global.fetch`. It behaves as Stage did (#4658): a new offer stays hidden for
 * a while, and nothing stops a second offer with the same `externalId`.
 *
 * The SQL of the table is what a unit test cannot prove: two jobs that claim
 * the same variant at the same time, and a late answer to a replaced attempt.
 *
 * @module apps/api/test/integration
 */
import { randomUUID } from 'crypto';
import { INTEGRATIONS_SERVICE_TOKEN, type IIntegrationsService } from '@openlinker/core/integrations';
import {
  DESTINATION_TAXONOMY_SERVICE_TOKEN,
  isOfferCreator,
  isOfferStatusReader,
  type IDestinationTaxonomyService,
  type OfferCreator,
  type OfferManagerPort,
  type OfferStatusReader,
} from '@openlinker/core/listings';
import { VONHALSKY_PLATFORM_TYPE } from '@openlinker/integrations-inpost-vonhalsky';
import { FakeInPostListing } from '@openlinker/integrations-inpost-vonhalsky/__tests__/fake-inpost-listing';
import {
  createCommand,
  VARIANT_ID,
} from '@openlinker/integrations-inpost-vonhalsky/__tests__/vonhalsky-listing.fixture';
import { ORGANIZATION_ID } from '@openlinker/integrations-inpost-vonhalsky/__tests__/vonhalsky-test.helper';
import { VonHalskyListingAttemptOrmEntity } from '@openlinker/integrations-inpost-vonhalsky/infrastructure/persistence/entities/vonhalsky-listing-attempt.orm-entity';
import { VonHalskyListingAttemptRepository } from '@openlinker/integrations-inpost-vonhalsky/infrastructure/persistence/repositories/vonhalsky-listing-attempt.repository';
import { CreateInpostVonhalskyListingAttempts1968503000000 } from '@openlinker/integrations-inpost-vonhalsky/migrations/1968503000000-create-inpost-vonhalsky-listing-attempts';
import type { DataSource } from 'typeorm';

import { loginAsAdmin } from './helpers/test-auth.helper';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';

const TABLE = 'inpost_vonhalsky_listing_attempts';

describe('InPost Von Halsky listing (#4694)', () => {
  let harness: IntegrationTestHarness;
  let dataSource: DataSource;
  let inpost: FakeInPostListing;
  const originalFetch = global.fetch;

  beforeAll(async () => {
    harness = await getTestHarness();
    dataSource = harness.getDataSource();
  });

  beforeEach(() => {
    inpost = new FakeInPostListing();
    global.fetch = inpost.fetch as unknown as typeof fetch;
  });

  afterEach(async () => {
    global.fetch = originalFetch;
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  function get<T>(token: symbol): T {
    return harness.getApp().get<T>(token, { strict: false });
  }

  async function createConnection(): Promise<string> {
    const token = await loginAsAdmin(harness.getHttp(), dataSource);
    const response = await harness
      .getHttp()
      .post('/v1/connections')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Von Halsky Stage',
        platformType: VONHALSKY_PLATFORM_TYPE,
        config: { environment: 'stage', organizationId: ORGANIZATION_ID },
        credentials: { clientId: 'client-id', clientSecret: 'client-secret' },
      })
      .expect(201);
    return (response.body as { id: string }).id;
  }

  async function offerManager(connectionId: string): Promise<OfferCreator & OfferStatusReader> {
    const adapter = await get<IIntegrationsService>(
      INTEGRATIONS_SERVICE_TOKEN,
    ).getCapabilityAdapter<OfferManagerPort>(connectionId, 'OfferManager');
    if (!isOfferCreator(adapter) || !isOfferStatusReader(adapter)) {
      throw new Error('The adapter cannot create offers');
    }
    return adapter;
  }

  const attempts = (connectionId: string): Promise<VonHalskyListingAttemptOrmEntity[]> =>
    dataSource.getRepository(VonHalskyListingAttemptOrmEntity).find({ where: { connectionId } });

  describe('a create', () => {
    it('should leave one offer after a lost answer, and show it as in progress while InPost hides it', async () => {
      const connectionId = await createConnection();
      const cmd = createCommand({ connectionId });
      inpost.hideNewOffers = true;
      inpost.loseCreateAnswer = true;

      await expect((await offerManager(connectionId)).createOffer(cmd)).rejects.toMatchObject({
        name: 'VonHalskyAmbiguousWriteException',
      });
      expect(await attempts(connectionId)).toMatchObject([{ externalId: VARIANT_ID, offerId: null }]);

      expect(await (await offerManager(connectionId)).createOffer(cmd)).toEqual({
        externalOfferId: 'offer-1',
        status: 'validating',
      });
      expect(inpost.offers).toHaveLength(1);
      expect(await attempts(connectionId)).toMatchObject([{ offerId: 'offer-1' }]);
      expect(await (await offerManager(connectionId)).getOfferStatus('offer-1')).toMatchObject({
        publicationStatus: 'activating',
      });
    });

    it('should make one offer when several jobs list one variant at the same time', async () => {
      const connectionId = await createConnection();
      const adapters = await Promise.all(Array.from({ length: 4 }, () => offerManager(connectionId)));
      const results = await Promise.allSettled(
        adapters.map((adapter) => adapter.createOffer(createCommand({ connectionId }))),
      );
      expect(results.filter(({ status }) => status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
      expect(inpost.offers).toHaveLength(1);
    });
  });

  it('should fill the category tree of Stage with one call and find a category by name', async () => {
    const connectionId = await createConnection();
    inpost.categories = [
      {
        id: 'home',
        name: 'Dom',
        leaf: false,
        children: [{ id: 'clothes', name: 'Odzież', leaf: true, children: [] }],
      },
    ];
    const taxonomy = get<IDestinationTaxonomyService>(DESTINATION_TAXONOMY_SERVICE_TOKEN);

    // Core calls a run complete when it finds nothing more to expand, so that takes a second pass.
    const first = await taxonomy.syncTaxonomy(connectionId, { runStartedAt: null });
    expect(first).toMatchObject({ completed: false, upserted: 2 });
    expect(
      await taxonomy.syncTaxonomy(connectionId, { runStartedAt: first.nextRunStartedAt }),
    ).toMatchObject({ completed: true, removed: 0 });
    expect(inpost.callsTo('GET', '/v1/categories')).toHaveLength(1);
    expect(await taxonomy.browse(connectionId)).toMatchObject([
      { externalId: 'home', taxonomyOwner: 'inpost-vonhalsky:stage' },
    ]);
    expect(await taxonomy.search(connectionId, 'odziez')).toHaveLength(1);
  });

  describe('the table', () => {
    const repository = (): VonHalskyListingAttemptRepository =>
      new VonHalskyListingAttemptRepository(dataSource.getRepository(VonHalskyListingAttemptOrmEntity));

    it('should give a variant to one of many callers', async () => {
      const claim = { connectionId: randomUUID(), externalId: VARIANT_ID, kind: 'create' as const };
      const first = await Promise.all(
        Array.from({ length: 10 }, () => repository().claim({ ...claim, replaces: null })),
      );
      const [winner, ...others] = first.filter((ref) => ref !== null);
      expect(others).toEqual([]);
      expect(winner).toMatchObject({ version: 1 });

      const second = await Promise.all(
        Array.from({ length: 10 }, () => repository().claim({ ...claim, replaces: winner })),
      );
      expect(second.filter((ref) => ref !== null)).toEqual([{ id: winner?.id, version: 2 }]);
    });

    it('should ignore a late answer or release of a replaced attempt', async () => {
      const connectionId = randomUUID();
      const claim = { connectionId, externalId: VARIANT_ID, kind: 'create' as const };
      const old = await repository().claim({ ...claim, replaces: null });
      const current = await repository().claim({ ...claim, kind: 'reopen', replaces: old });
      if (old === null || current === null) throw new Error('Expected two claims');

      await repository().recordAnswer(old, { offerId: 'late', commandId: 'late' });
      await repository().release(old);
      expect(await repository().find(connectionId, VARIANT_ID)).toMatchObject({
        kind: 'reopen',
        version: 2,
        offerId: null,
      });

      await repository().recordAnswer(current, { offerId: 'offer-1', commandId: 'command-1' });
      expect(await repository().findByOffer(connectionId, 'offer-1')).toMatchObject({
        externalId: VARIANT_ID,
        commandId: 'command-1',
      });
      expect(await repository().findByOffer(randomUUID(), 'offer-1')).toBeNull();
      await repository().release(current);
      expect(await repository().find(connectionId, VARIANT_ID)).toBeNull();
    });

    it('should get the same shape from the migration as from the entity', async () => {
      const schema = 'vonhalsky_listing_migration_check';
      const migration = new CreateInpostVonhalskyListingAttempts1968503000000();
      const runner = dataSource.createQueryRunner();
      const shapeOf = async (name: string): Promise<{ columns: unknown[]; indexes: string[] }> => ({
        columns: (await runner.query(
          `SELECT column_name, data_type, is_nullable, column_default
             FROM information_schema.columns
            WHERE table_schema = $1 AND table_name = $2 ORDER BY column_name`,
          [name, TABLE],
        )) as unknown[],
        indexes: (
          (await runner.query(
            `SELECT indexdef FROM pg_indexes
              WHERE schemaname = $1 AND tablename = $2 AND indexname NOT LIKE 'PK_%' ORDER BY indexname`,
            [name, TABLE],
          )) as Array<{ indexdef: string }>
        ).map(({ indexdef }) => indexdef.replace(`${name}.`, '')),
      });
      try {
        await runner.query(`CREATE SCHEMA "${schema}"`);
        await runner.query(`SET search_path TO "${schema}", public`);
        await migration.up(runner);
        const migrated = await shapeOf(schema);
        expect(migrated.columns).toHaveLength(8);
        expect(migrated).toEqual(await shapeOf('public'));
        await migration.down(runner);
        expect(await shapeOf(schema)).toEqual({ columns: [], indexes: [] });
      } finally {
        await runner.query(`SET search_path TO DEFAULT`);
        await runner.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await runner.release();
      }
    });
  });
});
