/**
 * Which connection a flow picks (#4671)
 *
 * What an install does before sales spaces existed, with several shops, carriers and
 * invoicing programs connected at once. Written against the code before the
 * change, so an existing user keeps exactly this behaviour with one sales space.
 *
 * @module apps/api/test/integration
 */
import {
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  type IFulfillmentRoutingService,
} from '@openlinker/core/mappings';
import { RETURN_CUSTODY_SERVICE_TOKEN, type IReturnCustodyService } from '@openlinker/core/returns';
import {
  ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
  type IOrderProvisioningResumeService,
} from '@openlinker/core/orders';
import { JOB_ENQUEUE_TOKEN, type JobEnqueuePort } from '@openlinker/core/sync';
import {
  SALES_DOCUMENT_RULES_SERVICE_TOKEN,
  type ISalesDocumentRulesService,
} from '@openlinker/core/sales-documents';
import {
  CONNECTION_SERVICE_TOKEN,
  type IConnectionService,
} from '../../src/integrations/application/interfaces/connection.service.interface';
import { installConnectedAccounts, type ConnectedAccounts } from './helpers/connected-accounts.helper';
import type { IntegrationTestHarness } from './setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';

/** The error that keeps the order's job on its retry ladder. */
const NO_SHOP = 'No OrderProcessorManager destinations available';
const RETURN_ID = 'ol_return_choice';
const LINE_ID = '33333333-3333-4333-8333-333333333333';

describe('Which connection a flow picks', () => {
  let harness: IntegrationTestHarness;
  let accounts: ConnectedAccounts;
  let routing: IFulfillmentRoutingService;
  let documents: ISalesDocumentRulesService;

  beforeAll(async () => {
    harness = await getTestHarness();
    accounts = installConnectedAccounts(harness);
    routing = harness.getApp().get<IFulfillmentRoutingService>(FULFILLMENT_ROUTING_SERVICE_TOKEN);
    documents = harness.getApp().get<ISalesDocumentRulesService>(SALES_DOCUMENT_RULES_SERVICE_TOKEN);
  });
  afterEach(async () => {
    await resetTestHarness();
  });
  afterAll(async () => {
    await teardownTestHarness();
  });

  describe('an order', () => {
    it('should go to every shop when the account names none', async () => {
      const allegro = await accounts.add('channel', 'Allegro');
      await accounts.add('shop', 'Shop 1');
      await accounts.add('shop', 'Shop 2');
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1', 'Shop 2']);
      expect(await accounts.routingReason()).toBeNull();
    });

    it('should not be created twice when it is read again', async () => {
      const allegro = await accounts.add('channel', 'Allegro');
      await accounts.add('shop', 'Shop 1');
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1']);
      expect(await accounts.placeOrder(allegro)).toEqual([]);
    });

    it('should go to the only shop when the account names it', async () => {
      const shop = await accounts.add('shop', 'Shop 1');
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: shop.id },
      });
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1']);
    });

    it.each([
      ['an empty choice', { masterCatalogConnectionId: '' }],
      ['no catalogue', { catalogueMode: 'none' }],
    ])('should still go to every shop with %s', async (_name, config) => {
      const allegro = await accounts.add('channel', 'Allegro', { config });
      await accounts.add('shop', 'Shop 1');
      await accounts.add('shop', 'Shop 2');
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1', 'Shop 2']);
    });

    it('should go to the shops when the source of products takes no orders', async () => {
      const catalogue = await accounts.add('channel', 'Amazon', {
        enabledCapabilities: ['ProductMaster'],
      });
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: catalogue.id },
      });
      await accounts.add('shop', 'Shop 1');
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1']);
    });

    it('should be copied from a shop to the shop it names as its source of products', async () => {
      const main = await accounts.add('shop', 'Main');
      const second = await accounts.add('shop', 'Second', {
        config: { masterCatalogConnectionId: main.id },
      });
      expect(await accounts.placeOrder(second)).toEqual(['Main']);
    });

    it('should stay where it is when nothing else takes orders', async () => {
      const shop = await accounts.add('shop', 'Shop 1');
      expect(await accounts.placeOrder(shop)).toEqual([]);
      expect(await accounts.routingReason()).toBe('no-destination-configured');
    });

    it('should wait when the only shop is switched off', async () => {
      const allegro = await accounts.add('channel', 'Allegro');
      await accounts.add('shop', 'Shop 1', { status: 'disabled' });
      await expect(accounts.placeOrder(allegro)).rejects.toThrow(NO_SHOP);
      expect(await accounts.routingReason()).toBe('no-active-destination');
    });

    // An update must take no orders away: these accounts look the way 0.25 left them.
    it('should still reach the other shop and the program after an update', async () => {
      const shop = await accounts.add('shop', 'Shop 1');
      await accounts.add('shop', 'Shop 2');
      await accounts.add('program', 'Subiekt');
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: shop.id },
      });
      expect((await accounts.placeOrder(allegro)).sort()).toEqual(['Shop 1', 'Shop 2', 'Subiekt']);
      expect(await accounts.routingReason()).toBeNull();
    });

    it('should still be copied to the other shop after an update when a shop sells', async () => {
      const shop = await accounts.add('shop', 'Shop 1');
      await accounts.add('shop', 'Shop 2');
      expect(await accounts.placeOrder(shop)).toEqual(['Shop 2']);
    });

    it('should still go to the working shop after an update when the source of products is off', async () => {
      const shop = await accounts.add('shop', 'Shop 1', { status: 'disabled' });
      await accounts.add('shop', 'Shop 2');
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: shop.id },
      });
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 2']);
    });

    // One order, one shop (ADR-093): only for an account that asked for it.
    it('should go only to the shop the account names', async () => {
      const shop = await accounts.add('shop', 'Shop 1');
      await accounts.add('shop', 'Shop 2');
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: shop.id, orderDestination: 'one-shop' },
      });
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1']);
      expect(await accounts.routingReason()).toBeNull();
    });

    it('should not reach a program that only issues documents', async () => {
      const shop = await accounts.add('shop', 'Shop 1');
      await accounts.add('program', 'Subiekt');
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: shop.id, orderDestination: 'one-shop' },
      });
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1']);
    });

    it('should stay in the shop it was placed in', async () => {
      const shop = await accounts.add('shop', 'Shop 1', { config: { orderDestination: 'one-shop' } });
      await accounts.add('shop', 'Shop 2');
      expect(await accounts.placeOrder(shop)).toEqual([]);
      expect(await accounts.routingReason()).toBe('kept-in-source-shop');
    });

    it('should wait for the named shop when it is switched off', async () => {
      const shop = await accounts.add('shop', 'Shop 1', { status: 'disabled' });
      await accounts.add('shop', 'Shop 2');
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: shop.id, orderDestination: 'one-shop' },
      });
      const db = harness.getDataSource();
      const resume = harness
        .getApp()
        .get<IOrderProvisioningResumeService>(ORDER_PROVISIONING_RESUME_SERVICE_TOKEN, { strict: false });
      const enqueue = jest.spyOn(
        harness.getApp().get<JobEnqueuePort>(JOB_ENQUEUE_TOKEN, { strict: false }),
        'enqueueJob'
      );
      const resumed = async (): Promise<number> => {
        await resume.resumeOrdersAwaitingShop();
        return enqueue.mock.calls.length;
      };
      expect(await accounts.placeOrder(allegro)).toEqual([]);
      expect(await accounts.routingReason()).toBe('chosen-shop-unavailable');
      await db.query(
        `INSERT INTO identifier_mappings ("entityType", "internalId", "externalId", "platformType", "connectionId")
         VALUES ('Order', 'ol_order_1', 'ext-1', $1, $2)`,
        [allegro.platformType, allegro.id]
      );
      expect(await resumed()).toBe(0);
      await db.query(`UPDATE connections SET status = 'active' WHERE id = $1`, [shop.id]);
      expect(await resumed()).toBe(1);
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1']);
      expect(await accounts.routingReason()).toBeNull();
    });

    it('should go nowhere when "no shop" was chosen for the account', async () => {
      await accounts.add('shop', 'Shop 1');
      const allegro = await accounts.add('channel', 'Allegro', { config: { orderDestination: 'none' } });
      expect(await accounts.placeOrder(allegro)).toEqual([]);
      expect(await accounts.routingReason()).toBe('account-without-shop');
    });

    it('should not be placed again after the account names another shop', async () => {
      const [first, second] = [await accounts.add('shop', 'Shop 1'), await accounts.add('shop', 'Shop 2')];
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: first.id, orderDestination: 'one-shop' },
      });
      const db = harness.getDataSource();
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1']);
      await db.query(`UPDATE connections SET config = $1 WHERE id = $2`, [
        { masterCatalogConnectionId: second.id, orderDestination: 'one-shop' },
        allegro.id,
      ]);
      expect(await accounts.placeOrder(allegro)).toEqual([]);
      await db.query(`UPDATE connections SET status = 'disabled' WHERE id = $1`, [first.id]);
      await expect(accounts.placeOrder(allegro)).rejects.toThrow(NO_SHOP);
      expect(await accounts.placeOrder(allegro, 'ol_order_2')).toEqual(['Shop 2']);
    });

    it.each([
      ['the choice is cleared', `UPDATE connections SET config = '{}' WHERE name = 'Allegro'`],
      [
        'its shop stops taking orders',
        `UPDATE connections SET "enabledCapabilities" = '["ProductMaster"]' WHERE name = 'Shop 1'`,
      ],
    ])('should not be placed again after %s', async (_when, change) => {
      const shop = await accounts.add('shop', 'Shop 1');
      await accounts.add('shop', 'Shop 2');
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: shop.id, orderDestination: 'one-shop' },
      });
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1']);
      await harness.getDataSource().query(change);
      expect(await accounts.placeOrder(allegro)).toEqual([]);
      expect((await accounts.placeOrder(allegro, 'ol_order_2')).includes('Shop 2')).toBe(true);
    });

    it('should still reach a second shop later when nothing was chosen', async () => {
      await accounts.add('shop', 'Shop 1');
      const allegro = await accounts.add('channel', 'Allegro');
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1']);
      await accounts.add('shop', 'Shop 2');
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 2']);
    });

    it('should drop the failed entry of a shop that no longer gets the order', async () => {
      const [first, second] = [await accounts.add('shop', 'Shop 1'), await accounts.add('shop', 'Shop 2')];
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: first.id, orderDestination: 'one-shop' },
      });
      const db = harness.getDataSource();
      await accounts.placeOrder(allegro);
      const entry = (id: string, status: string): object => ({ destinationConnectionId: id, status });
      await db.query(`UPDATE order_records SET "syncStatus" = $1`, [
        JSON.stringify([entry(first.id, 'synced'), entry(second.id, 'failed')]),
      ]);
      await accounts.placeOrder(allegro);
      const [{ syncStatus }] = await db.query<{ syncStatus: object[] }[]>(`SELECT "syncStatus" FROM order_records`);
      expect(syncStatus).toEqual([entry(first.id, 'synced')]);
    });
  });

  describe('a new account', () => {
    const connect = async (): Promise<unknown> => {
      const service = harness.getApp().get<IConnectionService>(CONNECTION_SERVICE_TOKEN);
      const created = await service.create({ name: 'Allegro', platformType: 'test-channel', config: {} });
      return created.config['masterCatalogConnectionId'];
    };

    it('should take products from the only shop', async () => {
      const shop = await accounts.add('shop', 'Shop 1');
      expect(await connect()).toBe(shop.id);
    });

    it('should wait for a choice between two shops', async () => {
      await accounts.add('shop', 'Shop 1');
      await accounts.add('shop', 'Shop 2');
      expect(await connect()).toBeUndefined();
    });
  });

  describe('a document', () => {
    it('should be issued by the default of the country, whatever account sold', async () => {
      const issuer = await accounts.add('issuer', 'inFakt');
      await accounts.add('issuer', 'KSeF');
      await documents.upsertCountryDefault({ country: 'PL', documentKind: 'invoice', connectionId: issuer.id });
      const [first, second] = [await accounts.add('channel', 'A 1'), await accounts.add('channel', 'A 2')];
      expect(await accounts.payOrder(first, 'ol_order_1')).toMatchObject({ kind: 'none' });
      expect(await accounts.payOrder(second, 'ol_order_2')).toMatchObject({ kind: 'none' });
      expect(await accounts.issuers()).toEqual(['inFakt', 'inFakt']);
    });

    it('should be held when nothing is set up for the country', async () => {
      await accounts.add('issuer', 'inFakt');
      const allegro = await accounts.add('channel', 'Allegro');
      expect(await accounts.payOrder(allegro)).toMatchObject({
        kind: 'blocked',
        block: { reason: 'unresolved-routing', unresolvedReason: 'no-configuration-for-country' },
      });
      expect(await accounts.issuers()).toEqual([]);
    });
  });

  it('should offer every carrier to an account', async () => {
    const allegro = await accounts.add('channel', 'Allegro');
    const carriers = [await accounts.add('carrier', 'InPost'), await accounts.add('carrier', 'DPD')];
    const offered = await routing.getCandidateProcessors(allegro.id);
    expect(
      offered.filter((c) => c.processorKind === 'ol_managed_carrier').map((c) => c.processorConnectionId).sort()
    ).toEqual(carriers.map(({ id }) => id).sort());
  });

  describe('a return', () => {
    const restockTarget = async (sourceConnectionId: string): Promise<unknown> => {
      const db = harness.getDataSource();
      await db.query(
        `INSERT INTO "returns" ("id", "sourceConnectionId", "externalReturnId", "origin") VALUES ($1, $2, 'ext-1', 'source_ingested')`,
        [RETURN_ID, sourceConnectionId]
      );
      await db.query(
        `INSERT INTO "return_lines" ("id", "returnId", "lineIndex", "reason", "quantityAdvised") VALUES ($1, $2, 0, 'other', 1)`,
        [LINE_ID, RETURN_ID]
      );
      return harness.getApp().get<IReturnCustodyService>(RETURN_CUSTODY_SERVICE_TOKEN).getRestockTarget(LINE_ID);
    };

    it('should be restocked in the only shop', async () => {
      const shop = await accounts.add('shop', 'Shop 1');
      const allegro = await accounts.add('channel', 'Allegro');
      expect(await restockTarget(allegro.id)).toMatchObject({ status: 'resolved', connectionId: shop.id });
    });

    it('should ask when two shops could own an unknown product', async () => {
      await accounts.add('shop', 'Shop 1');
      await accounts.add('shop', 'Shop 2');
      const allegro = await accounts.add('channel', 'Allegro');
      expect(await restockTarget(allegro.id)).toEqual({
        status: 'ambiguous-inventory-master',
        candidateCount: 2,
      });
    });
  });
});
