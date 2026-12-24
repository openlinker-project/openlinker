/**
 * RMA v2: receive states past the first look at a parcel (#4624 E7 pixel pass),
 * driven on the live screen with the mockup's own sample data.
 *
 * @module support
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, Route } from '@playwright/test';
import { connectionId, openList, stubConnections, type Channel } from './rma-list-stubs';
import { openReceive, RECEIVE_STUB_IDS } from './rma-receive-stubs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ORDER_ROW = JSON.parse(
  readFileSync(resolve(HERE, 'fixtures/rma-order-row.json'), 'utf8')
) as Record<string, unknown>;

const json = (route: Route, body: unknown): Promise<void> =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

export function orderRow(o: {
  number: string;
  channel: Channel;
  first: string;
  last: string;
  units: number;
  placedAt: string;
  items?: { id: string; sku: string; name: string; price: number; quantity: number }[];
}): Record<string, unknown> {
  const snapshot = ORDER_ROW.orderSnapshot as Record<string, unknown>;
  return {
    ...ORDER_ROW,
    internalOrderId: `ord-${o.number}`,
    sourceConnectionId: connectionId(o.channel),
    createdAt: o.placedAt,
    orderSnapshot: {
      ...snapshot,
      id: `ord-${o.number}`,
      orderNumber: o.number,
      placedAt: o.placedAt,
      items:
        o.items ??
        Array.from({ length: o.units }, (_, i) => ({
          id: `l${i}`,
          sku: `SKU-${i}`,
          name: `Produkt ${i + 1}`,
          price: 10,
          quantity: 1,
        })),
      shippingAddress: {
        firstName: o.first,
        lastName: o.last,
        city: 'Kraków',
        country: 'PL',
        address1: 'ul. Długa 1',
        postalCode: '31-147',
      },
    },
  };
}

const MAZUR = [
  orderRow({
    number: '1090',
    channel: 'Shoper',
    first: 'Jan',
    last: 'Mazur',
    units: 3,
    placedAt: '2026-12-12T10:00:00.000Z',
  }),
  orderRow({
    number: 'A-3987',
    channel: 'Allegro',
    first: 'Joanna',
    last: 'Mazur',
    units: 1,
    placedAt: '2026-12-02T10:00:00.000Z',
  }),
];

/** The receive screen searching orders for a parcel that is on no list. */
export async function openReceiveUnknown(page: Page): Promise<void> {
  await stubConnections(page);
  await page.route(/\/v1\/orders\?/, (route) =>
    json(route, { items: MAZUR, total: MAZUR.length, limit: 6, offset: 0 })
  );
  await openReceive(page);
  await page.getByRole('button', { name: 'Wybierz paczkę' }).click();
  await page.getByRole('button', { name: 'Przyszła paczka, której nie ma na liście' }).click();
  await page.getByRole('textbox', { name: 'Nazwisko, e-mail albo numer zamówienia' }).fill('Mazur');
  await page.locator('.rv-hits li').nth(1).waitFor();
  await page
    .locator('input:focus')
    .evaluate((el) => (el as HTMLInputElement).blur())
    .catch(() => undefined);
}

const opt = (page: Page, label: string) =>
  page.locator('label.rv-opt', {
    has: page.locator('.rv-opt__label', { hasText: new RegExp(`^${label}$`) }),
  });

/**
 * The mockup's main parcel checked: the shirt and two soaps new or opened and
 * back to stock, the rose soap missing from the box.
 */
export async function openReceiveDone(page: Page): Promise<void> {
  await openReceive(page, RECEIVE_STUB_IDS.main);
  const steps: Array<{ condition: string } | 'missing'> = [
    { condition: 'Nowy, z metką' },
    { condition: 'Nowy, z metką' },
    { condition: 'Otwarty, bez śladów użycia' },
    'missing',
  ];
  for (const step of steps) {
    if (step === 'missing') {
      await page.getByRole('button', { name: 'Tego nie ma w paczce' }).click();
    } else {
      await opt(page, step.condition).click();
      await opt(page, 'Na stan').click();
    }
    await page.locator('.rv-unit__foot').getByRole('button').last().click();
  }
  await page.locator('.rv-sum').waitFor();
  await scrollTop(page);
}

/** Clicking through a parcel scrolls the page; the mockup state opens at the top. */
export async function scrollTop(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    for (const el of document.querySelectorAll('*')) if (el.scrollTop > 0) el.scrollTop = 0;
  });
}

/** The main parcel closed: the line that names what the close wrote, with its undo. */
export async function openReceiveClosed(page: Page): Promise<void> {
  // The writes go out after the undo window; the state is captured inside it.
  await page.route(/\/v1\/returns\/[^/]+\/lines\//, (route) => json(route, {}));
  await openReceiveDone(page);
  await page.locator('.rv-sum__foot').getByRole('button', { name: 'Zamknij paczkę' }).click();
  await page.locator('.rv-closed').waitFor();
  await scrollTop(page);
}

const SURPLUS_CHOICE = {
  add: 'Dopisz do zwrotu',
  back: 'Odeślij klientowi',
  hold: 'Do wyjaśnienia',
} as const;
export type SurplusChoice = keyof typeof SURPLUS_CHOICE;

/** The mug parcel with one mug over the claim, checked with the surplus decided. */
export async function openReceiveOverDone(page: Page, choice: SurplusChoice): Promise<void> {
  await openReceive(page, RECEIVE_STUB_IDS.mug);
  await page.getByRole('button', { name: 'Więcej' }).click();
  await opt(page, SURPLUS_CHOICE[choice]).click();
  await opt(page, 'Nowy, z metką').click();
  await opt(page, 'Na stan').click();
  await page.locator('.rv-unit__foot').getByRole('button').last().click();
  await page.locator('.rv-sum').waitFor();
  await scrollTop(page);
}

/** The same parcel closed. */
export async function openReceiveOverClosed(page: Page, choice: SurplusChoice): Promise<void> {
  await page.route(/\/v1\/returns\/[^/]+\/lines\//, (route) => json(route, {}));
  await openReceiveOverDone(page, choice);
  await page.locator('.rv-sum__foot').getByRole('button', { name: 'Zamknij paczkę' }).click();
  await page.locator('.rv-closed').waitFor();
  await scrollTop(page);
}

/** The returns list with "Nowy zwrot" open on order #1088, the jacket picked (#4624 E5). */
export async function openCreate(page: Page): Promise<void> {
  const order = orderRow({
    number: '1088',
    channel: 'Shoper',
    first: 'Piotr',
    last: 'Zieliński',
    units: 2,
    placedAt: '2026-12-08T10:00:00.000Z',
    items: [
      {
        id: 'jacket',
        sku: 'HH-JACKET-L',
        name: 'Kurtka zimowa Helly Hansen, L',
        price: 459,
        quantity: 1,
      },
      { id: 'cap', sku: 'HH-CAP', name: 'Czapka Helly Hansen', price: 54.99, quantity: 1 },
    ],
  });
  await page.addInitScript(() => window.localStorage.setItem('openlinker.returnLocker', 'WAW01M'));
  // The carrier that sells the buyer's return code, listed beside the channels.
  await openList(page, 'ready', [], () =>
    stubConnections(page, [
      {
        id: 'conn-inpost',
        platformType: 'inpost',
        name: 'InPost',
        status: 'active',
        config: {},
        publicConfig: {},
        enabledCapabilities: ['ShippingProviderManager'],
        supportedCapabilities: ['ShippingProviderManager'],
      },
    ])
  );
  await page.route(/\/v1\/orders(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [order], limit: 6, offset: 0 }),
    })
  );
  await page.getByRole('button', { name: 'Nowy zwrot' }).click();
  await page.getByRole('dialog').getByRole('textbox').first().fill('1088');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Wybierz|Wybierz zamówienie/ })
    .first()
    .click();
  await page.getByRole('checkbox', { name: /Kurtka zimowa/ }).check();
  await page.mouse.move(0, 0);
}
