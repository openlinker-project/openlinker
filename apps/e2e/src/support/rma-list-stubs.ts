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
import {
  CHANNELS,
  DISPUTE,
  TAB_COUNTS,
  TODO,
  at,
  connection,
  connectionId,
  listPage as page_,
} from './rma-list-data';

export { connectionId, type Channel } from './rma-list-data';
import { stubProductImages } from './rma-receive-stubs';

export type ListStub = 'ready' | 'empty' | 'loading' | 'error';

const json = (route: Route, body: unknown): Promise<void> =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

export async function stubListReads(page: Page, mode: ListStub): Promise<void> {
  await stubProductImages(page);
  await stubConnections(page);
  // The operator's own saved views would change the columns; the parity check compares the default view.
  await page.route(/\/v1\/saved-views(\?.*)?$/, (route) =>
    route.request().method() === 'GET' ? json(route, []) : route.fallback()
  );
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
    // The row checkbox exists both in the table and in the phone's card view.
    await page.getByRole('checkbox', { name: 'Zaznacz A-4471-Z1' }).waitFor();
    await page.waitForLoadState('networkidle');
    for (const number of select)
      await page.getByRole('checkbox', { name: `Zaznacz ${number}` }).check();
    // Checking scrolls the rows into view; compare from the top, as the mockup is.
    if (select.length > 0) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.mouse.move(0, 0);
    }
  } else if (mode === 'loading') {
    await page.locator('.data-table-skeleton').first().waitFor();
  } else {
    await page.locator('main .state-card').first().waitFor();
  }
  // The page fades in after the route change; compare the settled frame.
  await page.waitForTimeout(500);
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
