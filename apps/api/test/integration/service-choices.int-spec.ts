/**
 * Who serves an account (#4674, ADR-093)
 *
 * The shop, carriers and document issuers chosen for one account, saved in one
 * request and used by the real order, label and document flows.
 *
 * @module apps/api/test/integration
 */
import { SALES_SPACES_SERVICE_TOKEN, type ISalesSpacesService } from '@openlinker/core/sales-spaces';
import type { ConnectionOrmEntity } from '@openlinker/core/identifier-mapping/orm-entities';
import {
  FULFILLMENT_PROCESSOR_KIND,
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  type IFulfillmentRoutingService,
} from '@openlinker/core/mappings';
import {
  SALES_DOCUMENT_RULES_SERVICE_TOKEN,
  type ISalesDocumentRulesService,
} from '@openlinker/core/sales-documents';
import type { Response } from 'supertest';
import {
  CONNECTION_SERVICE_TOKEN,
  type IConnectionService,
} from '../../src/integrations/application/interfaces/connection.service.interface';
import { installConnectedAccounts, type ConnectedAccounts } from './helpers/connected-accounts.helper';
import { loginAsAdmin } from './helpers/test-auth.helper';
import type { IntegrationTestHarness } from './setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';

describe('Who serves an account', () => {
  let harness: IntegrationTestHarness;
  let accounts: ConnectedAccounts;
  let routing: IFulfillmentRoutingService;

  beforeAll(async () => {
    harness = await getTestHarness();
    accounts = installConnectedAccounts(harness);
    routing = harness.getApp().get<IFulfillmentRoutingService>(FULFILLMENT_ROUTING_SERVICE_TOKEN);
  });
  afterEach(async () => {
    token = undefined;
    await resetTestHarness();
  });
  afterAll(async () => {
    await teardownTestHarness();
  });

  let token: string | undefined;
  const choose = async (account: ConnectionOrmEntity, choices: object): Promise<Response> => {
    const http = harness.getHttp();
    token ??= await loginAsAdmin(http, harness.getDataSource());
    return http
      .put(`/v1/connections/${account.id}/service-choices`)
      .set('Authorization', `Bearer ${token}`)
      .send(choices);
  };
  const carrierOf = async (
    account: { id: string },
    deliveryKind: 'locker' | 'courier' = 'locker'
  ): Promise<string | null> =>
    (
      await routing.resolve({
        sourceConnectionId: account.id,
        sourceDeliveryMethodId: 'method-without-a-rule',
        deliveryKind,
      })
    ).processorConnectionId;
  const configOf = async (account: { id: string }): Promise<Record<string, unknown>> => {
    const [{ config }] = await harness
      .getDataSource()
      .query<{ config: Record<string, unknown> }[]>(`SELECT config FROM connections WHERE id = $1`, [
        account.id,
      ]);
    return config;
  };

  it('should use every choice for the next order of that account and of no other', async () => {
    await accounts.add('shop', 'Shop 1');
    const shop = await accounts.add('shop', 'Shop 2');
    const [inpost, dpd] = [await accounts.add('carrier', 'InPost'), await accounts.add('carrier', 'DPD')];
    const issuer = await accounts.add('issuer', 'inFakt');
    const allegro = await accounts.add('channel', 'Allegro');
    const erli = await accounts.add('channel', 'Erli');

    const saved = await choose(allegro, {
      shop: shop.id,
      locker: inpost.id,
      courier: dpd.id,
      invoice: issuer.id,
      receipt: 'none',
    });
    expect(saved.status).toBe(204);
    // Picking where products come from takes no orders away from the other shop.
    expect(await accounts.placeOrder(allegro, 'ol_order_0')).toEqual(['Shop 1', 'Shop 2']);
    expect((await choose(allegro, { onlyToShop: true })).status).toBe(204);

    expect(await accounts.placeOrder(allegro)).toEqual(['Shop 2']);
    expect(await carrierOf(allegro)).toBe(inpost.id);
    expect(await carrierOf(allegro, 'courier')).toBe(dpd.id);
    expect(await accounts.payOrder(allegro)).toMatchObject({ kind: 'none' });
    expect(await accounts.issuers()).toEqual(['inFakt']);

    expect(await accounts.placeOrder(erli, 'ol_order_2')).toEqual(['Shop 1', 'Shop 2']);
    expect(await carrierOf(erli)).toBeNull();
    expect(await accounts.payOrder(erli, 'ol_order_2')).toMatchObject({ kind: 'blocked' });
  });

  it('should save nothing when one of the choices is refused', async () => {
    const shop = await accounts.add('shop', 'Shop 1');
    const inpost = await accounts.add('carrier', 'InPost');
    const allegro = await accounts.add('channel', 'Allegro');
    const refused = await choose(allegro, { shop: shop.id, locker: inpost.id, invoice: inpost.id });
    expect(refused.status).toBe(400);
    expect(await configOf(allegro)).toEqual({});
  });

  it('should refuse a connection of another sales space', async () => {
    const [salesSpaceA, salesSpaceB] = [await accounts.salesSpace('Sales space A'), await accounts.salesSpace('Sales space B')];
    const allegro = await accounts.add('channel', 'Allegro', { salesSpaceId: salesSpaceA });
    const other = await accounts.add('carrier', 'InPost', { salesSpaceId: salesSpaceB });
    const refused = await choose(allegro, { locker: other.id });
    expect(refused.status).toBe(409);
    expect(await configOf(allegro)).toEqual({});
  });

  it('should send orders nowhere and issue nothing when that was chosen', async () => {
    await accounts.add('shop', 'Shop 1');
    await accounts.add('issuer', 'inFakt');
    const allegro = await accounts.add('channel', 'Allegro');
    expect((await choose(allegro, { shop: 'none', invoice: 'none', receipt: 'none' })).status).toBe(204);
    expect(await accounts.placeOrder(allegro)).toEqual([]);
    expect(await accounts.routingReason()).toBe('account-without-shop');
    expect(await accounts.payOrder(allegro)).toMatchObject({
      kind: 'blocked',
      block: { unresolvedReason: 'account-without-documents' },
    });
    expect(await accounts.issuers()).toEqual([]);
  });

  it('should keep the choices it was not asked about', async () => {
    const inpost = await accounts.add('carrier', 'InPost');
    const allegro = await accounts.add('channel', 'Allegro');
    await choose(allegro, { locker: inpost.id });
    await choose(allegro, { courier: 'none' });
    expect(await configOf(allegro)).toEqual({
      serviceChoices: { locker: inpost.id, courier: 'none' },
    });
  });

  describe('a new connection', () => {
    const connect = (platformType: string): Promise<{ id: string }> =>
      harness
        .getApp()
        .get<IConnectionService>(CONNECTION_SERVICE_TOKEN)
        .create({ name: platformType, platformType, config: {} });

    it('should be served by whatever is the only one of its kind', async () => {
      const [shop, inpost, issuer] = [
        await accounts.add('shop', 'Shop 1'),
        await accounts.add('carrier', 'InPost'),
        await accounts.add('issuer', 'inFakt'),
      ];
      expect(await configOf(await connect('test-channel'))).toMatchObject({
        masterCatalogConnectionId: shop.id,
        serviceChoices: { locker: inpost.id, courier: inpost.id, invoice: issuer.id },
      });
    });

    it('should serve the accounts that had nobody', async () => {
      const allegro = await accounts.add('channel', 'Allegro');
      const carrier = await connect('test-carrier');
      expect(await configOf(allegro)).toEqual({
        serviceChoices: { locker: carrier.id, courier: carrier.id },
      });
    });

    it('should take orders without products when the sales space skipped that step', async () => {
      const salesSpaceId = await accounts.salesSpace('Marketplace only');
      const salesSpaces = harness.getApp().get<ISalesSpacesService>(SALES_SPACES_SERVICE_TOKEN);
      await salesSpaces.update(salesSpaceId, { skippedSteps: ['products'] });
      const { id } = await harness
        .getApp()
        .get<IConnectionService>(CONNECTION_SERVICE_TOKEN)
        .create({ name: 'Allegro', platformType: 'test-channel', config: {}, salesSpaceId });
      expect(await configOf({ id })).toMatchObject({ catalogueMode: 'none' });

      await salesSpaces.update(salesSpaceId, { skippedSteps: [] });
      expect(await configOf(await connect('test-channel'))).not.toHaveProperty('catalogueMode');
    });

    it('should change nothing between connections that were there before', async () => {
      const allegro = await accounts.add('channel', 'Allegro');
      await accounts.add('carrier', 'InPost');
      await accounts.add('issuer', 'inFakt');
      await connect('test-shop');
      expect(Object.keys(await configOf(allegro))).toEqual(['masterCatalogConnectionId']);
      expect(await carrierOf(allegro)).toBeNull();
    });

    it('should not overrule rules the operator already wrote', async () => {
      const allegro = await accounts.add('channel', 'Allegro');
      const shop = await accounts.add('shop', 'Shop 1');
      const issuer = await accounts.add('issuer', 'inFakt');
      await routing.replaceRules(allegro.id, [
        {
          sourceDeliveryMethodId: 'm1',
          processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled,
          processorConnectionId: shop.id,
        },
      ]);
      await harness
        .getApp()
        .get<ISalesDocumentRulesService>(SALES_DOCUMENT_RULES_SERVICE_TOKEN)
        .upsertCountryDefault({ country: 'PL', documentKind: 'invoice', connectionId: issuer.id });
      await connect('test-carrier');
      expect(await configOf(allegro)).toEqual({});
      expect((await configOf(await connect('test-channel')))['serviceChoices']).not.toHaveProperty(
        'invoice'
      );
    });
  });
});
