import {
  SalesSpaceScope,
  type ISalesSpacesService,
  type ISalesSpaceScopeService,
} from '@openlinker/core/sales-spaces';
import type { Connection, ConnectionPort } from '@openlinker/core/identifier-mapping';
import type {
  IIntegrationsService,
  OAuthCompletionRegistryService,
} from '@openlinker/core/integrations';
import type { IFulfillmentRoutingService } from '@openlinker/core/mappings';
import type { IOrderRecordService } from '@openlinker/core/orders';
import type { ISalesDocumentRulesService } from '@openlinker/core/sales-documents';
import { SalesSpacesOverviewService } from './sales-spaces-overview.service';
import type { OverviewConnection } from './sales-spaces-overview.service.interface';

const CAPABILITIES = {
  channel: ['OrderSource', 'OfferManager'],
  shop: ['OrderSource', 'ProductMaster', 'OrderProcessorManager'],
  carrier: ['ShippingProviderManager'],
  issuer: ['Invoicing'],
} as const;

const connection = (
  id: string,
  kind: keyof typeof CAPABILITIES,
  over: Partial<Connection> = {}
): Connection =>
  ({
    id,
    name: id,
    platformType: kind,
    adapterKey: kind,
    status: 'active',
    config: {},
    enabledCapabilities: [...CAPABILITIES[kind]],
    salesSpaceId: 'sales-space-1',
    ...over,
  }) as Connection;

const NO_RULE = { processorKind: 'omp_fulfilled', processorConnectionId: null };

interface Setup {
  all: Connection[];
  salesSpaces?: string[];
  shares?: { connectionId: string; salesSpaceId: string }[];
  /** What the shipping rules answer for every account and kind of delivery. */
  shipping?: { processorKind: string; processorConnectionId: string | null };
  shippingRules?: { sourceConnectionId: string; processorConnectionId: string }[];
  documentRules?: {
    status?: string;
    documentKind: string;
    connectionId: string;
    conditions: unknown[];
  }[];
  documentDefaults?: { documentKind: string | null; connectionId: string | null }[];
  signsIn?: boolean;
}

function setup(given: Setup) {
  const { all, salesSpaces = ['sales-space-1'], shares = [], shipping = NO_RULE } = given;
  const activity = jest.fn().mockResolvedValue(new Map());
  const documentRules = {
    listConfiguredCountries: jest.fn().mockResolvedValue([{ country: 'PL' }]),
    listRules: () =>
      Promise.resolve((given.documentRules ?? []).map((r) => ({ status: 'active', ...r }))),
    listCountryDefaults: () => Promise.resolve(given.documentDefaults ?? []),
  };
  const service = new SalesSpacesOverviewService(
    {
      list: () => Promise.resolve(salesSpaces.map((id) => ({ id }))),
      listShares: () => Promise.resolve(shares),
    } as unknown as ISalesSpacesService,
    {
      forConnections: (ids: readonly string[]) =>
        Promise.resolve(
          new Map(
            ids.map((id) => [
              id,
              new SalesSpaceScope(
                all.find((c) => c.id === id) ?? null,
                salesSpaces.length > 1,
                new Set()
              ),
            ])
          )
        ),
    } as unknown as ISalesSpaceScopeService,
    { list: () => Promise.resolve(all) } as unknown as ConnectionPort,
    {
      resolveAdapterMetadata: ({ adapterKey }: { adapterKey: keyof typeof CAPABILITIES }) =>
        Promise.resolve({
          adapterKey,
          supportedCapabilities: CAPABILITIES[adapterKey],
          carrierChoice: adapterKey === 'channel',
        }),
    } as unknown as IIntegrationsService,
    { has: () => given.signsIn === true } as unknown as OAuthCompletionRegistryService,
    {
      resolveBatch: (asked: unknown[]) => Promise.resolve(asked.map(() => shipping)),
      getRulesOf: () => Promise.resolve(given.shippingRules ?? []),
    } as unknown as IFulfillmentRoutingService,
    documentRules as unknown as ISalesDocumentRulesService,
    { getActivityByConnection: activity } as unknown as IOrderRecordService
  );
  const read = async (id: string): Promise<OverviewConnection> => {
    const found = (await service.read()).connections.find((c) => c.connection.id === id);
    if (!found) throw new Error(`${id} is not in the overview`);
    return found;
  };
  return { service, read, activity, documentRules };
}

describe('SalesSpacesOverviewService', () => {
  const account = (config: Record<string, unknown> = {}): Connection =>
    connection('account', 'channel', { config });
  const [a, b] = [connection('a', 'shop'), connection('b', 'shop')];

  it.each<[string, Setup, { connectionId: string | null; by: string }]>([
    [
      'the shop it names',
      { all: [account({ masterCatalogConnectionId: 'b' }), a, b] },
      { connectionId: 'b', by: 'choice' },
    ],
    [
      'nobody when it works without a shop',
      { all: [account({ orderDestination: 'none' }), a] },
      { connectionId: null, by: 'nobody' },
    ],
    ['the only shop', { all: [account(), a] }, { connectionId: 'a', by: 'only-option' }],
    [
      'an open question when there are two',
      { all: [account(), a, b] },
      { connectionId: null, by: 'not-chosen' },
    ],
    [
      'the only shop of its own sales space',
      {
        salesSpaces: ['sales-space-1', 'sales-space-2'],
        all: [account(), a, connection('b', 'shop', { salesSpaceId: 'sales-space-2' })],
      },
      { connectionId: 'a', by: 'only-option' },
    ],
    [
      'an open question when the only shop is switched off',
      { all: [account(), connection('a', 'shop', { status: 'disabled' })] },
      { connectionId: null, by: 'not-chosen' },
    ],
  ])('should draw as the shop of an account: %s', async (_name, given, shop) => {
    expect((await setup(given).read('account')).way?.shop).toEqual(shop);
  });

  it.each<[string, Record<string, unknown>, boolean]>([
    ['everybody, for an account that was here before the choice', {}, false],
    ['its shop alone, once asked to', { orderDestination: 'one-shop' }, true],
  ])('should say who gets the orders: %s', async (_name, config, onlyToShop) => {
    const all = [account({ masterCatalogConnectionId: 'b', ...config }), a, b];
    const way = (await setup({ all }).read('account')).way;
    expect(way?.shop).toEqual({ connectionId: 'b', by: 'choice' });
    expect(way?.orders).toEqual({ onlyToShop, otherShopIds: ['a'] });
  });

  it('should name a shop that is switched off, because it gets the orders again once it is back', async () => {
    const off = connection('a', 'shop', { status: 'disabled' });
    const all = [account({ masterCatalogConnectionId: 'b' }), off, b];
    const way = (await setup({ all }).read('account')).way;
    expect(way?.orders).toEqual({ onlyToShop: false, otherShopIds: ['a'] });
  });

  it('should say every shop when the named source of products takes no orders', async () => {
    const source = connection('amazon', 'shop', { enabledCapabilities: ['ProductMaster'] });
    const config = { masterCatalogConnectionId: 'amazon', orderDestination: 'one-shop' };
    const way = (await setup({ all: [account(config), source, a, b] }).read('account')).way;
    expect(way?.shop).toEqual({ connectionId: 'amazon', by: 'choice' });
    expect(way?.orders).toEqual({ onlyToShop: false, otherShopIds: ['a', 'b'] });
  });

  it.each<
    [
      string,
      Omit<Setup, 'all'>,
      Record<string, unknown>,
      { connectionId: string | null; by: string },
    ]
  >([
    [
      'the chosen carrier',
      { shipping: { processorKind: 'ol_managed_carrier', processorConnectionId: 'inpost' } },
      {},
      { connectionId: 'inpost', by: 'choice' },
    ],
    [
      'the labels of the marketplace',
      { shipping: { processorKind: 'source_brokered', processorConnectionId: null } },
      {},
      { connectionId: 'account', by: 'marketplace' },
    ],
    ['nobody', {}, { serviceChoices: { locker: 'none' } }, { connectionId: null, by: 'nobody' }],
    [
      'the one carrier all its rules name',
      { shippingRules: [{ sourceConnectionId: 'account', processorConnectionId: 'inpost' }] },
      {},
      { connectionId: 'inpost', by: 'rules' },
    ],
    [
      'rules that name several carriers',
      {
        shippingRules: ['inpost', 'dpd'].map((processorConnectionId) => ({
          sourceConnectionId: 'account',
          processorConnectionId,
        })),
      },
      {},
      { connectionId: null, by: 'rules' },
    ],
    [
      'an open question when only another account has rules',
      { shippingRules: [{ sourceConnectionId: 'other', processorConnectionId: 'inpost' }] },
      {},
      { connectionId: null, by: 'not-chosen' },
    ],
  ])('should draw as the carrier of an account: %s', async (_name, given, config, locker) => {
    const { read } = setup({ ...given, all: [account(config)] });
    expect((await read('account')).way?.locker).toEqual(locker);
  });

  it('should say that a shop sends its own parcels', async () => {
    expect((await setup({ all: [a] }).read('a')).way?.courier).toEqual({
      connectionId: null,
      by: 'shop',
    });
  });

  it.each<
    [
      string,
      Omit<Setup, 'all'>,
      Record<string, unknown>,
      { connectionId: string | null; by: string },
    ]
  >([
    [
      'the chosen issuer',
      {},
      { serviceChoices: { invoice: 'infakt' } },
      { connectionId: 'infakt', by: 'choice' },
    ],
    ['nobody', {}, { serviceChoices: { invoice: 'none' } }, { connectionId: null, by: 'nobody' }],
    [
      'the issuer of the country',
      { documentDefaults: [{ documentKind: 'invoice', connectionId: 'infakt' }] },
      {},
      { connectionId: 'infakt', by: 'rules' },
    ],
    [
      'an open question when the rule leaves this account out',
      {
        documentRules: [
          {
            documentKind: 'invoice',
            connectionId: 'infakt',
            conditions: [{ field: 'sourceConnection', op: 'notIn', values: ['account'] }],
          },
        ],
      },
      {},
      { connectionId: null, by: 'not-chosen' },
    ],
    [
      'an open question when the rule is switched off',
      {
        documentRules: [
          { status: 'inactive', documentKind: 'invoice', connectionId: 'infakt', conditions: [] },
        ],
      },
      {},
      { connectionId: null, by: 'not-chosen' },
    ],
  ])('should draw as the issuer of an account: %s', async (_name, given, config, invoice) => {
    const { read } = setup({ ...given, all: [account(config), connection('infakt', 'issuer')] });
    expect((await read('account')).way?.invoice).toEqual(invoice);
  });

  it.each<[string, Omit<Setup, 'all'>, Partial<Connection>, unknown]>([
    ['nothing', {}, {}, null],
    [
      'a login that ended',
      { signsIn: true },
      { status: 'needs_reauth' },
      {
        kind: 'login',
        effects: ['orders-not-fetched', 'offers-not-updated'],
        salesSpaceIds: ['sales-space-1'],
      },
    ],
    [
      'login data that is refused, for the sales spaces that share it as well',
      { shares: [{ connectionId: 'x', salesSpaceId: 'sales-space-2' }] },
      { status: 'error' },
      {
        kind: 'key',
        effects: ['orders-not-fetched', 'offers-not-updated'],
        salesSpaceIds: ['sales-space-1', 'sales-space-2'],
      },
    ],
    [
      'a sales space nobody gave it',
      { salesSpaces: ['sales-space-1', 'sales-space-2'] },
      { salesSpaceId: null },
      {
        kind: 'no-sales-space',
        effects: ['orders-not-fetched', 'offers-not-updated'],
        salesSpaceIds: [],
      },
    ],
    [
      'nothing for a disabled account without a sales space',
      { salesSpaces: ['sales-space-1', 'sales-space-2'] },
      { salesSpaceId: null, status: 'disabled' },
      null,
    ],
  ])('should report as the trouble of a connection: %s', async (_name, given, over, trouble) => {
    const { read } = setup({ ...given, all: [connection('x', 'channel', over)] });
    expect((await read('x')).trouble).toEqual(trouble);
  });

  it('should ask for the orders of the listed connections and leave the OMS out', async () => {
    const { service, activity } = setup({
      all: [account(), connection('oms', 'shop', { platformType: 'openlinker' })],
    });
    const overview = await service.read();
    expect(overview.oms).toEqual({ id: 'oms', name: 'oms' });
    expect(activity).toHaveBeenCalledWith(['account'], expect.any(String));
  });

  it('should show a part that cannot be read as unknown and keep the rest', async () => {
    const { read, activity, documentRules } = setup({ all: [account(), a] });
    activity.mockRejectedValue(new Error('down'));
    documentRules.listConfiguredCountries.mockRejectedValue(new Error('down'));
    expect(await read('account')).toMatchObject({
      ordersToday: null,
      way: { shop: { by: 'only-option' }, invoice: { by: 'unknown' } },
    });
  });
});
