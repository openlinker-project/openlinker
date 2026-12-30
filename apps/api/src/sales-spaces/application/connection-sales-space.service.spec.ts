import {
  ConnectionsOfDifferentSalesSpacesError,
  type ISalesSpacesService,
} from '@openlinker/core/sales-spaces';
import type { Connection, ConnectionPort } from '@openlinker/core/identifier-mapping';
import type { IFulfillmentRoutingService } from '@openlinker/core/mappings';
import type { IOrderProvisioningResumeService } from '@openlinker/core/orders';
import type { ISalesDocumentRulesService } from '@openlinker/core/sales-documents';
import { ConnectionSalesSpaceService } from './connection-sales-space.service';

const connection = (id: string, over: Partial<Connection> = {}): Connection =>
  ({
    id,
    name: id,
    platformType: 'test',
    status: 'active',
    config: {},
    enabledCapabilities: [],
    salesSpaceId: 'sales-space-1',
    ...over,
  }) as Connection;

const carrier = (over: Partial<Connection> = {}): Connection =>
  connection('carrier', { enabledCapabilities: ['ShippingProviderManager'], ...over });

interface Setup {
  all: Connection[];
  shares?: { connectionId: string; salesSpaceId: string }[];
  /** Source connection id to carrier id. */
  rules?: Record<string, string>;
  documentRule?: { connectionId: string; sources: string[] };
}

function setup({ all, shares = [], rules = {}, documentRule }: Setup) {
  const rulesOf = jest.fn((ids: readonly string[]) =>
    Promise.resolve(
      ids.flatMap((id) =>
        rules[id] ? [{ sourceConnectionId: id, processorConnectionId: rules[id] }] : []
      )
    )
  );
  const getRules = jest.fn((id: string) => rulesOf([id]));
  const assignConnection = jest.fn().mockResolvedValue(undefined);
  const resume = jest.fn().mockResolvedValue(undefined);
  const service = new ConnectionSalesSpaceService(
    {
      listShares: () => Promise.resolve(shares),
      assignConnection,
    } as unknown as ISalesSpacesService,
    {
      get: (id: string) => Promise.resolve(all.find((c) => c.id === id)),
      list: () => Promise.resolve(all),
    } as unknown as ConnectionPort,
    { getRules, getRulesOf: rulesOf } as unknown as IFulfillmentRoutingService,
    {
      listConfiguredCountries: () => Promise.resolve(documentRule ? [{ country: 'PL' }] : []),
      listRules: () =>
        Promise.resolve([
          {
            connectionId: documentRule?.connectionId,
            conditions: [{ field: 'sourceConnection', op: 'in', values: documentRule?.sources }],
          },
        ]),
    } as unknown as ISalesDocumentRulesService,
    { resumeOrdersAwaitingShop: resume } as unknown as IOrderProvisioningResumeService
  );
  return { service, assignConnection, resume, getRules, getRulesOf: rulesOf };
}

describe('ConnectionSalesSpaceService', () => {
  const shop = connection('shop');

  it.each<[string, string, Setup]>([
    [
      'its source of products stays behind',
      'account',
      { all: [connection('account', { config: { masterCatalogConnectionId: 'shop' } }), shop] },
    ],
    [
      'an account that stays takes its products from it',
      'shop',
      { all: [shop, connection('account', { config: { masterCatalogConnectionId: 'shop' } })] },
    ],
    [
      'the carrier it chose stays behind',
      'account',
      {
        all: [
          connection('account', { config: { serviceChoices: { courier: 'carrier' } } }),
          carrier(),
        ],
      },
    ],
    [
      'an account that stays chose it',
      'carrier',
      {
        all: [
          carrier(),
          connection('account', { config: { serviceChoices: { courier: 'carrier' } } }),
        ],
      },
    ],
    [
      'its own shipping rule names a carrier that stays',
      'account',
      { all: [connection('account'), carrier()], rules: { account: 'carrier' } },
    ],
    [
      'a shipping rule of an account that stays names it',
      'carrier',
      { all: [carrier(), connection('account')], rules: { account: 'carrier' } },
    ],
    [
      'a document rule links it with an issuer that stays',
      'account',
      {
        all: [connection('account'), connection('issuer')],
        documentRule: { connectionId: 'issuer', sources: ['account'] },
      },
    ],
    [
      'a document rule sends the orders of an account that stays to it',
      'issuer',
      {
        all: [connection('issuer'), connection('account')],
        documentRule: { connectionId: 'issuer', sources: ['account'] },
      },
    ],
  ])('should refuse to move a connection when %s', async (_name, moved, given) => {
    const { service, assignConnection } = setup(given);
    await expect(service.assign(moved, 'sales-space-2')).rejects.toBeInstanceOf(
      ConnectionsOfDifferentSalesSpacesError
    );
    expect(assignConnection).not.toHaveBeenCalled();
  });

  it('should move a carrier its users keep through a share', async () => {
    const { service, assignConnection } = setup({
      all: [
        carrier(),
        connection('account', { config: { serviceChoices: { courier: 'carrier' } } }),
      ],
      shares: [{ connectionId: 'carrier', salesSpaceId: 'sales-space-1' }],
      rules: { account: 'carrier' },
    });
    await service.assign('carrier', 'sales-space-2');
    expect(assignConnection).toHaveBeenCalledWith('carrier', 'sales-space-2');
  });

  it('should read the shipping rules of all accounts at once when a carrier moves', async () => {
    const accounts = ['a', 'b', 'c'].map((id) => connection(id));
    const { service, getRules, getRulesOf } = setup({
      all: [
        carrier(),
        ...accounts,
        connection('there', { salesSpaceId: 'sales-space-2' }),
        connection('lost', { salesSpaceId: null }),
      ],
    });
    await service.assign('carrier', 'sales-space-2');
    expect(getRules.mock.calls).toEqual([['carrier']]);
    expect(getRulesOf).toHaveBeenLastCalledWith(['carrier', 'a', 'b', 'c']);
  });

  it('should drive the orders that waited for a sales space, and only those', async () => {
    const lost = setup({ all: [connection('account', { salesSpaceId: null })] });
    await lost.service.assign('account', 'sales-space-2');
    expect(lost.resume).toHaveBeenCalledWith('account');

    const owned = setup({ all: [connection('account')] });
    await owned.service.assign('account', 'sales-space-2');
    expect(owned.resume).not.toHaveBeenCalled();
  });
});
