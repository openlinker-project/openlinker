/**
 * The firms page (`/connections`) while something is being connected
 *
 * Speaks Polish, like the approved mockup it is held against. Used by
 * `tests/connections/` only; other suites use `ConnectionsListPage`.
 *
 * @module pages
 */
import { expect, type Locator, type Page } from '@playwright/test';

const SENDER = { senderName: 'Anna Nowak', senderEmail: 'a@b.pl', senderPhone: '500600700', senderCity: 'Pruszków' };
/** What a person types into each wizard, by field name. Made up. */
const LOGIN_DATA: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  PrestaShop: { baseUrl: 'https://mojsklep.pl', webserviceKey: 'PS4K2L9X7QW3PS4K2L9X7QW3PS4K2L9X' },
  WooCommerce: { siteUrl: 'https://woo.pl', consumerKey: 'ck_81fa22', consumerSecret: 'cs_22bd91' },
  Shoper: { baseUrl: 'https://sklep.shoparena.pl', token: 'shp' },
  Shopify: { storeDomain: 'mojsklep.myshopify.com', clientId: 'sf-81', clientSecret: 'sf' },
  'Subiekt GT': { bridgeBaseUrl: 'http://192.168.1.20:5056', bridgeToken: 'gt' },
  'Subiekt nexo': { bridgeBaseUrl: 'http://192.168.1.21:5005', bridgeToken: 'nx' },
  Allegro: { clientId: '7f3c91d2a4b84e0c9d11f2a3b4c5d6e7', clientSecret: 'al' },
  Erli: { apiKey: 'k' },
  Amazon: { sellerId: 'A2X9KLM30PQRST', clientId: 'amzn1.app', clientSecret: 's', refreshToken: 'Atzr-1' },
  InPost: { apiToken: 'ip', organizationId: '48211', ...SENDER, senderStreet: 'Polna', senderBuildingNumber: '4', senderPostCode: '05-800' },
  DPD: { login: 'sklep', password: 'p', payerFid: '1495', ...SENDER, senderCompany: 'Mój Sklep', senderAddress: 'Polna 4', senderPostalCode: '05-800' },
  DHL: { username: 'API', password: 'p', accountNumber: '6000123', ...SENDER, senderCompany: 'Mój Sklep', senderStreet: 'Polna', senderHouseNumber: '4', senderPostalCode: '05-800' },
  Furgonetka: {},
  inFakt: { apiKey: 'k' },
  eparagony: { clientId: 'ep', clientSecret: 's', integrationId: 'ol:1', posId: '1' },
  KSeF: { sellerNip: '5252556107', sellerName: 'Mój Sklep', sellerAddressLine1: 'Polna 4', sellerCity: 'Pruszków', sellerPostalCode: '05-800', secret: 't' },
};
export const PLATFORMS = Object.keys(LOGIN_DATA);

export class FirmsPageObject {
  /** Every address this tab showed. */
  readonly visited = new Set<string>();
  readonly errors: string[] = [];
  /** Returns from a marketplace's own login page. */
  private returns = 0;

  constructor(readonly page: Page) {
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return;
      const { pathname } = new URL(frame.url());
      this.visited.add(pathname);
      if (pathname.endsWith('/connect/callback')) this.returns += 1;
    });
    page.on('pageerror', (error) => this.errors.push(error.message));
  }

  async open(query = ''): Promise<void> {
    await this.page.goto(`/connections${query}`);
    await expect(this.page.locator('.c-page .c-firm').first()).toBeVisible({ timeout: 30_000 });
  }

  /** Nothing pressed here may have left the page; a marketplace login is the one exception. */
  expectNeverLeft(): void {
    const elsewhere = [...this.visited].filter(
      (path) => path !== '/connections' && path !== '/__login' && path !== 'blank' && !path.endsWith('/connect/callback')
    );
    expect(elsewhere, 'addresses other than /connections').toEqual([]);
    expect(this.errors, 'errors on the page').toEqual([]);
  }

  button(name: string | RegExp): Locator {
    return this.page.getByRole('main').getByRole('button', { name, exact: true }).first();
  }

  get headline(): Locator {
    return this.page.locator('.g-bar .g-say b').first();
  }

  node(name: string): Locator {
    return this.page.locator('.m-node', { hasText: name });
  }

  async nameFirm(name: string): Promise<void> {
    await this.page.getByLabel('Nazwa firmy').fill(name);
    await this.button('Dalej').click();
    await expect(this.page.locator('.t-tile').first()).toBeVisible();
  }

  tile(name: string): Locator {
    return this.page.locator('.t-tile', { has: this.page.locator('b', { hasText: new RegExp(`^${name}`) }) }).first();
  }

  async pick(name: string, count = 1): Promise<void> {
    // The corner: the middle of a ticked tile is its counter.
    await this.tile(name).locator('.t-pick').click({ position: { x: 24, y: 24 } });
    for (let i = 1; i < count; i += 1) {
      await this.page.getByRole('button', { name: `${name}: o jedno więcej` }).click();
    }
  }

  async connectChosen(): Promise<void> {
    await this.page.locator(':is(.g-act, .g-foot) button', { hasText: /^Podłącz/ }).click();
    await expect(this.form).toBeVisible();
  }

  get form(): Locator {
    return this.page.locator('.w-wrap:not([hidden]) form').first();
  }

  get done(): Locator {
    return this.page.locator('.w-done');
  }

  /** Walks the open wizard to its end the way a person would. */
  async walk(platform: string, name = platform): Promise<void> {
    await this.submit(platform, name);
    const later = this.page.getByRole('button', { name: 'Nie teraz' });
    await expect(this.done.or(later).first()).toBeVisible({ timeout: 30_000 });
    if (await later.isVisible()) await later.click();
    await expect(this.done).toBeVisible();
  }

  /** Every step filled in and sent, up to the last button. */
  async submit(platform: string, name = platform): Promise<void> {
    const returns = this.returns;
    const ended = async (): Promise<boolean> =>
      this.returns > returns || (await this.done.isVisible()) || (await this.page.getByRole('dialog').isVisible());
    await expect(this.form).toBeVisible({ timeout: 30_000 });
    const data = { name, connectionName: name, ...LOGIN_DATA[platform] };
    const forward = this.page
      .locator('.w-wrap:not([hidden]) form')
      .getByRole('button', { name: /^(Dalej|Połącz|Podłącz|Utwórz|Zaloguj|Autoryzuj|Kontynuuj|Zapisz|Przejdź|Dodaj po)/ })
      .last();
    const marketplaces = this.page.locator('.w-wrap [role=combobox], .w-wrap button[aria-haspopup]').first();
    for (let step = 0; step < 14; step += 1) {
      // The last step stays for a moment after it was sent.
      await expect.poll(async () => (await ended()) || (await forward.isEnabled({ timeout: 500 }).catch(() => false))).toBe(true);
      if (await ended()) return;
      for (const [field, value] of Object.entries(data)) {
        const input = this.page.locator(`.w-wrap:not([hidden]) [name="${field}"]`).first();
        if (await input.isVisible()) await input.fill(value);
      }
      if (platform === 'Amazon' && step === 0) {
        await marketplaces.click();
        await this.page.getByRole('option', { name: /Pol/ }).first().click();
        await this.page.keyboard.press('Escape');
      }
      const before = await this.textOfForm();
      if (before === null) continue;
      await forward.click();
      await expect
        .poll(async () => (await ended()) || (await this.textOfForm()) !== before, {
          message: `${platform}: the wizard is stuck on step ${step + 1}`,
        })
        .toBe(true);
    }
  }

  private async textOfForm(): Promise<string | null> {
    // The page may be on its way to a marketplace's login.
    return this.form.innerText({ timeout: 500 }).catch(() => null);
  }

  /** The summary's own way on: the next wizard, or the end. */
  async goOn(): Promise<void> {
    await this.done.locator('.button--primary').click();
    await expect(this.done).toBeHidden();
  }

  async showList(): Promise<void> {
    await this.page.getByRole('radio', { name: 'Lista' }).click();
    await expect(this.page.locator('.r-way')).toBeVisible();
  }

  row(account: string): Locator {
    return this.page.locator('.r-row', { has: this.page.locator('.r-name', { hasText: account }) });
  }
}
