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
  'InPost Buy': { clientId: 'vh', clientSecret: 's', organizationId: '0cd818aa-bd74-4094-bc91-14c520cfed62' },
  DPD: { login: 'sklep', password: 'p', payerFid: '1495', ...SENDER, senderCompany: 'Mój Sklep', senderAddress: 'Polna 4', senderPostalCode: '05-800' },
  DHL: { username: 'API', password: 'p', accountNumber: '6000123', ...SENDER, senderCompany: 'Mój Sklep', senderStreet: 'Polna', senderHouseNumber: '4', senderPostalCode: '05-800' },
  Furgonetka: {},
  inFakt: { apiKey: 'k' },
  eparagony: { clientId: 'ep', clientSecret: 's', integrationId: 'ol:1', posId: '1' },
  KSeF: { sellerNip: '5252556107', sellerName: 'Mój Sklep', sellerAddressLine1: 'Polna 4', sellerCity: 'Pruszków', sellerPostalCode: '05-800', secret: 't' },
};
/** The way on from a finished wizard: to the next one, or to the end. */
const WAY_ON = /^(Dalej: |Zakończ$)/;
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
    await this.expectShown();
  }

  /** The firms are there; each one is a line that unfolds. */
  async expectShown(): Promise<void> {
    await expect(this.main.locator('button[aria-expanded]').first()).toBeVisible({ timeout: 30_000 });
  }

  private get main(): Locator {
    return this.page.getByRole('main');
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
    return this.main.getByRole('button', { name, exact: true }).first();
  }

  get guide(): Locator {
    return this.page.getByRole('region', { name: 'Przewodnik' });
  }

  get map(): Locator {
    return this.page.getByRole('region', { name: 'Mapa połączeń' });
  }

  async expectSays(headline: string): Promise<void> {
    await expect(this.guide.getByText(headline, { exact: true }).first()).toBeVisible();
  }

  node(name: string): Locator {
    return this.map.getByRole('button').filter({ hasText: name });
  }

  /** Several accounts of one platform lie on one card. */
  pile(platform: string): Locator {
    return this.map.getByRole('button', { name: new RegExp(`^${platform}: .*, pokaż wszystkie$`) }).first();
  }

  /** Whose way is shown: the bar of the chosen account, a sheet at the bottom of a phone. */
  answer(place: string): Locator {
    return this.page.getByRole('listitem').filter({ hasText: new RegExp(`^${place}`) });
  }

  /** The accounts that cannot work until their data is replaced. */
  get broken(): Locator {
    return this.map.getByText('Popraw dane', { exact: true });
  }

  /** The platforms waiting for their wizard. */
  get queue(): Locator {
    return this.guide.getByRole('list', { name: 'Do podłączenia' }).getByRole('listitem');
  }

  get ticked(): Locator {
    return this.guide.getByRole('checkbox', { checked: true });
  }

  async nameFirm(name: string): Promise<void> {
    await this.page.getByLabel('Nazwa firmy').fill(name);
    await this.button('Dalej').click();
    await expect(this.guide.getByRole('checkbox').first()).toBeVisible();
  }

  /** "InPost Buy" is another platform than "InPost". */
  tile(name: string): Locator {
    return this.guide.getByRole('checkbox', { name: new RegExp(`^${name}(?! Buy)`) }).first();
  }

  async pick(name: string, count = 1): Promise<void> {
    await this.tile(name).click();
    await expect(this.tile(name)).toBeChecked();
    for (let i = 1; i < count; i += 1) {
      await this.page.getByRole('button', { name: `${name}: o jedno więcej` }).click();
    }
  }

  async connectChosen(): Promise<void> {
    await this.guide.getByRole('button', { name: /^Podłącz( wybrane|$)/ }).click();
    await expect(this.form).toBeVisible();
  }

  get form(): Locator {
    return this.guide.locator('form').filter({ visible: true }).first();
  }

  get done(): Locator {
    return this.guide.getByRole('status').filter({ has: this.page.getByRole('button', { name: WAY_ON }) });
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
    const forward = this.form
      .getByRole('button', { name: /^(Dalej|Połącz|Podłącz|Utwórz|Zaloguj|Autoryzuj|Kontynuuj|Zapisz|Przejdź|Dodaj po)/ })
      .last();
    const marketplaces = this.guide.locator('[role=combobox], button[aria-haspopup]').first();
    for (let step = 0; step < 14; step += 1) {
      // The last step stays for a moment after it was sent.
      await expect.poll(async () => (await ended()) || (await forward.isEnabled({ timeout: 500 }).catch(() => false))).toBe(true);
      if (await ended()) return;
      for (const [field, value] of Object.entries(data)) {
        const input = this.form.locator(`[name="${field}"]`).first();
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
    await this.done.getByRole('button', { name: WAY_ON }).click();
    await expect(this.done).toBeHidden();
  }

  async showList(): Promise<void> {
    await this.page.getByRole('radio', { name: 'Lista' }).click();
    await expect(this.way).toBeVisible();
  }

  private get way(): Locator {
    return this.page.getByRole('region', { name: 'Droga zamówienia' });
  }

  row(account: string): Locator {
    return this.way.locator(':scope > div').filter({ has: this.page.getByRole('button', { name: new RegExp(`^${account}`) }) });
  }
}
