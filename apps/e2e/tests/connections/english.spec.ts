/**
 * Every state of the sales spaces page in English (#4682): no Polish is left, and
 * nothing is wider than the screen. Runs at 1440, in the dark and on a phone.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { stubApi, WEB, type InstallName } from '../../src/support/connections-stub';
import { newContext } from './setup';

const LOCALES = resolve(dirname(fileURLToPath(import.meta.url)), '../../../web/src/locales');

type Act = (page: Page) => Promise<void>;
const guide = (page: Page): Locator => page.getByRole('region', { name: 'Guide' });
const map = (page: Page): Locator => page.getByRole('region', { name: 'Connections map' });
const list: Act = (page) => page.getByRole('radio', { name: 'List', exact: true }).click();
const salesSpace =
  (name: string): Act =>
  (page) =>
    page
      .getByRole('main')
      .getByRole('button', { name: new RegExp(name), expanded: false })
      .first()
      .click();

/** The questions of the guide, with the button that leads to the next one. */
const QUESTIONS = [
  ['Where do you sell?', 'Next: products'],
  ['Where do products and stock come from?', 'Next: shipping'],
  ['How do you ship parcels?', 'Next: invoices'],
  ['What issues your invoices and receipts?', ''],
] as const;
const answers =
  (...picks: string[]): Act =>
  async (page) => {
    await page.getByRole('textbox', { name: 'Space name' }).fill('My shop');
    await guide(page).getByRole('button', { name: 'Next', exact: true }).click();
    for (const [i, name] of picks.entries()) {
      if (i > 0)
        await guide(page)
          .getByRole('button', { name: QUESTIONS[i - 1][1] })
          .click();
      await expect(guide(page).getByText(QUESTIONS[i][0], { exact: true })).toBeVisible();
      const tile = guide(page)
        .getByRole('checkbox', { name: new RegExp(`^${name}`) })
        .first();
      await tile.click();
      await expect(tile).toBeChecked();
    }
  };

interface State {
  readonly install: InstallName;
  readonly act?: Act;
  readonly query?: string;
}
const STATES: Readonly<Record<string, State>> = {
  'a new install': { install: 'start' },
  'one company': { install: 'sklep' },
  'one company with a fault': { install: 'awaria' },
  'several companies': { install: 'firmy' },
  'one of several companies': { install: 'firmy', act: salesSpace('Kowalski') },
  'adding a connection': {
    install: 'sklep',
    act: async (page) => {
      await page
        .getByRole('main')
        .getByRole('button', { name: 'Add connection', exact: true })
        .first()
        .click();
      await expect(guide(page).getByRole('checkbox').first()).toBeVisible();
    },
  },
  'a wizard': {
    install: 'kreator',
    query: '?connect=it1',
    act: (page) => expect(guide(page).locator('form').first()).toBeVisible({ timeout: 30_000 }),
  },
  'the guide: sales': { install: 'start', act: answers('Allegro') },
  'the guide: products': { install: 'start', act: answers('Allegro', 'PrestaShop') },
  'the guide: shipping': { install: 'start', act: answers('Allegro', 'PrestaShop', 'InPost') },
  'the guide: invoices': {
    install: 'start',
    act: answers('Allegro', 'PrestaShop', 'InPost', 'inFakt'),
  },
  'the list': { install: 'sklep', act: list },
  'the way of an order': {
    install: 'sklep',
    act: async (page) => {
      await map(page).getByRole('button').filter({ hasText: 'moj_sklep' }).click();
      await expect(page.getByRole('link', { name: 'Open the connection page' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'Details', exact: true })).toBeVisible();
    },
  },
  'the panel of an account': {
    install: 'sklep',
    act: async (page) => {
      await list(page);
      await page
        .getByRole('region', { name: 'The way of an order' })
        .getByRole('button', { name: /^moj_sklep/ })
        .click();
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  'the list of one of several': {
    install: 'firmy',
    act: async (page) => {
      await salesSpace('Kowalski')(page);
      await list(page);
    },
  },
  'a pile of accounts': {
    install: 'firmy',
    act: async (page) => {
      await salesSpace('Moto')(page);
      await map(page)
        .getByRole('button', { name: /, show all$/ })
        .first()
        .click();
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  'a repair': {
    install: 'firmy',
    act: async (page) => {
      await page
        .getByRole('region', { name: 'To fix' })
        .getByRole('button', { name: 'Fix login data' })
        .first()
        .click();
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
};

function sentences(value: unknown): string[] {
  return typeof value === 'string' ? [value] : Object.values(value as object).flatMap(sentences);
}
const copyOf = async (language: string): Promise<string[]> =>
  sentences(JSON.parse(await readFile(`${LOCALES}/${language}/sales-spaces.json`, 'utf8')));

for (const [name, state] of Object.entries(STATES)) {
  test(`${name}: in English`, async ({ browser }) => {
    const english = new Set(await copyOf('en'));
    const polish = new Set((await copyOf('pl')).filter((text) => !english.has(text)));
    for (const view of ['1440', '1280 dark', '390'] as const) {
      const context = await newContext(browser, view, 'en');
      await stubApi(context, state.install);
      const page = await context.newPage();
      await page.goto(`${WEB}/connections${state.query ?? ''}`);
      await expect(page.getByRole('main').locator('[data-f]').first()).toBeVisible({
        timeout: 30_000,
      });
      await state.act?.(page);
      const texts = (
        await page.getByRole('main').or(page.getByRole('dialog')).allInnerTexts()
      ).flatMap((text) => text.split('\n').map((line) => line.trim()));
      expect(
        texts.filter((words) => polish.has(words)),
        `Polish left on ${view}`
      ).toEqual([]);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), {
          message: view,
        })
        .toBeLessThanOrEqual(0);
      await context.close();
    }
  });
}
