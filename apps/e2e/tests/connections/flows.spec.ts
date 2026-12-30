/**
 * The nine ways through the sales spaces page (#4682), at 1440 and on a phone.
 *
 * Every flow ends with `expectNeverLeft()`: a button that opens another page fails it.
 */
import type { SalesSpacesPageObject } from '../../src/pages/sales-spaces.page';
import { PLATFORMS } from '../../src/pages/sales-spaces.page';
import { expect, test, type View } from './setup';

const VIEWS: readonly View[] = ['1440', '390'];

/** What a phone needs: nothing sideways, 44 px to touch, 16 px to type, the way on in sight. */
async function expectFitsPhone(salesSpaces: SalesSpacesPageObject, where: string): Promise<void> {
  const found = await salesSpaces.page.evaluate(() => {
    const shown = (e: Element): boolean => getComputedStyle(e).visibility === 'visible' && e.getBoundingClientRect().width > 0;
    const label = (e: Element): string =>
      (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40) || e.className.toString();
    const inside = (selector: string): Element[] => [...document.querySelectorAll(selector)].filter(shown);
    return {
      wide: document.documentElement.scrollWidth - window.innerWidth,
      small: inside('.c-page button').filter((e) => e.getBoundingClientRect().height < 43.5).map(label),
      tiny: inside('.c-page :is(input:not([type=checkbox], [type=radio]), select, textarea)')
        .filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16)
        .map(label),
    };
  });
  expect(found, where).toEqual({ wide: 0, small: [], tiny: [] });
}

for (const view of VIEWS) {
  test.describe(view, () => {
    const phone = view === '390';

    test('1. a new install from the name to the drawn way', async ({ openSalesSpaces }) => {
      test.setTimeout(180_000);
      const { salesSpaces } = await openSalesSpaces('start', view);
      const { page } = salesSpaces;
      await salesSpaces.button('Dalej').click();
      await expect(page.getByText('Wpisz nazwę przestrzeni.')).toBeVisible();
      await salesSpaces.nameSalesSpace('Mój sklep');

      const top = (): Promise<number> =>
        page.getByRole('heading', { name: 'Połączenia', exact: true }).evaluate((e) => Math.round(e.getBoundingClientRect().top + window.scrollY));
      const heading = await top();
      const step = async (choose: () => Promise<void>, next: string): Promise<void> => {
        await expect(salesSpaces.button(next)).toBeDisabled();
        const grid = salesSpaces.guide.getByRole('group').first();
        const height = await grid.evaluate((e) => (e as HTMLElement).offsetHeight);
        await choose();
        expect(await grid.evaluate((e) => (e as HTMLElement).offsetHeight), 'ticking moves nothing').toBe(height);
        if (phone) {
          await expectFitsPhone(salesSpaces, next);
          await expect(salesSpaces.button(next)).toBeInViewport();
        }
        await salesSpaces.button(next).click();
        expect(await top(), 'the content above stays').toBe(heading);
      };
      await step(async () => { await salesSpaces.pick('Allegro', 2); await salesSpaces.pick('Erli'); }, 'Dalej: produkty');
      await step(() => salesSpaces.pick('PrestaShop'), 'Dalej: wysyłka');
      await step(() => salesSpaces.pick('InPost'), 'Dalej: faktury');
      await salesSpaces.pick('inFakt');
      await salesSpaces.connectChosen();

      for (const [platform, name] of [['PrestaShop', 'mojsklep.pl'], ['Allegro', 'moj_sklep'], ['Allegro', 'moj_sklep_2'], ['Erli'], ['InPost'], ['inFakt']] as const) {
        await salesSpaces.walk(platform, name);
        if (platform === 'PrestaShop') {
          await salesSpaces.done.getByRole('button', { name: 'Sprawdź połączenie' }).click();
          await expect(salesSpaces.done.getByRole('button', { name: 'Działa' })).toBeVisible();
        }
        if (phone) await expectFitsPhone(salesSpaces, `${platform} connected`);
        await salesSpaces.goOn();
      }
      await salesSpaces.expectSays('Wszystko podłączone');
      await expect(salesSpaces.map.getByText('Do podłączenia', { exact: true }), 'nothing left to connect').toHaveCount(0);
      for (const name of ['mojsklep.pl', 'Erli', 'InPost', 'inFakt']) {
        await expect(salesSpaces.node(name).first()).toBeAttached();
      }
      await salesSpaces.button('Sprawdź połączenia').click();
      await salesSpaces.button('Pokaż drogę zamówienia').click();
      await expect(page.getByRole('button', { name: 'Szczegóły', exact: true })).toBeVisible();
      salesSpaces.expectNeverLeft();
    });

    test('2. orders only, products skipped', async ({ openSalesSpaces }) => {
      const { salesSpaces, stub } = await openSalesSpaces('start', view);
      await salesSpaces.nameSalesSpace('X');
      await salesSpaces.pick('Erli');
      await salesSpaces.button('Dalej: produkty').click();
      await salesSpaces.pick('Pomiń produkty');
      await salesSpaces.button('Dalej: wysyłka').click();
      await salesSpaces.pick('Pomiń wysyłkę');
      await salesSpaces.button('Dalej: faktury').click();
      await salesSpaces.pick('Pomiń faktury');
      await salesSpaces.connectChosen();
      await salesSpaces.walk('Erli');
      await salesSpaces.goOn();
      await salesSpaces.expectSays('Wszystko podłączone');
      expect(stub.install.salesSpaces[0].skippedSteps.sort()).toEqual(['invoices', 'products', 'shipping']);
      salesSpaces.expectNeverLeft();
    });

    test('3. the same shop sells and gives products', async ({ openSalesSpaces }) => {
      const { salesSpaces, stub } = await openSalesSpaces('start', view);
      await salesSpaces.nameSalesSpace('X');
      await salesSpaces.pick('Erli');
      await salesSpaces.pick('WooCommerce');
      await salesSpaces.button('Dalej: produkty').click();
      await expect(salesSpaces.ticked, 'not ticked for products by itself').toHaveCount(0);
      await salesSpaces.pick('WooCommerce');
      await salesSpaces.button('Dalej: wysyłka').click();
      await salesSpaces.pick('Pomiń wysyłkę');
      await salesSpaces.button('Dalej: faktury').click();
      await salesSpaces.pick('Pomiń faktury');
      await salesSpaces.connectChosen();
      await expect(salesSpaces.queue, 'one shop, one wizard').toHaveCount(2);
      await salesSpaces.walk('WooCommerce', 'woo.pl');
      await salesSpaces.goOn();
      await salesSpaces.walk('Erli');
      await salesSpaces.goOn();
      await expect(salesSpaces.node('woo.pl')).toHaveCount(2);
      expect(stub.install.connections).toHaveLength(2);
      salesSpaces.expectNeverLeft();
    });

    test('4. eleven shops and three marketplaces', async ({ openSalesSpaces }) => {
      const { salesSpaces } = await openSalesSpaces('start', view);
      const { page } = salesSpaces;
      await salesSpaces.nameSalesSpace('Duża');
      await salesSpaces.pick('PrestaShop', 11);
      await salesSpaces.pick('Erli', 2);
      await salesSpaces.pick('Allegro', 4);
      await salesSpaces.pick('Amazon');
      for (const next of ['Dalej: produkty', 'Dalej: wysyłka', 'Dalej: faktury']) {
        await salesSpaces.button(next).click();
        await salesSpaces.pick('Pomiń');
      }
      await salesSpaces.connectChosen();
      await expect(salesSpaces.queue, 'a queue per platform').toHaveCount(4);
      await salesSpaces.pile('PrestaShop').click();
      const accounts = page.getByRole('dialog', { name: /^PrestaShop/ }).getByRole('listitem');
      await expect(accounts).toHaveCount(11);
      await page.getByLabel('Szukaj konta').fill('10');
      await expect(accounts).toHaveCount(1);
      await accounts.getByRole('button').click();
      await salesSpaces.expectSays('Podłącz: PrestaShop 10');
      if (phone) await expectFitsPhone(salesSpaces, 'piles');
      salesSpaces.expectNeverLeft();
    });

    test('5. a second company takes a shared carrier contract', async ({ openSalesSpaces }) => {
      const { salesSpaces, stub } = await openSalesSpaces('firmy', view);
      await salesSpaces.button('Dodaj przestrzeń').click();
      await salesSpaces.nameSalesSpace('Nowa');
      await salesSpaces.pick('Erli');
      await salesSpaces.button('Dalej: produkty').click();
      await salesSpaces.pick('Pomiń produkty');
      await salesSpaces.button('Dalej: wysyłka').click();
      await salesSpaces.pick('Nasz InPost');
      await salesSpaces.button('Dalej: faktury').click();
      await salesSpaces.pick('Pomiń faktury');
      await salesSpaces.connectChosen();
      // No wizard for our own contract.
      await salesSpaces.expectSays('Podłącz: Erli');
      await salesSpaces.walk('Erli', 'Erli Nowa');
      await salesSpaces.goOn();
      const added = stub.install.salesSpaces.find(({ name }) => name === 'Nowa');
      expect(stub.install.connections.find(({ name }) => name === 'Nasz InPost')?.sharedWithSalesSpaceIds).toContain(added?.id);
      await expect(salesSpaces.node('Nasz InPost')).toHaveCount(1);
      salesSpaces.expectNeverLeft();
    });

    test('6. an Allegro login refused, then accepted', async ({ openSalesSpaces }) => {
      const { salesSpaces, stub } = await openSalesSpaces('kreator', view, '?connect=it1');
      stub.loginDenied = true;
      await salesSpaces.submit('Allegro', 'moj_sklep');
      await expect(salesSpaces.form, 'back in the same wizard').toBeVisible();
      await expect(salesSpaces.guide.getByRole('alert').first()).toBeVisible();
      expect(stub.install.connections).toHaveLength(1);
      stub.loginDenied = false;
      await salesSpaces.walk('Allegro', 'moj_sklep');
      await salesSpaces.goOn();
      await expect(salesSpaces.node('moj_sklep')).toHaveCount(1);
      salesSpaces.expectNeverLeft();
    });

    test('7. wrong login data, repaired in place', async ({ openSalesSpaces }) => {
      const { salesSpaces, stub } = await openSalesSpaces('start', view);
      stub.refuses.add('inpost');
      await salesSpaces.nameSalesSpace('Mój sklep');
      await salesSpaces.pick('Erli');
      await salesSpaces.button('Dalej: produkty').click();
      await salesSpaces.pick('Pomiń produkty');
      await salesSpaces.button('Dalej: wysyłka').click();
      await salesSpaces.pick('InPost');
      await salesSpaces.button('Dalej: faktury').click();
      await salesSpaces.pick('Pomiń faktury');
      await salesSpaces.connectChosen();
      await salesSpaces.walk('Erli');
      await salesSpaces.goOn();
      await salesSpaces.walk('InPost');
      await salesSpaces.goOn();
      await salesSpaces.button('Sprawdź połączenia').click();
      await expect(salesSpaces.broken).toHaveCount(1);
      await salesSpaces.guide.getByRole('button', { name: 'Popraw dane' }).click();
      const dialog = salesSpaces.page.getByRole('dialog');
      for (const input of await dialog.locator('input').all()) {
        if ((await input.inputValue()) === '') await input.fill('dobry-klucz');
      }
      await dialog.getByRole('button', { name: 'Sprawdź i zapisz' }).click();
      await expect(dialog).toBeHidden();
      await expect(salesSpaces.broken).toHaveCount(0);
      salesSpaces.expectNeverLeft();
    });

    test('8. another carrier, on the map and on the list', async ({ openSalesSpaces }) => {
      const { salesSpaces, stub } = await openSalesSpaces('firmy', view);
      const { page } = salesSpaces;
      const carrier = (): string | undefined => {
        const id = stub.install.connections.find(({ name }) => name === 'Erli Dom')?.way?.locker.connectionId;
        return stub.install.connections.find((c) => c.id === id)?.name;
      };
      await page.getByRole('main').getByRole('button', { name: /Kowalski/, expanded: false }).first().click();
      await salesSpaces.pile('Erli').click();
      await page.getByRole('dialog').getByRole('button', { name: /^Erli Dom/ }).click();
      await expect(page.getByRole('link', { name: 'Otwórz stronę połączenia' })).toBeVisible();
      const lockers = page.getByRole('group', { name: 'Paczkomaty i punkty' });
      // The card only shows who serves the account; the bar over the map changes it.
      await expect(page.getByRole('dialog', { name: /Erli Dom/ }).getByRole('button', { name: /Zmień$/ })).toHaveCount(0);
      await page.keyboard.press('Escape');
      const field = salesSpaces.answer('Paczka').getByRole('button');
      await field.click();
      await lockers.hover();
      if (view === '1440') {
        await page.mouse.wheel(0, 600);
        await expect(page.getByRole('group', { name: 'Kurier' }).getByRole('radio').last()).toBeInViewport();
        await page.mouse.wheel(0, -600);
      }
      await lockers.getByText('InPost Sezon').click();
      await expect.poll(carrier).toBe('InPost Sezon');
      await page.keyboard.press('Escape'); // the choice
      await expect(field).toContainText('InPost Sezon');
      await page.getByRole('button', { name: 'Zamknij', exact: true }).click();

      await salesSpaces.showList();
      const changed = salesSpaces.row('Erli Dom');
      await expect(changed).toContainText('InPost Sezon');
      await changed.getByRole('button', { name: /InPost Sezon.*Zmień$/ }).click();
      await lockers.getByText('InPost Zwroty').click();
      await expect.poll(carrier).toBe('InPost Zwroty');
      salesSpaces.expectNeverLeft();
    });

    test('9. a reload in the middle of every step', async ({ openSalesSpaces }) => {
      const { salesSpaces, stub } = await openSalesSpaces('start', view);
      const { page } = salesSpaces;
      /** A tick is saved behind the screen, so a reload waits until the server has it. */
      const saved = (platformType: string): Promise<void> =>
        expect
          .poll(() => stub.install.salesSpaces[0]?.setupPlan?.items.map((item) => item.platformType))
          .toContain(platformType);
      const reload = async (): Promise<void> => {
        await page.reload();
        await salesSpaces.expectShown();
      };
      await salesSpaces.nameSalesSpace('Mój sklep');
      for (const [name, next] of [['Erli', 'Dalej: produkty'], ['PrestaShop', 'Dalej: wysyłka'], ['InPost', 'Dalej: faktury'], ['inFakt', undefined]] as const) {
        await salesSpaces.pick(name);
        await saved(name.toLowerCase());
        await reload();
        await expect(salesSpaces.tile(name), `${name} is still ticked`).toBeChecked();
        if (next) await salesSpaces.button(next).click();
      }
      await salesSpaces.connectChosen();
      await reload();
      await expect(salesSpaces.form, 'the same wizard').toBeVisible();
      await salesSpaces.walk('PrestaShop', 'mojsklep.pl');
      await reload();
      await expect(salesSpaces.node('mojsklep.pl').first()).toBeAttached();
      salesSpaces.expectNeverLeft();
    });
  });
}

for (const platform of PLATFORMS) {
  test(`the ${platform} wizard ends on the page`, async ({ openSalesSpaces }) => {
    const { salesSpaces, stub } = await openSalesSpaces('sklep', '1440');
    await salesSpaces.button('Dodaj połączenie').click();
    await salesSpaces.pick(platform);
    await salesSpaces.connectChosen();
    const before = stub.install.connections.length;
    await salesSpaces.walk(platform, `Nowe ${platform}`);
    expect(stub.install.connections).toHaveLength(before + 1);
    salesSpaces.expectNeverLeft();
  });
}
