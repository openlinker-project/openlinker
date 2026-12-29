/**
 * The page and the approved mockup, state by state (#4682).
 *
 * Both draw the same companies, so every word, its size, weight, colour and
 * place across the page has to agree. Whatever differs on purpose is named in
 * `EXPECTED`. Side by side sheets land in `test-results/connections-sheets/`.
 * The mockup exists in Polish only; English is checked on the page itself.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { stubApi, WEB, type InstallName } from '../../src/support/connections-stub';
import { serveDirectory, type StaticServer } from '../../src/support/static-server';
import { newContext, type View } from './setup';

const HERE = dirname(fileURLToPath(import.meta.url));
const MOCKUP = resolve(HERE, '../../../../docs/plans/mockups/connections-one-page');
const LOCALES = resolve(HERE, '../../../web/src/locales');
const SHEETS = resolve(HERE, '../../test-results/connections-sheets');

type Act = (page: Page) => Promise<void>;
const firm = (name: string): Act => (page) => page.locator('button.c-firm', { hasText: name }).click();
const list: Act = (page) => page.locator('[role=radio]').nth(1).click();
const tick = (page: Page, name: string): Promise<void> => page.locator('.t-pick', { hasText: name }).first().click();
/** The way on is the last button of the guide in either language. */
const next = async (page: Page): Promise<void> => {
  await page.locator(':is(.g-act, .g-foot) button.button--primary').last().click();
  await page.waitForTimeout(400);
};
const guide = (...picks: string[]): Act => async (page) => {
  await page.locator('.g-name input').fill('Mój sklep');
  await page.locator('.g-name button').last().click();
  await page.locator('.t-tile').first().waitFor();
  for (const [i, name] of picks.entries()) {
    if (i > 0) await next(page);
    await tick(page, name);
  }
};

interface State {
  readonly install: InstallName;
  readonly act?: Act;
  readonly query?: string;
}
/** The seven states of the mockup, then the steps inside them. */
const STATES: Readonly<Record<string, State>> = {
  start: { install: 'start' },
  sklep: { install: 'sklep' },
  awaria: { install: 'awaria' },
  firmy: { install: 'firmy' },
  firma: { install: 'firmy', act: firm('Kowalski') },
  dodaj: { install: 'sklep', act: async (page) => { await page.locator('.f-item.is-open, .c-page').getByRole('button', { name: /^(Dodaj połączenie|Add connection)$/ }).first().click(); await page.locator('.t-tile').first().waitFor(); } },
  kreator: { install: 'kreator', query: '&connect=it1', act: (page) => page.locator('.w-wrap form').first().waitFor() },
  'start: sprzedaz': { install: 'start', act: guide('Allegro') },
  'start: produkty': { install: 'start', act: guide('Allegro', 'PrestaShop') },
  'start: wysylka': { install: 'start', act: guide('Allegro', 'PrestaShop', 'InPost') },
  'start: faktury': { install: 'start', act: guide('Allegro', 'PrestaShop', 'InPost', 'inFakt') },
  'sklep: lista': { install: 'sklep', act: list },
  'sklep: droga': { install: 'sklep', act: async (page) => { await page.locator('.m-node', { hasText: 'moj_sklep' }).click(); await page.waitForTimeout(2300); } },
  'sklep: panel': { install: 'sklep', act: async (page) => { await list(page); await page.locator('.r-name', { hasText: 'moj_sklep' }).click(); await page.getByRole('dialog').waitFor(); } },
  'firma: lista': { install: 'firmy', act: async (page) => { await firm('Kowalski')(page); await list(page); } },
  'firma: stos': { install: 'firmy', act: async (page) => { await firm('Moto')(page); await page.locator('.m-pile').first().click(); } },
  'firmy: popraw': { install: 'firmy', act: async (page) => { await page.locator('.c-bad__row', { hasText: 'DPD' }).getByRole('button').click(); await page.getByRole('dialog').waitFor(); } },
};

/** Words only one side has, and why. */
const EXPECTED: readonly (readonly [words: RegExp, why: string])[] = [
  [/^(Kolor|Zmień|nazwę)$/, 'colour and name of a company: approved in a second mockup'],
  [/^(Otwórz|stronę|połączenia)$/, 'link from the panel to the connection page, asked for by #4680'],
  [/^zamówie(ń|nia)$/, 'the mockup does not decline the number of orders'],
  [/^(DHL|Parcel|Polska|\(DHL24\)|paragony)$/, 'platform names come from the plugins'],
  [/^(https?:\/\/.*|moj_sklep|[0-9a-f#]{20,}|—)$/, 'the mockup fills the wizard in for the reader'],
];

type Text = [words: string, left: number, font: string, colour: string];
const read = (page: Page): Promise<Text[]> =>
  page.evaluate(() => {
    const found: [string, number, string, string][] = [];
    for (const root of document.querySelectorAll('.c-page, [role=dialog]')) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const parent = walker.currentNode.parentElement;
        const words = (walker.currentNode.textContent ?? '').trim().replace(/\s+/g, ' ');
        if (!parent || words === '') continue;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        const box = range.getBoundingClientRect();
        const style = getComputedStyle(parent);
        const spoken = parent.closest('.sr-only') !== null; // to a screen reader only
        if (box.width === 0 || spoken || style.visibility === 'hidden') continue;
        found.push([words, Math.round(box.left), `${style.fontSize} ${style.fontWeight}`, style.color]);
      }
    }
    return found;
  });

function onlyIn(a: readonly Text[], b: readonly Text[]): string[] {
  const split = (texts: readonly Text[]): string[] =>
    texts.flatMap(([words]) => words.split(' ')).map((word) => word.replace(/\d+/g, '#').replace(/[.,:]$/, ''));
  const rest = split(b);
  return split(a).filter((word) => {
    const i = rest.indexOf(word);
    if (i >= 0) rest.splice(i, 1);
    return i < 0 && !EXPECTED.some(([known]) => known.test(word));
  });
}

let mockup: StaticServer;
test.beforeAll(async () => {
  mockup = await serveDirectory(MOCKUP);
  await mkdir(SHEETS, { recursive: true });
});
test.afterAll(() => mockup.close());

for (const [name, state] of Object.entries(STATES)) {
  for (const view of ['1440', '1280 dark', '390'] as const satisfies readonly View[]) {
    test(`${name}, ${view}: as in the mockup`, async ({ browser }) => {
      const dark = view === '1280 dark';
      const look = async (which: 'mockup' | 'page'): Promise<{ texts: Text[]; png: Buffer }> => {
        const context = await newContext(browser, view);
        if (which === 'page') await stubApi(context, state.install);
        const page = await context.newPage();
        await page.goto(
          which === 'page'
            ? `${WEB}/connections?${(state.query ?? '').slice(1)}`
            : `${mockup.url}/?panel=0&state=${state.install}${dark ? '&theme=dark' : ''}#po-zmianie`
        );
        await page.locator('.c-page .c-firm').first().waitFor({ timeout: 30_000 });
        await state.act?.(page);
        await page.mouse.move(2, 2);
        await page.waitForTimeout(900);
        const seen = { texts: await read(page), png: await page.screenshot({ fullPage: view === '390' }) };
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (which === 'page') expect(wide, 'nothing wider than the screen').toBeLessThanOrEqual(0);
        await context.close();
        return seen;
      };
      const drawn = await look('mockup');
      const built = await look('page');

      const stem = `${name.replace(': ', '-')}-${view.replace(' ', '-')}`;
      const image = (png: Buffer): string => `<img src="data:image/png;base64,${png.toString('base64')}">`;
      await writeFile(
        `${SHEETS}/${stem}.html`,
        `<title>${stem}</title><style>body{display:flex;gap:12px;margin:12px;background:#ddd}img{width:${view === '390' ? '390px' : '49vw'}}</style>${image(drawn.png)}${image(built.png)}`
      );

      expect({ missing: onlyIn(drawn.texts, built.texts), added: onlyIn(built.texts, drawn.texts) }).toEqual({ missing: [], added: [] });
      // The same words once on both sides: they must also look and stand the same.
      const once = (texts: Text[]): Map<string, Text> =>
        new Map(texts.filter(([words]) => texts.filter((t) => t[0] === words).length === 1).map((t) => [t[0], t]));
      const there = once(built.texts);
      // 6 px: a long name no longer pushes its column on the list, as it does in the mockup.
      const toolbar = /^(Mapa|Lista|Dodaj połączenie)$/; // moved by "Kolor" and "Zmień nazwę"
      const moved = [...once(drawn.texts).values()].flatMap(([words, left, font, colour]) => {
        const same = there.get(words);
        if (!same || toolbar.test(words)) return [];
        const off = Math.abs(left - same[1]) > 6 || font !== same[2] || colour !== same[3];
        return off ? [`${words}: ${left} ${font} ${colour} -> ${same.slice(1).join(' ')}`] : [];
      });
      expect(moved).toEqual([]);
    });
  }

  test(`${name}: in English`, async ({ browser }) => {
    const polish = Object.values(flatten(JSON.parse(await readFile(`${LOCALES}/pl/firms.json`, 'utf8'))));
    const english = new Set(Object.values(flatten(JSON.parse(await readFile(`${LOCALES}/en/firms.json`, 'utf8')))));
    const forgotten = new Set(polish.filter((text) => !english.has(text)));
    for (const view of ['1440', '1280 dark', '390'] as const) {
      const context = await newContext(browser, view, 'en');
      await stubApi(context, state.install);
      const page = await context.newPage();
      await page.goto(`${WEB}/connections?${(state.query ?? '').slice(1)}`);
      await page.locator('.c-page .c-firm').first().waitFor({ timeout: 30_000 });
      await state.act?.(page);
      await page.waitForTimeout(500);
      const texts = (await read(page)).map(([words]) => words);
      expect(texts.filter((words) => forgotten.has(words)), `Polish left on ${view}`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), view).toBeLessThanOrEqual(0);
      await context.close();
    }
  });
}

function flatten(value: unknown, path = ''): Record<string, string> {
  if (typeof value === 'string') return { [path]: value };
  return Object.assign({}, ...Object.entries(value as object).map(([key, inner]) => flatten(inner, `${path}.${key}`))) as Record<string, string>;
}
