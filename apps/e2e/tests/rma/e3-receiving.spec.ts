/**
 * RMA E3 receiving (#4624): a returned parcel is received on the bench screen
 * against a real shop, and the shop's stock follows what the operator decided.
 *
 * Mutating and live against the `olrma` stack: each test opens a merchandise
 * return in the local PrestaShop on an order OpenLinker already knows, receives
 * it through `/returns/receive` (scan, count, condition, fate, photo, close) and
 * reads the stock back from PrestaShop. Gated on `E2E_RMA=1`. The Shopify cell
 * also needs `SHOPIFY_STORE_DOMAIN`, `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET`
 * and the dev-store fixtures `SHOPIFY_E2E_TSHIRT_M_VARIANT_GID` and
 * `SHOPIFY_E2E_STOCKED_LOCATION_GID` (`apps/e2e/.env`), and skips without them.
 *
 * @module apps/e2e/tests/rma
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request as playwrightRequest, type Locator, type Page } from '@playwright/test';

import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import {
  ShopifyAdmin,
  shopifyAdminConfigFromEnv,
  shopifyFixturesFromEnv,
} from '../../src/api/shopify-admin';
import { LoginPage } from '../../src/pages/login.page';
import { rmaOl, type RmaOl } from '../../src/support/rma-ol';
import { shopifyReturnInOl } from '../../src/support/rma-shopify-flow';
import {
  createPsReturn,
  psStock,
  waitForPsReturn as waitForReturn,
} from '../../src/support/rma-ps-flow';

const RMA = process.env.E2E_RMA === '1';
const HERE = dirname(fileURLToPath(import.meta.url));
const PHOTO = resolve(
  HERE,
  '../../../../docs/plans/mockups/returns-rma-v2/products/photo-shirt-full.jpg'
);
/**
 * The receive screen waits this long for an undo before it writes, and only
 * while the page stays open: a test keeps the page and polls the line instead.
 */
const UNDO_MS = 8_000;

interface ReturnLine {
  id: string;
  quantityAdvised: number;
  quantityReceived: number;
  quantityRestocked: number;
  quantityScrapped: number;
  quantitySetAside?: number;
  setAsideReason?: string | null;
  condition?: string | null;
  custodyState: string;
}

test.describe('RMA E3 receiving (#4624)', () => {
  test.skip(!RMA, 'needs the olrma sandbox stack (E2E_RMA=1)');
  test.describe.configure({ mode: 'serial', timeout: 900_000 });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
  });

  test('D3, D4, D5, E1 PrestaShop: more units than announced, condition and photo, back to stock', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('prestashop');
    const ps = await createPsReturn(7, 2);
    const returnId = await waitForReturn(ol, jobs, connectionId, ps.id);
    const before = await psStock(ps.productId, ps.attributeId);

    await openParcel(page, env.webUrl, String(ps.id));
    await page.getByRole('button', { name: 'Więcej' }).click();
    await expect(page.locator('.rv-surplus')).toContainText('1 szt. ponad zgłoszenie');
    await opt(page, 'Odeślij klientowi').click();
    await opt(page, 'Nowy, z metką').click();
    await expect(opt(page, 'Na stan').and(page.locator('[data-on]'))).toBeVisible();
    await page.locator('.rv-step input[type=file]').setInputFiles(PHOTO);
    await expect(page.locator('.rv-photo-add')).toContainText('Zdjęć: 1');
    await closeParcel(page, ps.id);
    // The third unit is more than the order sold, so the close stops after the undo
    // window and asks; the operator confirms the parcel really holds it.
    const overSold = page.getByTestId('receive-over-returned');
    await expect(overSold).toContainText('Zapisz mimo to tylko wtedy', { timeout: UNDO_MS + 30_000 });
    await overSold.getByRole('button', { name: 'Zapisz mimo to' }).click();

    const line = await waitForLine(
      ol,
      returnId,
      // set-aside is written after the restock, so wait for it too.
      (l) => l.quantityReceived === 3 && l.quantityRestocked === 2 && l.quantitySetAside === 1
    );
    expect(line).toMatchObject({
      quantityAdvised: 3,
      condition: 'new',
      quantitySetAside: 1,
      setAsideReason: 'send_back',
    });
    const photos = await ol.get<unknown[]>(`/returns/${returnId}/photos`);
    expect(photos).toHaveLength(1);
    const after = await psStock(ps.productId, ps.attributeId);
    expect(after - before).toBe(2);

    await page.goto(`${env.webUrl}/returns/${returnId}`);
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'D3-E1',
      platform: 'prestashop',
      status: 'ok',
      note:
        `PrestaShop return ${ps.id}: 2 announced, 3 in the parcel; 2 new to stock (PrestaShop stock ${before} -> ${after}), ` +
        '1 set aside to send back, condition and 1 photo recorded',
      channelResponse: { psStockBefore: before, psStockAfter: after, line, photos: photos.length },
    });
  });

  test('D1, D2, E4 PrestaShop: fewer units than announced; a restock the shop cannot place is settled by hand', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('prestashop');
    // Order 6 in the local shop mirrors an Allegro order, so its return line has no
    // order line to join, and its SKU names a variant in more than one master.
    const ps = await createPsReturn(6, 2);
    const returnId = await waitForReturn(ol, jobs, connectionId, ps.id);
    const before = await psStock(ps.productId, ps.attributeId);

    await openParcel(page, env.webUrl, String(ps.id));
    await page.getByRole('button', { name: 'Mniej' }).click();
    await opt(page, 'Otwarty, bez śladów użycia').click();
    await closeParcel(page, ps.id);

    const warning = page.getByTestId('receive-restock-blocked');
    await expect(warning).toContainText(`Paczka #${ps.id}: 1 szt. nie trafiło na stan`, {
      timeout: 30_000,
    });
    const line = await waitForLine(ol, returnId, (l) => l.quantityReceived === 1);
    expect(line).toMatchObject({ quantityAdvised: 2, quantityRestocked: 0, condition: 'opened' });
    const detail = await ol.get<{ restockBlocks: Array<{ reason: string; quantity: number }> }>(
      `/returns/${returnId}`
    );
    expect(detail.restockBlocks).toEqual([expect.objectContaining({ quantity: 1 })]);
    expect(await psStock(ps.productId, ps.attributeId)).toBe(before);

    await warning.getByRole('button', { name: 'Otwórz zwrot' }).click();
    await expect(page).toHaveURL(new RegExp(`/returns/${returnId}$`));
    await page.getByRole('button', { name: 'Szczegóły i historia' }).click();
    await page.getByRole('button', { name: 'Oznacz stan jako obsłużony ręcznie' }).click();
    await ol.waitFor(
      'the blocked restock is settled',
      async () => {
        const now = await ol.get<{ restockBlocks: unknown[]; restockAttestations: unknown[] }>(
          `/returns/${returnId}`
        );
        return now.restockBlocks.length === 0 && now.restockAttestations.length === 1
          ? now
          : undefined;
      },
      30_000
    );
    await recordCell(page, testInfo, {
      feature: 'D1-D2-E4',
      platform: 'prestashop',
      status: 'ok',
      note:
        `PrestaShop return ${ps.id}: 2 announced, 1 in the parcel, 1 still expected; the restock was refused ` +
        `(${detail.restockBlocks[0]?.reason}), the bench said so on close, and the operator marked it handled by hand`,
      channelResponse: { psStock: before, line, restockBlocks: detail.restockBlocks },
    });
  });

  test('E2 PrestaShop: a damaged unit is scrapped and the shop stock does not move', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('prestashop');
    const ps = await createPsReturn(6, 1);
    const returnId = await waitForReturn(ol, jobs, connectionId, ps.id);
    const before = await psStock(ps.productId, ps.attributeId);

    await openParcel(page, env.webUrl, String(ps.id));
    await opt(page, 'Uszkodzony').click();
    await expect(opt(page, 'Do naprawy').and(page.locator('[data-on]'))).toBeVisible();
    await opt(page, 'Utylizacja').click();
    await closeParcel(page, ps.id);

    const line = await waitForLine(ol, returnId, (l) => l.quantityScrapped === 1);
    expect(line).toMatchObject({
      condition: 'damaged',
      custodyState: 'disposed',
      quantityRestocked: 0,
    });
    const after = await psStock(ps.productId, ps.attributeId);
    expect(after).toBe(before);

    await page.goto(`${env.webUrl}/returns/${returnId}`);
    await recordCell(page, testInfo, {
      feature: 'E2',
      platform: 'prestashop',
      status: 'ok',
      note: `PrestaShop return ${ps.id}: damaged unit scrapped; PrestaShop stock unchanged at ${after}`,
      channelResponse: { psStockBefore: before, psStockAfter: after, line },
    });
  });
  test('E3 Shopify: the summary warns that Shopify may have restocked already, then restocks there', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const config = shopifyAdminConfigFromEnv();
    const gids = shopifyFixturesFromEnv();
    test.skip(config === null, 'SHOPIFY_* not set');
    test.skip(gids === null, 'SHOPIFY_E2E_*_GID fixtures not set (see shopifyFixturesFromEnv)');
    const { tshirtMVariant, stockedLocation } = gids!;
    const shopify = new ShopifyAdmin(config!);
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('shopify');
    const { returnId } = await shopifyReturnInOl(
      ol,
      shopify,
      jobs,
      connectionId,
      tshirtMVariant,
      '82.99'
    );
    const { externalReturnId } = await ol.get<{ externalReturnId: string }>(`/returns/${returnId}`);
    const before = await shopify.available(tshirtMVariant, stockedLocation);

    await openParcel(page, env.webUrl, externalReturnId);
    await opt(page, 'Nowy, z metką').click();
    await finishChecking(page).click();
    const close = summary(page).getByRole('button', { name: 'Zamknij paczkę' });
    await expect(summary(page)).toContainText('Sprawdź stan przed przyjęciem');
    await expect(close).toBeDisabled();
    await page.getByLabel('Stan sprawdzony: tych sztuk nie ma jeszcze na stanie').check();
    await close.click();

    const line = await waitForLine(ol, returnId, (l) => l.quantityRestocked === 1);
    expect(line).toMatchObject({ condition: 'new', custodyState: 'disposed' });
    const after = await shopify.available(tshirtMVariant, stockedLocation);
    expect(after).toBe((before ?? 0) + 1);

    await page.goto(`${env.webUrl}/returns/${returnId}`);
    await recordCell(page, testInfo, {
      feature: 'E3-double-stock',
      platform: 'shopify',
      status: 'ok',
      note:
        `Shopify return ${externalReturnId}: the bench summary asked to confirm Shopify had not restocked it already; ` +
        `restocked through OpenLinker, Shopify available ${before} -> ${after}`,
      channelResponse: { shopifyAvailableBefore: before, shopifyAvailableAfter: after, line },
    });
  });
  test('E3 bench: a packer receives a parcel at /bench/returns, with no access to money or the return page', async ({
    page,
    browser,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('prestashop');
    const username = `rma-packer-${Date.now()}`;
    const created = await ol.post<{ temporaryPassword: string }>('/users', {
      displayName: 'Pakowacz RMA',
      username,
      role: 'packer',
    });
    expect(created.status).toBe(201);
    const password = `Rma-${Date.now()}-pakowacz!`;
    // A clean client: the page's own carries the admin session.
    const api = await playwrightRequest.newContext();
    const login = await api.post(`${env.apiUrl}/v1/auth/login`, {
      data: { username, password: created.body.temporaryPassword },
    });
    const loginBody = (await login.json()) as { accessToken?: string; access_token?: string };
    const accessToken = loginBody.accessToken ?? loginBody.access_token;
    expect(accessToken, JSON.stringify(Object.keys(loginBody))).toBeTruthy();
    const changed = await api.post(`${env.apiUrl}/v1/auth/me/password`, {
      data: { currentPassword: created.body.temporaryPassword, newPassword: password },
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(changed.ok(), await changed.text()).toBe(true);
    await api.dispose();

    const ps = await createPsReturn(7, 1);
    const returnId = await waitForReturn(ol, jobs, connectionId, ps.id);
    const before = await psStock(ps.productId, ps.attributeId);

    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const bench = await context.newPage();
    await bench.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
    const loginPage = new LoginPage(bench);
    await loginPage.goto();
    await loginPage.login(username, password);
    await expect(bench).toHaveURL(/\/bench/);
    await bench.goto(`${env.webUrl}/bench/returns`);
    await bench.getByLabel('Kod z etykiety').fill(String(ps.id));
    await bench.getByRole('button', { name: 'Otwórz', exact: true }).click();
    await expect(bench.locator('#rv-unit-name')).toBeVisible();
    await opt(bench, 'Nowy, z metką').click();
    await closeParcel(bench, ps.id);

    const line = await waitForLine(ol, returnId, (l) => l.quantityRestocked === 1);
    expect(line).toMatchObject({ condition: 'new' });
    expect(await psStock(ps.productId, ps.attributeId)).toBe(before + 1);
    // The bench never gets the app shell: the return page sends a packer back to the bench.
    await bench.goto(`${env.webUrl}/returns/${returnId}`);
    await expect(bench).toHaveURL(/\/bench$/);
    await bench.goto(`${env.webUrl}/bench/returns`);
    await recordCell(bench, testInfo, {
      feature: 'E3-bench',
      platform: 'prestashop',
      status: 'ok',
      note: `a packer received PrestaShop return ${ps.id} at /bench/returns: stock ${before} -> ${before + 1}; the return page stays closed to the role`,
      channelResponse: { line },
    });
    await context.close();
  });
});

/** One answer tile, by its label alone: a hint may name another answer. */
function opt(page: Page, label: string): Locator {
  return page.locator('label.rv-opt', {
    has: page.locator('.rv-opt__label', { hasText: new RegExp(`^${label}$`) }),
  });
}

/** Opens the receive screen and the parcel by what the scanner would read: the return number. */
async function openParcel(page: Page, webUrl: string, code: string): Promise<void> {
  await page.goto(`${webUrl}/returns/receive`);
  await page.getByLabel('Kod z etykiety').fill(code);
  await page.getByRole('button', { name: 'Otwórz', exact: true }).click();
  await expect(page.locator('#rv-unit-name')).toBeVisible();
}

/**
 * The inspect step's primary action in the product card (a region named by the
 * product): "close" for one product, "finish" for more. The parcel side panel
 * (a complementary landmark) has its own "Zamknij paczkę", which this skips.
 */
function finishChecking(page: Page): Locator {
  return page
    .getByRole('region')
    .getByRole('button', { name: /^(Zamknij paczkę|Zakończ sprawdzanie)$/ });
}

/** The summary card, named by its "Paczka #... sprawdzona" heading. */
function summary(page: Page): Locator {
  return page.getByRole('region', { name: /^Paczka #.+ sprawdzona$/ });
}

/**
 * Finishes checking and closes the parcel on the summary. The writes go out
 * after the undo window; callers keep the page open and poll the line.
 */
async function closeParcel(page: Page, psReturnId: number): Promise<void> {
  await finishChecking(page).click();
  await expect(summary(page)).toBeVisible();
  // A shop that restocks its own returns asks first; these parcels were not restocked there.
  const confirm = page.getByLabel('Stan sprawdzony: tych sztuk nie ma jeszcze na stanie');
  if (await confirm.isVisible()) await confirm.check();
  await summary(page).getByRole('button', { name: 'Zamknij paczkę' }).click();
  await expect(page.locator('.rv-closed')).toContainText(`Paczka #${psReturnId} zamknięta`);
}

async function waitForLine(
  ol: RmaOl,
  returnId: string,
  done: (l: ReturnLine) => boolean
): Promise<ReturnLine> {
  return ol.waitFor(
    `return ${returnId} received`,
    async () => {
      const view = await ol.get<{ lines: ReturnLine[] }>(`/returns/${returnId}/receive-view`);
      const line = view.lines[0];
      return line !== undefined && done(line) ? line : undefined;
    },
    UNDO_MS + 60_000
  );
}
