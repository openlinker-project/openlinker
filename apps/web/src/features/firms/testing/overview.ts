/** One firm with a marketplace, a shop, a carrier and a program. Test data. @module features/firms/testing */
import type { AccountWay, Firm, FirmsOverview, OverviewConnection } from '../api/firms.types';

const by = (connectionId: string): AccountWay['shop'] => ({ connectionId, by: 'choice' });

export const firm = (id: string, name: string | null): Firm => ({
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
    firmId: 'f1',
    sharedWithFirmIds: [],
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

export function smallShop(name: string | null = 'My shop'): FirmsOverview {
  return {
    firms: [firm('f1', name)],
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
