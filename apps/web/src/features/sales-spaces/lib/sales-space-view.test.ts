import { describe, expect, it } from 'vitest';
import type { PlatformTile } from '../../../shared/plugins';
import type { AccountWay, OverviewConnection } from '../api/sales-spaces.types';
import {
  EMPTY_PLAN,
  abilitiesOf,
  accountsOf,
  answerTo,
  fixedBy,
  fold,
  isComplete,
  missingPlaces,
  nextItem,
  routesOf,
  servedBy,
  tick,
  toAccount,
  toSalesSpaceView,
  troublesOf,
  undecidedAccounts,
  unusedOf,
  waitingItems,
  type SalesSpaceView,
  type TilePlatform,
} from './sales-space-view';

const none = { connectionId: null, by: 'not-chosen' } as const;
const way = (over: Partial<AccountWay> = {}): AccountWay => ({
  shop: none,
  locker: none,
  courier: none,
  invoice: none,
  receipt: none,
  rules: { shipping: false, documents: false },
  orders: { onlyToShop: true, otherShopIds: [] },
  ...over,
});
const by = (connectionId: string): AccountWay['shop'] => ({ connectionId, by: 'choice' });
const connection = (id: string, over: Partial<OverviewConnection> = {}): OverviewConnection => ({
  id,
  name: id,
  platformType: 'any',
  status: 'active',
  statusChangedAt: null,
  enabledCapabilities: ['OrderSource', 'OfferManager'],
  salesSpaceId: 'f',
  sharedWithSalesSpaceIds: [],
  ordersToday: 0,
  lastOrderAt: null,
  issues: null,
  way: null,
  trouble: null,
  ...over,
});
const shop = connection('shop', {
  enabledCapabilities: ['ProductMaster', 'OrderSource'],
  way: way({
    shop: { connectionId: 'shop', by: 'shop' },
    locker: by('box'),
    courier: by('box'),
    invoice: by('inv'),
  }),
});
const box = connection('box', { enabledCapabilities: ['ShippingProviderManager'] });
const inv = connection('inv', { enabledCapabilities: ['Invoicing'], issues: 'manual' });
const served = way({ shop: by('shop'), locker: by('box'), courier: by('box'), invoice: by('inv') });
const salesSpace = (over: Partial<SalesSpaceView> = {}): SalesSpaceView => ({
  id: 'f',
  name: 'Firma',
  color: '#3a6fd0',
  draft: false,
  skipped: [],
  plan: EMPTY_PLAN,
  ...over,
});
const list = (...connections: OverviewConnection[]): ReturnType<typeof toAccount>[] =>
  connections.map(toAccount);

describe('sales space view', () => {
  it('should call a sales space complete only when every account has all its answers', () => {
    const full = list(shop, box, inv, connection('m', { way: served }));
    expect(isComplete(salesSpace(), full)).toBe(true);
    const open = list(shop, box, inv, connection('m', { way: { ...served, shop: none } }));
    expect(undecidedAccounts(salesSpace(), open).map((a) => a.id)).toEqual(['m']);
    expect(isComplete(salesSpace(), open)).toBe(false);
  });

  it('should not ask about a part that could not be read', () => {
    const unread = { connectionId: null, by: 'unknown' } as const;
    const accounts = list(shop, box, inv, connection('m', { way: { ...served, shop: unread } }));
    expect(undecidedAccounts(salesSpace(), accounts)).toEqual([]);
  });

  it('should count a place as filled when it is skipped or ticked to connect', () => {
    const accounts = list(connection('m', { way: way() }));
    expect(missingPlaces(salesSpace(), accounts)).toEqual(['products', 'shipping', 'invoices']);
    const planned = salesSpace({
      skipped: ['invoices'],
      plan: { ...EMPTY_PLAN, items: [{ id: '1', platformType: 'x', roles: ['shipping'] }] },
    });
    expect(missingPlaces(planned, accounts)).toEqual(['products']);
  });

  it('should need no carrier when every account ships by itself', () => {
    const own = { connectionId: null, by: 'marketplace' } as const;
    const accounts = list(connection('m', { way: way({ locker: own, courier: own }) }));
    expect(fixedBy(accounts[0], 'shipping')).toBe('marketplace');
    expect(missingPlaces(salesSpace(), accounts)).toEqual(['products', 'invoices']);
  });

  it('should tell own labels, several by rules and no choice apart', () => {
    const [a] = list(
      connection('m', {
        way: way({
          locker: { connectionId: 'm', by: 'marketplace' },
          courier: { connectionId: null, by: 'rules' },
          invoice: { connectionId: null, by: 'nobody' },
        }),
      })
    );
    expect([
      answerTo(a, 'locker'),
      answerTo(a, 'courier'),
      answerTo(a, 'invoice'),
      answerTo(a, 'shop'),
    ]).toEqual(['self', 'rules', 'none', undefined]);
  });

  it('should group accounts served the same way and put a broken one alone, first', () => {
    const broken = connection('broken', {
      way: served,
      status: 'needs_reauth',
      trouble: { kind: 'login', effects: ['orders-not-fetched'], salesSpaceIds: ['f'] },
    });
    const accounts = list(
      shop,
      box,
      inv,
      connection('b', { way: served }),
      connection('a', { way: served }),
      broken
    );
    expect(routesOf(accounts).map((r) => r.accounts.map((a) => a.id))).toEqual([
      ['broken'],
      ['a', 'b'],
      ['shop'],
    ]);
    expect(troublesOf(accounts).map((t) => t.account.id)).toEqual(['broken']);
  });

  it('should list helpers no order goes through and say whom a used one serves', () => {
    const idle = connection('idle', { enabledCapabilities: ['ShippingProviderManager'] });
    const accounts = list(shop, box, inv, idle, connection('m', { way: served }));
    expect(unusedOf(accounts).map((a) => a.id)).toEqual(['idle']);
    expect(servedBy(accounts, 'box').map((a) => a.id)).toEqual(['shop', 'm']);
  });

  it('should show a shared contract in both sales spaces and nothing else of the other sales space', () => {
    const accounts = list(
      { ...box, salesSpaceId: 'g', sharedWithSalesSpaceIds: ['f'] },
      connection('x', { salesSpaceId: 'g' })
    );
    expect(accountsOf(accounts, 'f').map((a) => a.id)).toEqual(['box']);
    expect(accountsOf(accounts, 'g').map((a) => a.id)).toEqual(['box', 'x']);
  });

  it('should keep the first sales space unnamed so the page can name it in the reader’s language', () => {
    const view = toSalesSpaceView({
      id: 'f',
      name: null,
      color: '#3a6fd0',
      isDefault: true,
      skippedSteps: [],
      setupPlan: null,
    });
    expect(view).toMatchObject({ name: null, draft: false, plan: EMPTY_PLAN });
  });

  it('should find a sales space without Polish letters', () => {
    expect(fold('Łódź Świece')).toBe('lodz swiece');
  });
});

describe('what a platform does', () => {
  it('should list the abilities in reading order, whatever the order of the manifest', () => {
    expect(
      abilitiesOf(['OrderSource', 'OfferManager', 'ShippingProviderManager', 'OfferCreator'])
    ).toEqual(['offers', 'orders', 'shipping']);
  });

  it('should tell invoices and receipts apart', () => {
    expect(abilitiesOf(['Fiscalization', 'Invoicing'])).toEqual(['invoices', 'receipts']);
    expect(abilitiesOf(['Invoicing'])).toEqual(['invoices']);
  });

  it('should not call it offers when a shop only publishes products and takes stock', () => {
    expect(
      abilitiesOf(['ProductMaster', 'InventoryMaster', 'ProductPublisher', 'OfferManager'])
    ).toEqual(['products', 'stock']);
  });
});

describe('ticking platforms', () => {
  const tile = (
    place: PlatformTile['place'],
    jobs: PlatformTile['jobs'],
    over: Partial<PlatformTile> = {}
  ): PlatformTile => ({
    wizard: {},
  code: 'X',
    place,
    jobs,
    ...over,
  });
  const store: TilePlatform = {
    platformType: 'store',
    name: 'Store',
    tile: tile('products', { products: 'p', orders: 'o' }),
  };
  const market: TilePlatform = {
    platformType: 'market',
    name: 'Market',
    tile: tile('sales', { orders: 'o', offers: 'f', products: 'p' }, { separateProducts: true }),
  };
  const all = [store, market];
  const ids = (): (() => string) => {
    let at = 0;
    return () => `i${(at += 1)}`;
  };

  it('should keep one connection for a shop ticked under two steps', () => {
    const id = ids();
    const sold = { ...salesSpace(), ...tick(salesSpace(), store, 1, 'sales', all, id) };
    const both = { ...sold, ...tick(sold, store, 1, 'products', all, id) };
    expect(both.plan.items).toEqual([
      { id: 'i1', platformType: 'store', roles: ['sales', 'products'] },
    ]);
    const less = tick(both, store, 0, 'sales', all, id);
    expect(less.plan.items).toEqual([{ id: 'i1', platformType: 'store', roles: ['products'] }]);
  });

  it('should make a second connection when one cannot do both jobs, shop first', () => {
    const id = ids();
    const sells = { ...salesSpace(), ...tick(salesSpace(), market, 1, 'sales', all, id) };
    const both = tick(sells, market, 1, 'products', all, id);
    expect(both.plan.items.map((i) => i.roles)).toEqual([['products'], ['sales']]);
  });

  it('should answer the step again when something is ticked after skipping it', () => {
    const skipped = salesSpace({ skipped: ['products', 'invoices'] });
    expect(tick(skipped, store, 1, 'products', all, ids()).skipped).toEqual(['invoices']);
  });

  it('should go on to one left behind when the last wizard is done', () => {
    const items = [
      { id: '1', platformType: 'store', roles: ['products' as const] },
      { id: '2', platformType: 'market', roles: ['sales' as const], connectionId: 'c' },
    ];
    const f = salesSpace({ plan: { ...EMPTY_PLAN, items } });
    expect(nextItem(f, '2')?.id).toBe('1');
    expect(nextItem(f, '1')).toBeUndefined();
    expect(waitingItems(f).map((i) => i.id)).toEqual(['1']);
  });
});
