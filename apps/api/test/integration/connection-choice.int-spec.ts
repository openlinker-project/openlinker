/**
 * Which connection a flow picks (#4671)
 *
 * What an install does before firms existed, with several shops, carriers and
 * invoicing programs connected at once. Written against the code before the
 * change, so an existing user keeps exactly this behaviour with one firm.
 *
 * @module apps/api/test/integration
 */
import { NoOrderDestinationsAvailableException } from '@openlinker/core/orders';
import {
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  type IFulfillmentRoutingService,
} from '@openlinker/core/mappings';
import { RETURN_CUSTODY_SERVICE_TOKEN, type IReturnCustodyService } from '@openlinker/core/returns';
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
      await expect(accounts.placeOrder(allegro)).rejects.toThrow(NoOrderDestinationsAvailableException);
      expect(await accounts.routingReason()).toBe('no-active-destination');
    });

    // The four cases below are the ones #4671 changes on purpose.
    it('[changes] should go to both shops although the account names one', async () => {
      const shop = await accounts.add('shop', 'Shop 1');
      await accounts.add('shop', 'Shop 2');
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: shop.id },
      });
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1', 'Shop 2']);
    });

    it('[changes] should reach a program that only issues documents', async () => {
      const shop = await accounts.add('shop', 'Shop 1');
      await accounts.add('program', 'Subiekt');
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: shop.id },
      });
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 1', 'Subiekt']);
    });

    it('[changes] should be copied from one shop to the other', async () => {
      const shop = await accounts.add('shop', 'Shop 1');
      await accounts.add('shop', 'Shop 2');
      expect(await accounts.placeOrder(shop)).toEqual(['Shop 2']);
    });

    it('[changes] should go to the other shop when the named one is switched off', async () => {
      const shop = await accounts.add('shop', 'Shop 1', { status: 'disabled' });
      await accounts.add('shop', 'Shop 2');
      const allegro = await accounts.add('channel', 'Allegro', {
        config: { masterCatalogConnectionId: shop.id },
      });
      expect(await accounts.placeOrder(allegro)).toEqual(['Shop 2']);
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
