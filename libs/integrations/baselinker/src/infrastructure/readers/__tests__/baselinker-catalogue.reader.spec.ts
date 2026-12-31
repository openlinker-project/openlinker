import type { ConnectionPort } from '@openlinker/core/identifier-mapping';

import { TOKEN, baseConnection, fakeBase } from '../../../__tests__/baselinker-test-data';
import { BaselinkerCatalogueReader } from '../baselinker-catalogue.reader';

const inventories = [
  {
    inventory_id: 2,
    name: 'Hurt',
    languages: ['pl', 'en'],
    default_language: 'pl',
    price_groups: [20],
    default_price_group: 20,
    is_default: false,
  },
  {
    inventory_id: 1,
    name: 'Sklep',
    languages: ['pl'],
    default_language: 'pl',
    price_groups: [10, 20],
    default_price_group: 10,
    is_default: true,
    warehouses: ['bl_5', 'shop_7'],
    default_warehouse: 'bl_5',
  },
];
const priceGroups = [
  { price_group_id: 10, name: 'Detal', currency: 'PLN' },
  { price_group_id: 20, name: 'EUR', currency: 'EUR' },
  { price_group_id: 30, name: 'Nieużywana', currency: 'USD' },
];

function setup(platformType = 'baselinker'): {
  reader: BaselinkerCatalogueReader;
  forConnection: jest.Mock;
  base: ReturnType<typeof fakeBase>;
} {
  const base = fakeBase({
    getInventories: { inventories },
    getInventoryPriceGroups: { price_groups: priceGroups },
    getInventoryWarehouses: {
      warehouses: [{ warehouse_type: 'bl', warehouse_id: 5, name: 'Magazyn główny', is_default: true }],
    },
  });
  const forConnection = jest.fn().mockReturnValue(base.fetch);
  const connections = { get: jest.fn().mockResolvedValue(baseConnection({ platformType })) };
  return {
    base,
    forConnection,
    reader: new BaselinkerCatalogueReader(
      connections as unknown as ConnectionPort,
      { get: jest.fn().mockResolvedValue({ token: TOKEN }) },
      { forConnection, evict: jest.fn() },
      base.fetch,
    ),
  };
}

describe('BaselinkerCatalogueReader', () => {
  it('should list the default catalogue first, each with only its own price groups', async () => {
    const { reader } = setup();

    expect(await reader.listForToken(` ${TOKEN} `)).toEqual([
      {
        id: '1',
        name: 'Sklep',
        isDefault: true,
        languages: ['pl'],
        defaultLanguage: 'pl',
        defaultPriceGroupId: '10',
        priceGroups: [
          { id: '10', name: 'Detal', currency: 'PLN' },
          { id: '20', name: 'EUR', currency: 'EUR' },
        ],
        warehouses: [
          { id: 'bl_5', name: 'Magazyn główny', isDefault: true },
          { id: 'shop_7', name: 'shop_7', isDefault: false },
        ],
      },
      expect.objectContaining({
        id: '2',
        priceGroups: [{ id: '20', name: 'EUR', currency: 'EUR' }],
        warehouses: [],
      }),
    ]);
  });

  it('should pace a saved connection on its own bucket and claim none during setup', async () => {
    const { reader, forConnection, base } = setup();

    await reader.listForToken(TOKEN);
    expect(forConnection).not.toHaveBeenCalled();
    await reader.listForConnection('conn-1');

    expect(forConnection.mock.calls.map(([connection]: [{ id: string }]) => connection.id)).toEqual(['conn-1']);
    const headers = base.fetch.mock.calls.map(
      ([, init]: [string, { headers: Record<string, string> }]) => init.headers['X-BLToken'],
    );
    expect(headers).toEqual([TOKEN, TOKEN, TOKEN, TOKEN, TOKEN, TOKEN]);
  });

  it('should refuse a connection of another platform', async () => {
    await expect(setup('shoper').reader.listForConnection('conn-1')).rejects.toThrow('not a Base connection');
  });
});
