/**
 * Sales space View
 *
 * What the connections page says about a sales space, worked out from the overview
 * read. Pure: the map, the list, the guide and the sales space row read the same
 * answers, so they cannot disagree.
 *
 * @module features/sales-spaces/lib
 */
import type { Platform, PlatformJob, PlatformPlace, PlatformTile } from '../../../shared/plugins';
import type {
  AccountWay,
  SalesSpace,
  OverviewConnection,
  ServiceChoice,
  SetupPlan,
  SetupPlanItem,
  TroubleKind,
} from '../api/sales-spaces.types';

export type Place = PlatformPlace;
/** The order the guide asks in. */
export const PLACES: readonly Place[] = ['sales', 'products', 'shipping', 'invoices'];
/** What serves an account: one answer each on the map, on the list and in the bar. */
export type Cell = Exclude<Place, 'sales'>;
export const CELLS: readonly Cell[] = ['products', 'shipping', 'invoices'];
export const CHOICES_OF: Record<Cell, readonly ServiceChoice[]> = {
  products: ['shop'],
  shipping: ['locker', 'courier'],
  invoices: ['invoice', 'receipt'],
};

/** `login` and `key` are broken: they differ in the repair. */
export type Live = 'ok' | 'login' | 'key' | 'off';

export interface Account {
  id: string;
  name: string;
  platformType: string;
  salesSpaceId: string | null;
  sharedWithSalesSpaceIds: readonly string[];
  capabilities: readonly string[];
  places: readonly Place[];
  live: Live;
  /** Since when it is in this state. `null`: it has never worked, or nobody recorded it. */
  since: string | null;
  ordersToday: number;
  lastOrderAt: string | null;
  issues: OverviewConnection['issues'];
  way: AccountWay | null;
  trouble: OverviewConnection['trouble'];
}

export interface SalesSpaceView {
  id: string;
  /** `null` only for the sales space that was never named by anybody. */
  name: string | null;
  color: string;
  /** Being added: it does not exist until it gets a name. */
  draft: boolean;
  skipped: readonly Place[];
  plan: SetupPlan;
}

export const EMPTY_PLAN: SetupPlan = { guide: false, items: [], marketplaceLabels: false };
export const NEW_SALES_SPACE_PLAN: SetupPlan = { ...EMPTY_PLAN, guide: true };

export function toSalesSpaceView(salesSpace: SalesSpace): SalesSpaceView {
  return {
    id: salesSpace.id,
    name: salesSpace.name,
    color: salesSpace.color,
    draft: false,
    skipped: salesSpace.skippedSteps,
    plan: salesSpace.setupPlan ?? EMPTY_PLAN,
  };
}

export function toAccount(connection: OverviewConnection): Account {
  const capabilities = connection.enabledCapabilities;
  const has = (capability: string): boolean => capabilities.includes(capability);
  const places: Place[] = [];
  if (has('ProductMaster')) places.push('products');
  else if (has('OrderSource') || has('OfferManager')) places.push('sales');
  if (has('ShippingProviderManager') && !has('OrderSource')) places.push('shipping');
  if (has('Invoicing') || has('Fiscalization')) places.push('invoices');
  const kind = connection.trouble?.kind;
  const live: Live =
    kind === 'login' || kind === 'key' ? kind : connection.status === 'active' ? 'ok' : 'off';
  return {
    id: connection.id,
    name: connection.name,
    platformType: connection.platformType,
    salesSpaceId: connection.salesSpaceId,
    sharedWithSalesSpaceIds: connection.sharedWithSalesSpaceIds,
    capabilities,
    places,
    live,
    since: connection.statusChangedAt,
    ordersToday: connection.ordersToday ?? 0,
    lastOrderAt: connection.lastOrderAt,
    issues: connection.issues,
    way: connection.way,
    trouble: connection.trouble,
  };
}

export const isBroken = (account: Account | undefined): boolean =>
  account?.live === 'login' || account?.live === 'key';

/** Its own accounts and the shared contracts it uses. */
export const accountsOf = (accounts: readonly Account[], salesSpaceId: string): Account[] =>
  accounts.filter((a) => a.salesSpaceId === salesSpaceId || a.sharedWithSalesSpaceIds.includes(salesSpaceId));
export const isSharedWith = (account: Account, salesSpaceId: string): boolean =>
  account.salesSpaceId !== salesSpaceId && account.sharedWithSalesSpaceIds.includes(salesSpaceId);

export const inPlace = (list: readonly Account[], place: Place): Account[] =>
  list.filter((a) => a.places.includes(place));
/** Accounts that bring orders. */
export const channelsOf = (list: readonly Account[]): Account[] =>
  list.filter((a) => a.way !== null);
/** What a step of the guide already has; a shop that brings orders is a place of sale too. */
/** What the map calls an account: by itself when it sells, by its first place when it serves. */
export const mapKeyOf = (account: Account): string => {
  const place = account.places.includes('sales') ? undefined : account.places[0];
  return place ? `${place}:${account.id}` : account.id;
};
export const connectedIn = (list: readonly Account[], place: Place): Account[] =>
  place === 'sales' ? channelsOf(list) : inPlace(list, place);

/* ------------------------------------------------------------ who serves an account */

/** The connection behind one answer, `none`, `self`, `rules` (several, by detailed rules) or undecided. */
export function answerTo(account: Account, choice: ServiceChoice): string | undefined {
  const serving = account.way?.[choice];
  if (!serving) return undefined;
  if (serving.by === 'nobody') return 'none';
  if (serving.by === 'marketplace') return serving.connectionId === null ? undefined : 'self';
  if (serving.connectionId !== null) return serving.connectionId;
  return serving.by === 'rules' ? 'rules' : undefined;
}

/** Shops of the sales space, besides the account's own, that can take its orders. */
export const otherShops = (list: readonly Account[], account: Account): Account[] =>
  list.filter((a) => account.way?.orders.otherShopIds.includes(a.id));

/** An answer with nothing to choose: the shop or the marketplace does it by itself. */
export function fixedBy(account: Account, cell: Cell): 'shop' | 'marketplace' | null {
  if (cell === 'products') return account.way?.shop.by === 'shop' ? 'shop' : null;
  if (cell === 'invoices') return null;
  const by = account.way?.locker;
  if (by?.by === 'shop') return 'shop';
  return by?.by === 'marketplace' && by.connectionId === null ? 'marketplace' : null;
}

/** The connections that serve an account, as the keys of the cards on the map. */
export function helpersOf(account: Account): string[] {
  const out = new Set<string>();
  if (fixedBy(account, 'products') !== null) out.add(`products:${account.id}`);
  for (const cell of CELLS) {
    if (fixedBy(account, cell) !== null) continue;
    for (const choice of CHOICES_OF[cell]) {
      const answer = answerTo(account, choice);
      if (answer !== undefined && answer !== 'none' && answer !== 'rules')
        out.add(`${cell}:${answer}`);
    }
  }
  return [...out];
}

export function isDecided(salesSpace: SalesSpaceView, account: Account, cell: Cell): boolean {
  if (fixedBy(account, cell) !== null || salesSpace.skipped.includes(cell)) return true;
  // A part that could not be read is not a question for the operator.
  if (CHOICES_OF[cell].some((choice) => account.way?.[choice].by === 'unknown')) return true;
  return CHOICES_OF[cell].some((choice) => answerTo(account, choice) !== undefined);
}

/* ------------------------------------------------------------ the plan: tick first, connect later */

export const waitingItems = (salesSpace: SalesSpaceView): SetupPlanItem[] =>
  salesSpace.plan.items.filter((item) => item.connectionId === undefined);

const canShip = (account: Account): boolean => fixedBy(account, 'shipping') === null;

/** Places with nothing in them and no "I do this elsewhere". A shop that ships by itself needs no carrier. */
export function missingPlaces(salesSpace: SalesSpaceView, accounts: readonly Account[]): Place[] {
  const list = accountsOf(accounts, salesSpace.id);
  const channels = channelsOf(list);
  const planned = waitingItems(salesSpace);
  const shipsByItself =
    salesSpace.plan.marketplaceLabels || (channels.length > 0 && !channels.some(canShip));
  return PLACES.filter(
    (place) =>
      connectedIn(list, place).length === 0 &&
      !salesSpace.skipped.includes(place) &&
      !planned.some((item) => item.roles.includes(place)) &&
      !(place === 'shipping' && shipsByItself)
  );
}

export function undecidedAccounts(salesSpace: SalesSpaceView, accounts: readonly Account[]): Account[] {
  const list = accountsOf(accounts, salesSpace.id);
  return channelsOf(list).filter(
    (a) =>
      a.live !== 'off' && CELLS.some((cell) => choosable(list, cell) && !isDecided(salesSpace, a, cell))
  );
}
/** With nothing to choose from, the question is "connect one", not "choose one". */
const choosable = (list: readonly Account[], cell: Cell): boolean => inPlace(list, cell).length > 0;

export const isComplete = (salesSpace: SalesSpaceView, accounts: readonly Account[]): boolean =>
  accountsOf(accounts, salesSpace.id).length > 0 &&
  missingPlaces(salesSpace, accounts).length === 0 &&
  waitingItems(salesSpace).length === 0 &&
  undecidedAccounts(salesSpace, accounts).length === 0;

/* ------------------------------------------------------------ rows of the list */

export interface Route {
  key: string;
  accounts: Account[];
}

/** Accounts served the same way share a row; a broken or switched-off one stands alone. */
export function routesOf(list: readonly Account[]): Route[] {
  const rows = new Map<string, Account[]>();
  for (const a of channelsOf(list)) {
    const key =
      a.live === 'ok'
        ? JSON.stringify(
            CELLS.map((c) => fixedBy(a, c) ?? CHOICES_OF[c].map((x) => answerTo(a, x) ?? ''))
          )
        : a.id;
    // Each shop is its own source of products.
    const own = a.live === 'ok' && fixedBy(a, 'products') !== null ? `${key}${a.id}` : key;
    rows.set(own, [...(rows.get(own) ?? []), a]);
  }
  const carrierBroken = (a: Account): boolean =>
    CHOICES_OF.shipping.some((x) => isBroken(list.find((b) => b.id === answerTo(a, x))));
  const rank = ([a]: Account[]): number =>
    isBroken(a)
      ? 0
      : carrierBroken(a)
        ? 1
        : a.live === 'off'
          ? 9
          : a.places.includes('products')
            ? 5
            : 2;
  return [...rows]
    .map(([key, accounts]) => ({
      key,
      accounts: accounts.sort((a, b) => a.name.localeCompare(b.name, 'pl')),
    }))
    .sort((a, b) => rank(a.accounts) - rank(b.accounts) || b.accounts.length - a.accounts.length);
}

/** Connected, and no order goes through it. */
export function unusedOf(list: readonly Account[]): Account[] {
  const channels = channelsOf(list);
  const used = new Set(channels.flatMap(helpersOf).map((key) => key.split(':')[1]));
  return list.filter((a) => a.way === null && !used.has(a.id));
}

/** Accounts a helper works for. */
export const servedBy = (list: readonly Account[], helperId: string): Account[] =>
  channelsOf(list).filter(
    (a) => a.id !== helperId && helpersOf(a).some((key) => key.endsWith(`:${helperId}`))
  );

export function activityOf(list: readonly Account[]): { today: number; lastAt: string | null } {
  return {
    today: list.reduce((sum, a) => sum + a.ordersToday, 0),
    lastAt:
      list
        .map((a) => a.lastOrderAt)
        .filter((at): at is string => at !== null)
        .sort()
        .at(-1) ?? null,
  };
}

/* ------------------------------------------------------------ faults */

export interface Trouble {
  account: Account;
  kind: TroubleKind;
}
const TROUBLE_ORDER: readonly TroubleKind[] = ['login', 'key', 'no-sales-space'];

export function troublesOf(list: readonly Account[]): Trouble[] {
  return list
    .flatMap((account) => (account.trouble ? [{ account, kind: account.trouble.kind }] : []))
    .sort((a, b) => TROUBLE_ORDER.indexOf(a.kind) - TROUBLE_ORDER.indexOf(b.kind));
}

/* ------------------------------------------------------------ platforms */

export interface TilePlatform {
  platformType: string;
  name: string;
  tile: PlatformTile;
}

export const tilePlatforms = (platforms: readonly Platform[]): TilePlatform[] =>
  platforms.flatMap(({ platformType, setupCard }) =>
    setupCard?.tile ? [{ platformType, name: setupCard.title, tile: setupCard.tile }] : []
  );

export const JOBS: readonly PlatformJob[] = ['products', 'offers', 'orders', 'labels', 'docs'];
export const JOB_OF: Record<Place, PlatformJob> = {
  sales: 'orders',
  products: 'products',
  shipping: 'labels',
  invoices: 'docs',
};

/**
 * What each capability gives the operator, in the order it is read. A shop also
 * publishes products and gets stock written back; those are not offers.
 */
const ABILITIES = [
  ['ProductMaster', 'products'],
  ['InventoryMaster', 'stock'],
  ['OfferCreator', 'offers'],
  ['OrderSource', 'orders'],
  ['ShippingProviderManager', 'shipping'],
  ['Invoicing', 'invoices'],
  ['Fiscalization', 'receipts'],
] as const;
export type Ability = (typeof ABILITIES)[number][1];

export const abilitiesOf = (capabilities: readonly string[]): Ability[] =>
  ABILITIES.filter(([capability]) => capabilities.includes(capability)).map(([, does]) => does);

/** A platform that does not say comes after those that do. */
const turnOf = ({ tile }: TilePlatform): number => tile.order ?? PLACES.length * 100;

/** Platforms that do a job; those whose main job it is come first. */
export function platformsFor(
  all: readonly TilePlatform[],
  job: PlatformJob | null
): TilePlatform[] {
  if (job === null) {
    return [...all].sort(
      (a, b) =>
        PLACES.indexOf(a.tile.place) - PLACES.indexOf(b.tile.place) ||
        turnOf(a) - turnOf(b)
    );
  }
  const home = (p: TilePlatform): number => (JOB_OF[p.tile.place] === job ? 0 : 1);
  return all
    .filter(
      (p) => p.tile.jobs[job] !== undefined && !(job === 'labels' && p.tile.place === 'sales')
    )
    .sort((a, b) => home(a) - home(b) || turnOf(a) - turnOf(b));
}

/** Everything a platform is ticked for where nobody asked step by step. */
export function rolesOf({ tile }: TilePlatform, productsOnly = false): Place[] {
  if (productsOnly) return ['products'];
  const sells = tile.jobs.orders !== undefined && (tile.place === 'sales' || !tile.ordersStartOff);
  return PLACES.filter((place) => {
    if (place === 'sales') return sells;
    if (place === tile.place) return true;
    return tile.place === 'products' && tile.jobs[JOB_OF[place]] !== undefined;
  });
}
/** A connection of its own for products, next to the one that sells (Amazon). */
export const isProductsOnly = (item: SetupPlanItem, platform: TilePlatform | undefined): boolean =>
  platform?.tile.separateProducts === true &&
  item.roles.length === 1 &&
  item.roles[0] === 'products';

/**
 * Change how many of a platform are ticked. In a step only that step's answer
 * changes: one shop ticked under two steps is still one connection.
 */
export function tick(
  salesSpace: SalesSpaceView,
  platform: TilePlatform,
  count: number,
  step: Place | undefined,
  order: readonly TilePlatform[],
  newId: () => string
): Pick<SalesSpaceView, 'plan' | 'skipped'> {
  const productsOnly = step === 'products' && platform.tile.separateProducts === true;
  const same = (item: SetupPlanItem): boolean =>
    item.platformType === platform.platformType && isProductsOnly(item, platform) === productsOnly;
  // A plan that is finished is history: a new one starts empty.
  const before = waitingItems(salesSpace).length > 0 ? salesSpace.plan.items : [];
  const mine = before.filter((item) => same(item) && item.connectionId === undefined);
  const roles = rolesOf(platform, productsOnly);
  const make = (wanted: Place[]): SetupPlanItem => ({
    id: newId(),
    platformType: platform.platformType,
    roles: wanted,
  });
  const next: SetupPlanItem[] = [];
  if (step === undefined) {
    for (let i = 0; i < count; i += 1) next.push(mine[i] ?? make(roles));
  } else {
    const on = mine.filter((item) => item.roles.includes(step)).slice(0, count);
    const free = mine.filter((item) => !item.roles.includes(step));
    while (on.length < count && free.length > 0) on.push(free.shift() as SetupPlanItem);
    for (const item of mine) {
      const kept = on.includes(item)
        ? [...new Set([...item.roles, step])]
        : item.roles.filter((role) => role !== step);
      if (kept.length > 0) next.push({ ...item, roles: kept });
    }
    for (let i = on.length; i < count; i += 1) next.push(make([step]));
  }
  // The shop goes first: the wizards after it can point at its products.
  const turn = (item: SetupPlanItem): number => {
    const of = order.find((p) => p.platformType === item.platformType);
    const place = isProductsOnly(item, of) ? 'products' : of?.tile.place ?? 'invoices';
    return (['products', 'sales', 'shipping', 'invoices'] as Place[]).indexOf(place);
  };
  const items = [
    ...before.filter((item) => !same(item) || item.connectionId !== undefined),
    ...next,
  ]
    .map((item, at) => ({ item, at }))
    .sort((a, b) => turn(a.item) - turn(b.item) || a.at - b.at)
    .map(({ item }) => item);
  const answered = step ? [step] : roles;
  return {
    plan: { ...salesSpace.plan, items },
    skipped: count > 0 ? salesSpace.skipped.filter((place) => !answered.includes(place)) : salesSpace.skipped,
  };
}

/** The next one to connect: after this one, or an earlier one that was left. */
export function nextItem(salesSpace: SalesSpaceView, currentId: string | undefined): SetupPlanItem | undefined {
  const items = salesSpace.plan.items;
  const at = items.findIndex((item) => item.id === currentId);
  return [...items.slice(at + 1), ...items.slice(0, Math.max(at, 0))].find(
    (item) => item.connectionId === undefined && item.id !== currentId
  );
}

/** "Allegro", or "Allegro 2" when several were ticked. */
export function itemName(
  salesSpace: SalesSpaceView,
  item: SetupPlanItem,
  platforms: readonly TilePlatform[]
): string {
  const platform = platforms.find((p) => p.platformType === item.platformType);
  const name = platform?.name ?? item.platformType;
  const same = salesSpace.plan.items.filter((x) => x.platformType === item.platformType);
  return same.length > 1 ? `${name} ${same.indexOf(item) + 1}` : name;
}

/** Search without case and without Polish letters. */
export const fold = (text: string): string =>
  text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l');
