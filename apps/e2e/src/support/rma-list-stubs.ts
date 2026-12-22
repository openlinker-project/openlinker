/**
 * RMA v2: the returns list's reads, stubbed with the mockup's own rows (#4624
 * E7), so the pixel-parity check compares the screen and not the data. Each row
 * carries the facts that make the app derive the mockup's "next step" and
 * deadline; the mockup's wording is the app's own (see `rma-data.ts`).
 *
 * @module support
 */
import type { Page, Route } from '@playwright/test';
import { RMA_MOCKUP_NOW } from './rma-v2-constants';
import { stubProductImages } from './rma-receive-stubs';

const DAY = 86_400_000;
const at = (days: number): string =>
  new Date(new Date(RMA_MOCKUP_NOW).getTime() + days * DAY).toISOString();
/** A deadline on a calendar day, at the mockup clock's hour. */
const on = (isoDay: string): string => `${isoDay}T10:00:00.000Z`;

const CHANNELS = [
  'Allegro',
  'Shoper',
  'Erli',
  'WooCommerce',
  'PrestaShop',
  'Amazon',
  'Shopify',
] as const;
export type Channel = (typeof CHANNELS)[number];
export const connectionId = (c: Channel): string =>
  `00000000-0000-4000-8000-00000000000${CHANNELS.indexOf(c) + 1}`;

interface Row {
  number: string;
  channel: Channel;
  product: string;
  image?: string;
  more?: number;
  buyer?: string;
  amount?: number;
  kind?: 'return' | 'complaint';
  complaint?: { deadlineAt: string; deadlineEffect?: string; itemReturn?: string | null };
  received?: number;
  restocked?: number;
  advised?: number;
  refundDueAt?: string;
  orphan?: boolean;
  restockBlocked?: boolean;
  rawStatus?: string;
}

function item(r: Row): Record<string, unknown> {
  const received = r.received ?? 1;
  return {
    id: `ret-${r.number}`,
    sourceConnectionId: connectionId(r.channel),
    externalReturnId: r.number,
    internalOrderId: r.orphan ? null : `ord-${r.number}`,
    externalOrderId: r.orphan ? null : r.number,
    origin: 'source_ingested',
    bucket: r.orphan ? 'orphan' : 'attributed',
    rawStatus: r.rawStatus ?? 'DELIVERED',
    openedAt: at(-3),
    authorizedAt: r.rawStatus === 'REQUESTED' ? null : at(-3),
    declinedAt: null,
    closedAt: null,
    sourceCancelledAt: null,
    kind: r.kind ?? 'return',
    complaint: r.complaint
      ? {
          deadlineAt: r.complaint.deadlineAt,
          deadlineEffect: r.complaint.deadlineEffect ?? null,
          customerWants: 'refund',
          itemReturn: r.complaint.itemReturn === undefined ? 'free_label' : r.complaint.itemReturn,
          itemReturnAt: null,
          decision: null,
          decisionAt: null,
          decisionMessage: null,
        }
      : null,
    exchange: null,
    createdAt: at(-3),
    updatedAt: at(-1),
    counters: {
      lineCount: 1 + (r.more ?? 0),
      notReturnedLineCount: 0,
      quantityAdvised: r.advised ?? received,
      notReturnedQuantityAdvised: 0,
      quantityReceived: received,
      quantityRestocked: r.restocked ?? received,
      quantityScrapped: 0,
    },
    restockBlocked: r.restockBlocked ?? false,
    summary: {
      number: r.number,
      product: r.product,
      more: r.more ?? 0,
      imageUrl: r.image ? `/products/${r.image}/images/0` : null,
      amount: r.amount ?? null,
      currency: 'PLN',
      buyer: r.buyer ?? null,
      refundDueAt: r.refundDueAt ?? null,
    },
  };
}

const TODO: Row[] = [
  {
    number: 'A-4471-Z1',
    channel: 'Allegro',
    product: 'Koszulka Adidas Essentials, M',
    more: 1,
    image: 'p-shirt',
    buyer: 'Anna Kowalska',
    amount: 197.99,
    refundDueAt: at(2),
  },
  {
    number: 'S-1088-R1',
    channel: 'Shoper',
    product: 'Kurtka zimowa Helly Hansen, L',
    buyer: 'Piotr Zieliński',
    amount: 459,
    kind: 'complaint',
    received: 0,
    complaint: { deadlineAt: at(3), deadlineEffect: 'deemed-accepted' },
  },
  {
    number: 'E-2291-Z1',
    channel: 'Erli',
    product: 'Kubek emaliowany 300 ml',
    more: 1,
    image: 'p-mug',
    buyer: 'Kamil Wrona',
    amount: 29.98,
    advised: 2,
    received: 3,
    restocked: 2,
    refundDueAt: at(7),
  },
  {
    number: 'W-5530-Z1',
    channel: 'WooCommerce',
    product: 'Wiertarko-wkrętarka Bosch GSR 12V-15',
    image: 'p-drill',
    buyer: 'Ewa Dąbrowska',
    amount: 499,
    restockBlocked: true,
    refundDueAt: on('2026-12-30'),
  },
  {
    number: 'AZ-8812-Z1',
    channel: 'Amazon',
    product: 'Aparat Canon PowerShot SX740 HS',
    image: 'p-canon',
    buyer: 'Tomasz Nowicki',
    amount: 1449,
    refundDueAt: on('2027-01-02'),
  },
  {
    number: 'A-4588-R1',
    channel: 'Allegro',
    product: 'Aparat Canon PowerShot SX740 HS',
    image: 'p-canon',
    buyer: 'Tomasz Nowicki',
    amount: 1449,
    kind: 'complaint',
    received: 0,
    complaint: { deadlineAt: on('2026-12-30'), itemReturn: null },
  },
  {
    number: 'SH-2240',
    channel: 'Shopify',
    product: 'Koszulka Adidas Essentials, M',
    image: 'p-shirt',
    buyer: 'Ola Nowak',
    amount: 129,
    received: 0,
    rawStatus: 'REQUESTED',
  },
  {
    number: 'PS-1042-Z1',
    channel: 'PrestaShop',
    product: 'Mydło naturalne, klasyczne',
    image: 'p-soap',
    buyer: 'Karolina Sowa',
    amount: 39.8,
    refundDueAt: on('2026-12-29'),
  },
  {
    number: 'A-4519-Z1',
    channel: 'Allegro',
    product: 'Koszulka Adidas Essentials, M',
    image: 'p-shirt',
    orphan: true,
  },
];
const DISPUTE: Row[] = [
  {
    number: 'A-4502-R1',
    channel: 'Allegro',
    product: 'Plecak miejski Herschel',
    buyer: 'Marta Lis',
    amount: 249,
    kind: 'complaint',
    received: 0,
    rawStatus: 'DISPUTE',
    complaint: { deadlineAt: at(1) },
  },
];
const TAB_COUNTS = { todo: 9, dispute: 1, transit: 6, closed: 214 };

export type ListStub = 'ready' | 'empty' | 'loading' | 'error';

const json = (route: Route, body: unknown): Promise<void> =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

function page_(rows: Row[], tabCounts: typeof TAB_COUNTS): Record<string, unknown> {
  return {
    items: rows.map(item),
    total: rows.length,
    limit: 50,
    offset: 0,
    counts: {
      total: rows.length,
      orphan: rows.filter((r) => r.orphan).length,
      attributed: rows.filter((r) => !r.orphan).length,
    },
    stageCounts: null,
    segmentCounts: null,
    tabCounts,
  };
}

export async function stubListReads(page: Page, mode: ListStub): Promise<void> {
  await stubProductImages(page);
  await stubConnections(page);
  await page.route(/\/v1\/returns(\?.*)?$/, (route) => {
    if (mode === 'loading') return new Promise<void>(() => undefined);
    if (mode === 'error')
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"message":"stub"}',
      });
    if (mode === 'empty')
      return json(route, page_([], { todo: 0, dispute: 1, transit: 6, closed: 214 }));
    const tab = new URL(route.request().url()).searchParams.get('tab') ?? 'todo';
    return json(route, page_(tab === 'dispute' ? DISPUTE : tab === 'todo' ? TODO : [], TAB_COUNTS));
  });
}

/** The sales channels the mockup names, as connections. */
function connection(name: Channel): Record<string, unknown> {
  // Allegro refunds from OpenLinker are opt-in per connection (#4624 E2).
  const optIn = name === 'Allegro' ? { refundsEnabled: true } : {};
  return {
    id: connectionId(name),
    platformType: name.toLowerCase(),
    name,
    status: 'active',
    config: optIn,
    credentialsBacked: true,
    credentialsStored: true,
    archivable: true,
    adapterKey: null,
    // The shop an exchange order goes to: the one channel that takes orders in.
    enabledCapabilities:
      name === 'PrestaShop' ? ['OrderSource', 'OrderProcessorManager'] : ['OrderSource'],
    supportedCapabilities: ['OrderSource'],
    variantGrouping: null,
    defaultRateLimit: null,
    createdAt: at(-30),
    updatedAt: at(-30),
    publicConfig: optIn,
  };
}

/** The sales channels the mockup names, as connections, listed and one by one. */
export async function stubConnections(
  page: Page,
  extra: readonly Record<string, unknown>[] = []
): Promise<void> {
  await page.route(/\/v1\/connections(\?.*)?$/, (route) =>
    json(route, [...CHANNELS.map(connection), ...extra])
  );
  await page.route(/\/v1\/connections\/[^/?]+$/, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1);
    const hit = CHANNELS.find((c) => connectionId(c) === id);
    return hit ? json(route, connection(hit)) : route.fallback();
  });
}

/** Opens the returns list in one of its states and waits for it to settle. */
export async function openList(
  page: Page,
  mode: ListStub,
  select: readonly string[] = [],
  before?: () => Promise<void>
): Promise<void> {
  await stubListReads(page, mode);
  await before?.();
  await page.goto('/returns');
  if (mode === 'ready') {
    await page.locator('.rv-table').waitFor();
    await page.waitForLoadState('networkidle');
    for (const number of select)
      await page.getByRole('checkbox', { name: `Zaznacz ${number}` }).check();
  } else if (mode === 'loading') {
    await page.locator('.rv-skel-row').first().waitFor();
  } else {
    await page.locator('.rv-state').waitFor();
  }
}

function rule(
  id: string,
  trigger: string,
  actions: string[],
  conditions: unknown[],
  isActive: boolean,
  firedHoursAgo: number | null
): Record<string, unknown> {
  return {
    id,
    name: id,
    trigger,
    triggerConfig: {},
    conditions,
    actions: actions.map((action) =>
      action === 'send-email'
        ? { action, subject: 'Zwrot', body: 'Zwrot', recipient: { kind: 'buyer' } }
        : { action }
    ),
    definitionHash: id,
    isActive,
    effectiveFrom: at(-30),
    effectiveTo: null,
    hasIrreversibleAction: false,
    actionAvailability: actions.map((action) => ({
      action,
      availability: 'available',
      reason: null,
    })),
    moneyAckByUserId: null,
    moneyAckAt: null,
    createdAt: at(-30),
    updatedAt: at(-30),
    lastRun:
      firedHoursAgo === null
        ? null
        : {
            outcome: 'done',
            firedAt: new Date(
              new Date(RMA_MOCKUP_NOW).getTime() - firedHoursAgo * 3_600_000
            ).toISOString(),
          },
  };
}

const RULES: Record<string, unknown[]> = {
  'return.received': [rule('r1', 'return.received', ['send-email'], [], true, 2)],
  'return.disposed': [
    rule(
      'r2',
      'return.disposed',
      ['relay-status-to-source'],
      [{ field: 'sourceConnection', op: 'eq', value: connectionId('Allegro') }],
      true,
      24
    ),
    rule(
      'r3',
      'return.disposed',
      ['send-email'],
      [{ field: 'orderTotalGross', op: 'gte', amount: '300.00', currency: 'PLN' }],
      false,
      null
    ),
  ],
};

/** The returns list with the rules dialog open over it. */
export async function openRules(page: Page): Promise<void> {
  await page.route(/\/v1\/automations\?/, (route) => {
    const trigger = new URL(route.request().url()).searchParams.get('trigger') ?? '';
    return json(route, RULES[trigger] ?? []);
  });
  await openList(page, 'ready');
  await page.getByRole('button', { name: 'Reguły' }).click();
  await page.locator('.rv-rules li').nth(2).waitFor();
}

const REPORT = {
  days: 30,
  returnCount: 138,
  units: 153,
  returnRate: 1.9,
  byReason: [
    { reason: 'withdrawal', units: 67, share: 44 },
    { reason: 'defective', units: 32, share: 21 },
    { reason: 'not_as_described', units: 23, share: 15 },
    { reason: 'other', units: 17, share: 11 },
    { reason: 'wrong_item', units: 14, share: 9 },
  ],
  topProducts: [
    {
      productId: 'p-shirt',
      name: 'Koszulka Adidas Essentials',
      imageUrl: '/products/p-shirt/images/0',
      units: 12,
      returnRate: 8.1,
      reason: 'withdrawal',
    },
    {
      productId: 'p-mug',
      name: 'Kubek emaliowany 300 ml',
      imageUrl: '/products/p-mug/images/0',
      units: 7,
      returnRate: 4.4,
      reason: 'defective',
    },
    {
      productId: 'p-drill',
      name: 'Wiertarko-wkrętarka Bosch GSR 12V-15',
      imageUrl: '/products/p-drill/images/0',
      units: 4,
      returnRate: 2.9,
      reason: 'defective',
    },
  ],
  openToReceiveHours: 33.6,
  receiveToRefundHours: 19.2,
};

/** The reasons report over the mockup's figures. */
export async function openReport(page: Page): Promise<void> {
  await stubProductImages(page);
  await page.route(/\/v1\/returns\/report\?/, (route) => json(route, REPORT));
  await page.goto('/returns/report');
  await page.locator('.rv-top li').nth(2).waitFor();
  await page.waitForLoadState('networkidle');
}
