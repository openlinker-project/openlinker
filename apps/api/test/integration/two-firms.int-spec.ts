/**
 * Two firms in one install (#4671, ADR-093)
 *
 * A warehouse that serves two companies: nothing of one may reach the shop,
 * the carrier or the invoicing program of the other.
 *
 * @module apps/api/test/integration
 */
import {
  CONNECTION_SERVICE_TOKEN,
  type IConnectionService,
} from '../../src/integrations/application/interfaces/connection.service.interface';
import { loginAsAdmin } from './helpers/test-auth.helper';
import { ConnectionsOfDifferentFirmsError, FIRMS_SERVICE_TOKEN, type IFirmsService } from '@openlinker/core/firms';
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
import { installConnectedAccounts, type ConnectedAccounts } from './helpers/connected-accounts.helper';
import type { IntegrationTestHarness } from './setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';

describe('Two firms in one install', () => {
  let harness: IntegrationTestHarness;
  let accounts: ConnectedAccounts;
  let firms: IFirmsService;
  let routing: IFulfillmentRoutingService;
  let documents: ISalesDocumentRulesService;
  let firmA: string;
  let firmB: string;

  beforeAll(async () => {
    harness = await getTestHarness();
    accounts = installConnectedAccounts(harness);
    firms = harness.getApp().get<IFirmsService>(FIRMS_SERVICE_TOKEN, { strict: false });
    routing = harness.getApp().get<IFulfillmentRoutingService>(FULFILLMENT_ROUTING_SERVICE_TOKEN);
    documents = harness.getApp().get<ISalesDocumentRulesService>(SALES_DOCUMENT_RULES_SERVICE_TOKEN);
  });
  beforeEach(async () => {
    firmA = await accounts.firm('Firm A');
    firmB = await accounts.firm('Firm B');
  });
  afterEach(async () => {
    await resetTestHarness();
  });
  afterAll(async () => {
    await teardownTestHarness();
  });

  const both = async (kind: Parameters<ConnectedAccounts['add']>[0]): Promise<[ConnectionOrmEntity, ConnectionOrmEntity]> => [
    await accounts.add(kind, `${kind} A`, { firmId: firmA }),
    await accounts.add(kind, `${kind} B`, { firmId: firmB }),
  ];

  it('should keep an order in the shop of its own firm, both ways', async () => {
    await both('shop');
    const [channelA, channelB] = await both('channel');
    expect(await accounts.placeOrder(channelA, 'ol_order_a')).toEqual(['shop A']);
    expect(await accounts.placeOrder(channelB, 'ol_order_b')).toEqual(['shop B']);
  });

  it('should say there is no shop when only the other firm has one', async () => {
    await accounts.add('shop', 'shop B', { firmId: firmB });
    const channel = await accounts.add('channel', 'channel A', { firmId: firmA });
    expect(await accounts.placeOrder(channel)).toEqual([]);
    expect(await accounts.routingReason()).toBe('no-destination-configured');
  });

  it('should send nothing to a chosen shop that moved to the other firm', async () => {
    const shop = await accounts.add('shop', 'shop B', { firmId: firmB });
    const channel = await accounts.add('channel', 'channel A', {
      firmId: firmA,
      config: { masterCatalogConnectionId: shop.id, orderDestination: 'one-shop' },
    });
    expect(await accounts.placeOrder(channel)).toEqual([]);
    expect(await accounts.routingReason()).toBe('chosen-shop-other-firm');
  });

  it('should hold everything of an account nobody claimed, until it is assigned', async () => {
    await both('shop');
    const [issuerA] = await both('issuer');
    await documents.upsertCountryDefault({ country: 'PL', documentKind: 'invoice', connectionId: issuerA.id });
    const channel = await accounts.add('channel', 'channel ?', { firmId: null });

    expect(await accounts.placeOrder(channel)).toEqual([]);
    expect(await accounts.routingReason()).toBe('source-without-firm');
    expect(await accounts.payOrder(channel)).toMatchObject({
      kind: 'blocked',
      block: { unresolvedReason: 'source-without-firm' },
    });
    expect(await accounts.issuers()).toEqual([]);

    const http = harness.getHttp();
    const token = await loginAsAdmin(http, harness.getDataSource());
    await http
      .put(`/v1/connections/${channel.id}/firm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ firmId: firmA })
      .expect(204);
    expect(await accounts.placeOrder(channel)).toEqual(['shop A']);
    expect(await accounts.payOrder(channel)).toMatchObject({ kind: 'none' });
    expect(await accounts.issuers()).toEqual(['issuer A']);
  });

  it('should not let the default of a country issue for the other firm', async () => {
    const [issuerA] = await both('issuer');
    const [channelA, channelB] = await both('channel');
    await documents.upsertCountryDefault({ country: 'PL', documentKind: 'invoice', connectionId: issuerA.id });
    expect(await accounts.payOrder(channelA, 'ol_order_a')).toMatchObject({ kind: 'none' });
    expect(await accounts.payOrder(channelB, 'ol_order_b')).toMatchObject({
      kind: 'blocked',
      block: { unresolvedReason: 'issuer-of-another-firm' },
    });
    expect(await accounts.issuers()).toEqual(['issuer A']);
  });

  it('should refuse the issuer of the other firm also when the firm has none', async () => {
    const issuer = await accounts.add('issuer', 'issuer A', { firmId: firmA });
    const channel = await accounts.add('channel', 'channel B', { firmId: firmB });
    await documents.upsertCountryDefault({ country: 'PL', documentKind: 'invoice', connectionId: issuer.id });
    expect(await accounts.payOrder(channel)).toMatchObject({
      block: { unresolvedReason: 'issuer-of-another-firm' },
    });
  });

  it('should refuse a source of products of the other firm, naming both, and take one of its own', async () => {
    const http = harness.getHttp();
    const token = await loginAsAdmin(http, harness.getDataSource());
    const [shopA, shopB] = await both('shop');
    const [channelA] = await both('channel');
    const link = (shop: ConnectionOrmEntity) =>
      http
        .patch(`/v1/connections/${channelA.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ config: { masterCatalogConnectionId: shop.id } });
    const refused = await link(shopB).expect(409);
    expect(refused.body).toMatchObject({
      code: 'CONNECTIONS_OF_DIFFERENT_FIRMS',
      params: { connectionName: 'channel A', otherConnectionName: 'shop B' },
    });
    await link(shopA).expect(200);
  });

  it('should refuse to move a connection away from what it is linked to', async () => {
    const http = harness.getHttp();
    const token = await loginAsAdmin(http, harness.getDataSource());
    const move = (connection: ConnectionOrmEntity, firmId: string) =>
      http
        .put(`/v1/connections/${connection.id}/firm`)
        .set('Authorization', `Bearer ${token}`)
        .send({ firmId });
    const [shopA] = await both('shop');
    const channelA = await accounts.add('channel', 'channel A', {
      firmId: firmA,
      config: { masterCatalogConnectionId: shopA.id },
    });
    for (const moved of [shopA, channelA]) {
      const refused = await move(moved, firmB).expect(409);
      expect(refused.body).toMatchObject({ code: 'CONNECTIONS_OF_DIFFERENT_FIRMS' });
    }

    const [carrierA] = await both('carrier');
    const free = await accounts.add('channel', 'free', { firmId: firmA });
    await harness.getDataSource().query(
      `INSERT INTO fulfillment_routing_rules (source_connection_id, source_delivery_method_id, processor_kind, processor_connection_id)
       VALUES ($1, 'm', 'ol_managed_carrier', $2)`,
      [free.id, carrierA.id]
    );
    await move(free, firmB).expect(409);
    await move(carrierA, firmB).expect(409);
    await http
      .put(`/v1/connections/${carrierA.id}/firm-shares/${firmB}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
    await move(free, firmB).expect(204);
  });

  it('should refuse a document rule that joins two firms', async () => {
    const http = harness.getHttp();
    const token = await loginAsAdmin(http, harness.getDataSource());
    const [issuerA] = await both('issuer');
    const [channelA, channelB] = await both('channel');
    const create = (channel: ConnectionOrmEntity) =>
      http
        .post('/v1/sales-documents/rules')
        .set('Authorization', `Bearer ${token}`)
        .send({
          country: 'PL',
          conditions: [{ field: 'sourceConnection', op: 'in', values: [channel.id] }],
          documentKind: 'invoice',
          connectionId: issuerA.id,
          effectiveFrom: '2026-01-01T00:00:00.000Z',
        });
    const refused = await create(channelB).expect(409);
    expect(refused.body).toMatchObject({ code: 'CONNECTIONS_OF_DIFFERENT_FIRMS' });
    await create(channelA).expect(201);
  });

  it('should link a new account to the only shop of its firm', async () => {
    const [, shopB] = await both('shop');
    const service = harness.getApp().get<IConnectionService>(CONNECTION_SERVICE_TOKEN);
    const created = await service.create({
      name: 'new B',
      platformType: 'test-channel',
      config: {},
      firmId: firmB,
    });
    expect(created).toMatchObject({ firmId: firmB, config: { masterCatalogConnectionId: shopB.id } });
  });

  it('should offer a carrier to its firm and to the firms it is shared with', async () => {
    const [carrierA, carrierB] = await both('carrier');
    const [channelA, channelB] = await both('channel');
    const offered = async (source: ConnectionOrmEntity): Promise<string[]> =>
      (await routing.getCandidateProcessors(source.id))
        .filter(({ processorKind }) => processorKind === FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier)
        .map(({ processorConnectionId }) => processorConnectionId);
    const rule = {
      sourceDeliveryMethodId: 'courier',
      processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
      processorConnectionId: carrierA.id,
    };

    expect(await offered(channelB)).toEqual([carrierB.id]);
    const refusal = routing.replaceRules(channelB.id, [rule]);
    await expect(refusal).rejects.toThrow(ConnectionsOfDifferentFirmsError);
    await expect(refusal).rejects.toThrow('"channel B" and "carrier A"');

    await firms.shareConnection(carrierA.id, firmB);
    expect((await offered(channelB)).sort()).toEqual([carrierA.id, carrierB.id].sort());
    await routing.replaceRules(channelA.id, [rule]);
    await routing.replaceRules(channelB.id, [rule]);
    const resolve = (source: ConnectionOrmEntity): Promise<unknown> =>
      routing.resolve({
        sourceConnectionId: source.id,
        sourceDeliveryMethodId: 'courier',
        deliveryKind: null,
      });
    const working = { processorConnectionId: carrierA.id, processorAvailable: true };
    expect([await resolve(channelA), await resolve(channelB)]).toMatchObject([working, working]);

    await firms.unshareConnection(carrierA.id, firmB);
    expect(await resolve(channelB)).toMatchObject({ processorAvailable: false });
  });
});
