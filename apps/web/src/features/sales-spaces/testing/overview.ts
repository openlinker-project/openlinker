/** One sales space with a marketplace, a shop, a carrier and a program. Test data. @module features/sales-spaces/testing */
import type {
  AccountWay,
  SalesSpace,
  SalesSpacesOverview,
  OverviewConnection,
} from '../api/sales-spaces.types';

const by = (connectionId: string): AccountWay['shop'] => ({ connectionId, by: 'choice' });

export const salesSpace = (id: string, name: string | null): SalesSpace => ({
  id,
  name,
  color: '#3a6fd0',
  isDefault: name === null,
  skippedSteps: [],
  setupPlan: null,
});

export function connection(
  id: string,
  platformType: string,
  enabledCapabilities: string[],
  over: Partial<OverviewConnection> = {}
): OverviewConnection {
  return {
    id,
    name: id,
    platformType,
    status: 'active',
    statusChangedAt: null,
    enabledCapabilities,
    salesSpaceId: 'f1',
    sharedWithSalesSpaceIds: [],
    ordersToday: 0,
    lastOrderAt: null,
    issues: enabledCapabilities.includes('Invoicing') ? 'auto-on-paid' : null,
    way: null,
    trouble: null,
    ...over,
  };
}

export const wayTo = (shop: string, carrier: string, program: string): AccountWay => ({
  shop: by(shop),
  locker: by(carrier),
  courier: by(carrier),
  invoice: by(program),
  receipt: { connectionId: null, by: 'not-chosen' },
  rules: { shipping: false, documents: false },
  orders: { onlyToShop: true, otherShopIds: [] },
});

export function smallShop(name: string | null = 'My shop'): SalesSpacesOverview {
  return {
    salesSpaces: [salesSpace('f1', name)],
    connections: [
      connection('shop.pl', 'prestashop', [
        'ProductMaster',
        'InventoryMaster',
        'OrderProcessorManager',
      ]),
      connection('market', 'allegro', ['OrderSource', 'OfferManager', 'ShippingProviderManager'], {
        way: wayTo('shop.pl', 'parcels', 'papers'),
      }),
      connection('parcels', 'inpost', ['ShippingProviderManager']),
      connection('papers', 'infakt', ['Invoicing']),
    ],
    oms: null,
  };
}
