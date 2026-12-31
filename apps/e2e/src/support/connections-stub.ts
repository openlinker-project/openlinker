/**
 * The API behind the sales spaces page, in memory
 *
 * The same companies and accounts the approved mockup draws
 * (`docs/plans/mockups/connections-one-page/`), answered the way
 * `GET /sales-spaces/overview` and its writes answer. No platform is ever called.
 *
 * @module support
 */
import type { BrowserContext, Route } from '@playwright/test';

export const WEB = 'http://localhost:5467';
export const STUB_API = 'http://localhost:3999';

type Trouble = { kind: 'login' | 'key' | 'no-sales-space'; effects: string[]; salesSpaceIds: string[] };
type Serving = { connectionId: string | null; by: string };
type Way = Record<'shop' | 'locker' | 'courier' | 'invoice' | 'receipt', Serving> & {
  rules: { shipping: boolean; documents: boolean };
  orders: { onlyToShop: boolean; otherShopIds: string[] };
};
export interface StubConnection {
  id: string;
  name: string;
  platformType: string;
  status: string;
  statusChangedAt: string | null;
  enabledCapabilities: string[];
  salesSpaceId: string | null;
  sharedWithSalesSpaceIds: string[];
  ordersToday: number;
  lastOrderAt: string | null;
  issues: string | null;
  way: Way | null;
  trouble: Trouble | null;
}
interface PlanItem {
  id: string;
  platformType: string;
  roles: string[];
  connectionId?: string;
}
interface StubSalesSpace {
  id: string;
  name: string | null;
  color: string;
  isDefault: boolean;
  skippedSteps: string[];
  setupPlan: { guide: boolean; marketplaceLabels: boolean; items: PlanItem[] } | null;
}
export interface Install {
  salesSpaces: StubSalesSpace[];
  connections: StubConnection[];
  oms: null;
}

const SHOP = ['ProductMaster', 'InventoryMaster', 'OrderSource', 'OrderProcessorManager'];
const CAPABILITIES: Readonly<Record<string, readonly string[]>> = {
  prestashop: SHOP,
  woocommerce: SHOP,
  shopify: [...SHOP, 'ShippingProviderManager'],
  shoper: ['ProductMaster', 'InventoryMaster', 'OrderProcessorManager'],
  'subiekt-gt': [...SHOP, 'Invoicing'],
  allegro: ['OrderSource', 'OfferManager', 'ShippingProviderManager'],
  erli: ['OrderSource', 'OfferManager'],
  amazon: ['OrderSource', 'OfferManager'],
  inpost: ['ShippingProviderManager'],
  'inpost-vonhalsky': ['OfferManager'],
  dpd: ['ShippingProviderManager'],
  dhl: ['ShippingProviderManager'],
  furgonetka: ['ShippingProviderManager'],
  infakt: ['Invoicing'],
  ksef: ['Invoicing'],
  'subiekt-nexo': ['Invoicing'],
  eparagony: ['Fiscalization'],
};
/** What a platform can do and a new connection does not start with; the tiles say it. */
const ALSO_SUPPORTS: Readonly<Record<string, readonly string[]>> = {
  allegro: ['OfferCreator'],
  erli: ['OfferCreator'],
  amazon: ['OfferCreator', 'ProductMaster', 'InventoryMaster'],
  shoper: ['OrderSource'],
  eparagony: ['Invoicing'],
};
const CHOOSES_CARRIER = new Set(['allegro', 'erli', 'shoper', 'shopify']);
const ADAPTER_KEYS: Readonly<Record<string, string>> = {
  'inpost-vonhalsky': 'inpost.vonhalsky.v1',
  'subiekt-gt': 'subiekt.gt.v1',
  'subiekt-nexo': 'subiekt.nexo.v1',
};
const COLORS = '#3a6fd0 #c98a1b #7a5cc7 #3f8f5b #c2416b #87644a #1f8a8c #b45fb0 #7f8a2c #2f93c8 #b8573b #5f6b7c'.split(' ');

const has = (capability: string) => (c: StubConnection): boolean =>
  c.enabledCapabilities.includes(capability);
const isCarrier = (c: StubConnection): boolean =>
  has('ShippingProviderManager')(c) && !has('OrderSource')(c) && !has('ProductMaster')(c);

const at = (time: string, day = 0): string => {
  const date = new Date();
  const [hours, minutes] = time.split(':').map(Number);
  date.setDate(date.getDate() + day);
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
};

interface Extra {
  id?: string;
  kind?: 'login' | 'key';
  since?: string;
  n?: number;
  at?: string;
  when?: string;
}
let made = 0;
function connection(platformType: string, name: string, salesSpaceId: string | null, x: Extra = {}): StubConnection {
  const enabledCapabilities = [...(CAPABILITIES[platformType] ?? [])];
  const issues = enabledCapabilities.some((c) => c === 'Invoicing' || c === 'Fiscalization');
  made += 1;
  return {
    id: x.id ?? `00000000-0000-4000-8000-${String(made).padStart(12, '0')}`,
    name,
    platformType,
    status: x.kind === 'login' ? 'needs_reauth' : x.kind === 'key' ? 'error' : 'active',
    statusChangedAt: x.since ?? null,
    enabledCapabilities,
    salesSpaceId,
    sharedWithSalesSpaceIds: [],
    ordersToday: x.n ?? 0,
    lastOrderAt: x.at ?? null,
    issues: issues ? (x.when ?? 'manual') : null,
    way: null,
    trouble: null,
  };
}

const by = (id?: string): Serving =>
  id === undefined ? { connectionId: null, by: 'not-chosen' } : { connectionId: id, by: 'choice' };
interface Chosen {
  shop?: string;
  locker?: string;
  courier?: string;
  invoice?: string;
  receipt?: string;
}
function wayOf(c: StubConnection, chosen: Chosen = {}): Way {
  const isShop = has('ProductMaster')(c);
  const fixed = CHOOSES_CARRIER.has(c.platformType)
    ? null
    : { connectionId: null, by: isShop ? 'shop' : 'marketplace' };
  return {
    shop: isShop ? { connectionId: c.id, by: 'shop' } : by(chosen.shop),
    locker: fixed ?? by(chosen.locker),
    courier: fixed ?? by(chosen.courier),
    invoice: by(chosen.invoice),
    receipt: by(chosen.receipt),
    rules: { shipping: false, documents: false },
    orders: { onlyToShop: true, otherShopIds: [] },
  };
}
function breakDown(c: StubConnection, kind: Trouble['kind'], salesSpaceIds: string[]): void {
  const effects = has('OrderSource')(c) ? ['orders-not-fetched', 'offers-not-updated'] : ['labels-not-printed'];
  c.trouble = { kind, effects: kind === 'no-sales-space' ? [] : effects, salesSpaceIds };
}
const salesSpace = (id: string, name: string, color = COLORS[0]): StubSalesSpace => ({
  id,
  name,
  color,
  isDefault: false,
  skippedSteps: [],
  setupPlan: null,
});

function oneShop(broken = false): Install {
  const shop = connection('prestashop', 'mojsklep.pl', 'shop', { n: 4, at: at('10:52') });
  const allegro = connection(
    'allegro',
    'moj_sklep',
    'shop',
    broken ? { kind: 'login', since: at('18:40', -1) } : { n: 12, at: at('11:05') }
  );
  const erli = connection('erli', 'Erli', 'shop', { n: 3, at: at('10:31') });
  const inpost = connection('inpost', 'InPost', 'shop');
  const infakt = connection('infakt', 'inFakt', 'shop', { when: 'auto-on-paid' });
  const chosen = { shop: shop.id, locker: inpost.id, courier: inpost.id, invoice: infakt.id };
  for (const c of [shop, allegro, erli]) c.way = wayOf(c, chosen);
  if (broken) breakDown(allegro, 'login', ['shop']);
  return { salesSpaces: [salesSpace('shop', 'Mój sklep')], connections: [shop, allegro, erli, inpost, infakt], oms: null };
}

/** The mockup's own way of making up today's orders, so the numbers match. */
function busy(c: StubConnection): StubConnection {
  if (c.status !== 'active' || !has('OrderSource')(c)) return c;
  const h = [...c.name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9973, 7);
  c.ordersToday = 2 + (h % 23);
  c.lastOrderAt = at(`${10 + (h % 2)}:${String(h % 2 ? h % 16 : 20 + (h % 39)).padStart(2, '0')}`);
  return c;
}

type Row = readonly [platformType: string, name: string, extra?: Extra];
function manySalesSpaces(): Install {
  const paid: Extra = { when: 'auto-on-paid' };
  const inpost = connection('inpost', 'Nasz InPost', null, { id: 'sh-ip' });
  const dpd = connection('dpd', 'Nasze DPD', null, { id: 'sh-dpd', kind: 'key', since: at('09:30') });
  const all: Install = { salesSpaces: [], connections: [inpost, dpd], oms: null };
  const several = (n: number, name: string): Row[] =>
    Array.from({ length: n }, (_, i): Row => ['allegro', `${name}${i + 1}`]);
  const add = (id: string, name: string, rows: readonly Row[], shared: StubConnection[] = []): void => {
    all.salesSpaces.push(salesSpace(id, name, COLORS[all.salesSpaces.length % COLORS.length]));
    for (const c of shared) c.sharedWithSalesSpaceIds.push(id);
    const own = rows.map(([type, rowName, extra]) => busy(connection(type, rowName, id, extra)));
    const carrier = own.find(isCarrier)?.id;
    for (const c of own.filter(has('OrderSource'))) {
      c.way = wayOf(c, {
        shop: own.find(has('ProductMaster'))?.id,
        locker: shared[0]?.id ?? carrier,
        courier: shared[1]?.id ?? shared[0]?.id ?? carrier,
        invoice: own.find(has('Invoicing'))?.id,
        receipt: own.find(has('Fiscalization'))?.id,
      });
      if (c.status === 'needs_reauth') breakDown(c, 'login', [id]);
    }
    all.connections.push(...own);
  };
  add('kowalski', 'Grupa Kowalski', [
    ['prestashop', 'kowalski.pl'], ['prestashop', 'kowalski-outlet.pl'],
    ['allegro', 'kowalski_pl'], ['allegro', 'kowalski_dom'],
    ['allegro', 'kowalski_ogrod', { kind: 'login', since: at('08:42') }], ['allegro', 'kowalski_outlet'],
    ['erli', 'Erli Dom'], ['erli', 'Erli Ogród'], ['erli', 'Erli Hurt'],
    ['inpost', 'InPost Główny'], ['inpost', 'InPost Outlet'], ['inpost', 'InPost Hurt'], ['inpost', 'InPost Sezon'], ['inpost', 'InPost Zwroty'],
    ['infakt', 'inFakt Główny', paid], ['infakt', 'inFakt Outlet', paid], ['infakt', 'inFakt Hurt', paid],
  ]);
  const named = (name: string): StubConnection => {
    const found = all.connections.find((c) => c.name === name);
    if (!found) throw new Error(`No connection ${name}`);
    return found;
  };
  const outlet = { locker: named('InPost Outlet').id, courier: named('InPost Outlet').id, invoice: named('inFakt Outlet').id };
  named('kowalski_outlet').way = wayOf(named('kowalski_outlet'), { shop: named('kowalski-outlet.pl').id, ...outlet });
  Object.assign(named('kowalski-outlet.pl').way ?? {}, { invoice: by(outlet.invoice) });
  const wholesale = by(named('InPost Hurt').id);
  Object.assign(named('Erli Hurt').way ?? {}, { locker: wholesale, courier: wholesale, invoice: by(named('inFakt Hurt').id) });
  add('moto', 'Moto-Części', [['shoper', 'motoczesci.pl'], ...several(15, 'moto_'), ['infakt', 'inFakt Moto', paid]], [inpost, dpd]);
  add('janina', 'Sklep Janina', [
    ['shoper', 'janina.pl'], ['allegro', 'janina_pl'], ['allegro', 'janina_outlet'], ['erli', 'Janina Erli'],
    ['dhl', 'DHL Janina'], ['furgonetka', 'Furgonetka Janina'], ['infakt', 'inFakt Janina', paid], ['eparagony', 'eparagony.pl Janina', paid],
  ]);
  add('barbara', 'Sklep Barbara', [['woocommerce', 'barbara.pl'], ['allegro', 'barbara_sklep'], ['amazon', 'Barbara Amazon'], ['subiekt-nexo', 'Subiekt Barbara', paid]], [inpost]);
  add('wojskowy', 'Sklep Wojskowy', [['subiekt-gt', 'Subiekt Wojskowy', paid], ...several(3, 'wojskowy_'), ['inpost', 'InPost Wojskowy']]);
  add('ogrod', 'Ogród Pana Jana', [['woocommerce', 'ogrodjana.pl'], ['allegro', 'ogrod_jana'], ['infakt', 'inFakt Ogród', paid]], [inpost, dpd]);
  add('herbata', 'Herbaciarnia Liść', [['shopify', 'lisc.myshopify.com'], ['allegro', 'herbaciarnia_lisc'], ['ksef', 'KSeF Liść', paid]], [inpost, dpd]);
  add('ceramika', 'Ceramika Kasia', [['shoper', 'ceramikakasia.pl'], ['erli', 'Kasia Erli'], ['infakt', 'inFakt Kasia', paid]], [inpost]);
  add('zoo', 'Zoo Market', [['prestashop', 'zoomarket.pl'], ['allegro', 'zoo_market'], ['inpost', 'InPost Zoo'], ['infakt', 'inFakt Zoo', paid]]);
  breakDown(dpd, 'key', dpd.sharedWithSalesSpaceIds);
  const nobodys = connection('allegro', 'allegro_test', null);
  nobodys.way = wayOf(nobodys);
  breakDown(nobodys, 'no-sales-space', []);
  all.connections.push(nobodys);
  return all;
}

function halfway(): Install {
  const all = oneShop();
  const [shop] = all.connections;
  shop.way = wayOf(shop);
  all.connections = [shop];
  const items: [string, string][] = [['prestashop', 'products'], ['allegro', 'sales'], ['erli', 'sales'], ['inpost', 'shipping'], ['infakt', 'invoices']];
  all.salesSpaces[0].setupPlan = {
    guide: true,
    marketplaceLabels: false,
    items: items.map(([platformType, role], i) => ({
      id: `it${i}`,
      platformType,
      roles: [role],
      ...(i === 0 ? { connectionId: shop.id } : {}),
    })),
  };
  return all;
}

/** Named as in the mockup's own `?state=`. */
export const INSTALLS = {
  start: (): Install => ({ salesSpaces: [], connections: [], oms: null }),
  sklep: (): Install => oneShop(),
  awaria: (): Install => oneShop(true),
  firmy: manySalesSpaces,
  kreator: halfway,
} as const;
export type InstallName = keyof typeof INSTALLS;

const base64 = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
const TOKEN = `${base64({ alg: 'none' })}.${base64({ sub: 'u', exp: 4102444800 })}.x`;
const ME = {
  id: 'u',
  username: 'admin',
  email: null,
  role: 'admin',
  permissions: ['connections:write', 'orders:write', 'listings:write', 'products:write'],
};

export interface Stub {
  readonly install: Install;
  /** Platforms whose login data is refused until it is replaced. */
  readonly refuses: Set<string>;
  /** `true`: the person said no on the marketplace's own login page. */
  loginDenied: boolean;
}

type Body = Record<string, unknown>;

/** Answers every API call of this browser context from `name`. */
export async function stubApi(context: BrowserContext, name: InstallName): Promise<Stub> {
  made = 0;
  const install = INSTALLS[name]();
  const stub: Stub = { install, refuses: new Set(), loginDenied: false };
  let login: Body = {};

  const findSalesSpace = (id: unknown): StubSalesSpace | undefined => install.salesSpaces.find((f) => f.id === id);
  const find = (id: string): StubConnection | undefined => install.connections.find((c) => c.id === id);
  /** An answer with one candidate needs no choice, as in the engine. */
  const settle = (salesSpaceId: string): void => {
    const mine = install.connections.filter((c) => c.salesSpaceId === salesSpaceId || c.sharedWithSalesSpaceIds.includes(salesSpaceId));
    const only = (test: (c: StubConnection) => boolean): string | undefined => {
      const found = mine.filter(test);
      return found.length === 1 ? found[0].id : undefined;
    };
    for (const c of mine.filter(has('OrderSource'))) {
      const carrier = only(isCarrier);
      c.way = wayOf(c, { shop: only(has('ProductMaster')), locker: carrier, courier: carrier, invoice: only(has('Invoicing')), receipt: only(has('Fiscalization')) });
    }
  };
  const full = (c: StubConnection): Body => ({
    ...c,
    config: {},
    supportedCapabilities: c.enabledCapabilities,
    credentialsBacked: true,
    createdAt: at('10:00'),
    updatedAt: at('10:00'),
  });
  const create = (body: Body): StubConnection => {
    const salesSpaceId = (body.salesSpaceId as string | undefined) ?? (install.salesSpaces.length === 1 ? install.salesSpaces[0].id : null);
    const c = connection(String(body.platformType), String(body.name), salesSpaceId);
    if (Array.isArray(body.enabledCapabilities)) c.enabledCapabilities = body.enabledCapabilities as string[];
    install.connections.push(c);
    const item = findSalesSpace(salesSpaceId)?.setupPlan?.items.find((i) => i.id === body.setupItemId);
    if (item) item.connectionId = c.id;
    if (salesSpaceId !== null) settle(salesSpaceId);
    return c;
  };

  const answer = (method: string, path: string, body: Body, archived: boolean): unknown => {
    if (path === '/auth/refresh' || path === '/auth/login') return { access_token: TOKEN };
    if (path === '/auth/me') return ME;
    if (path === '/system/config') return { demoMode: false };
    if (path === '/sales-spaces/overview') return install;
    if (path === '/sales-spaces' && method === 'GET') return install.salesSpaces;
    if (path === '/sales-spaces') {
      const added = { ...salesSpace(`f${install.salesSpaces.length + 1}`, '', COLORS[install.salesSpaces.length]), ...body } as StubSalesSpace;
      install.salesSpaces.push(added);
      return added;
    }
    if (path === '/connections' && method === 'GET') return archived ? [] : install.connections.map(full);
    if (path === '/connections') return full(create(body));
    if (path === '/adapters') {
      return Object.entries(CAPABILITIES).map(([platformType, enabled]) => ({
        adapterKey: ADAPTER_KEYS[platformType] ?? platformType,
        platformType,
        displayName: platformType,
        version: '1',
        isDefault: true,
        supportedCapabilities: [...enabled, ...(ALSO_SUPPORTS[platformType] ?? [])],
      }));
    }
    if (path.endsWith('/bank-accounts')) {
      return [
        { id: 'b1', accountNumber: 'PL61 1090 1014 0000 0712 1981 2874', bankName: 'mBank', isDefault: true },
        { id: 'b2', accountNumber: 'PL27 1140 2004 0000 3002 0135 5387', bankName: 'ING', isDefault: false },
      ];
    }
    if (path.endsWith('/oauth/connect')) {
      login = { ...body, platformType: path.split('/')[2] };
      return { authorizationUrl: `${WEB}/__login?platform=${String(login.platformType)}`, state: 'st1' };
    }

    const patchedSalesSpace = /^\/sales-spaces\/([^/]+)$/.exec(path);
    if (patchedSalesSpace && method === 'PATCH') {
      const target = findSalesSpace(patchedSalesSpace[1]);
      if (!target) return undefined;
      const connected = new Map(target.setupPlan?.items.map((i) => [i.id, i.connectionId]));
      Object.assign(target, body);
      for (const item of target.setupPlan?.items ?? []) item.connectionId ??= connected.get(item.id);
      return target;
    }
    const share = /^\/connections\/([^/]+)\/sales-space-shares\/([^/]+)$/.exec(path);
    if (share) {
      const c = find(share[1]);
      if (!c) return undefined;
      c.sharedWithSalesSpaceIds = c.sharedWithSalesSpaceIds.filter((id) => id !== share[2]);
      if (method === 'PUT') c.sharedWithSalesSpaceIds.push(share[2]);
      settle(share[2]);
      return {};
    }
    const one = /^\/connections\/([^/]+)(?:\/([a-z-]+))?$/.exec(path);
    const c = one && find(one[1]);
    if (!one || !c) return undefined;
    if (one[2] === 'test') {
      if (!stub.refuses.has(c.platformType)) return { success: true, outcome: 'ok', message: 'ok', latencyMs: 12 };
      c.status = 'error';
      breakDown(c, 'key', [c.salesSpaceId ?? '']);
      return { success: false, outcome: 'unauthorized', message: 'x', latencyMs: 3 };
    }
    if (one[2] === 'credentials') {
      stub.refuses.delete(c.platformType);
      c.status = 'active';
      c.trouble = null;
      return {};
    }
    if (one[2] === 'sales-space') {
      c.salesSpaceId = String(body.salesSpaceId);
      c.trouble = null;
      return {};
    }
    if (one[2] === 'service-choices') {
      const now = c.way ?? wayOf(c);
      for (const [key, value] of Object.entries(body as Record<keyof Chosen, string>)) {
        now[key as keyof Chosen] =
          value === 'none' ? { connectionId: null, by: 'nobody' } : by(value === 'self' ? c.id : value);
      }
      c.way = now;
      return {};
    }
    if (method === 'GET' && one[2] === undefined) return full(c);
    if (method === 'PATCH') return full(Object.assign(c, body));
    return undefined;
  };

  await context.route(`${STUB_API}/**`, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/v1/, '');
    const headers = {
      'access-control-allow-origin': WEB,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization, content-type, x-csrf-token',
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const body = (request.postDataJSON() ?? {}) as Body;
    if (path.includes('/oauth/callback')) {
      if (stub.loginDenied) return route.fulfill({ status: 400, headers, json: { message: 'denied' } });
      const c = create({ ...login, name: login.connectionName });
      return route.fulfill({ headers, json: { message: 'ok', connectionId: c.id, connectionName: c.name } });
    }
    const json = answer(request.method(), path, body, url.searchParams.get('status') === 'archived');
    return json === undefined
      ? route.fulfill({ status: 404, headers, json: { message: 'not stubbed' } })
      : route.fulfill({ headers, json });
  });
  // The marketplace's own login page: comes straight back, as the real one does.
  await context.route(`${WEB}/__login*`, async (route) => {
    const platform = new URL(route.request().url()).searchParams.get('platform') ?? '';
    const said = stub.loginDenied ? 'error=access_denied' : 'code=c';
    await route.fulfill({ status: 302, headers: { location: `${WEB}/integrations/${platform}/connect/callback?${said}&state=st1` } });
  });
  return stub;
}
