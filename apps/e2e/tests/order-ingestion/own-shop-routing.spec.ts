/**
 * Order ingestion: a catalogue shop is a sales channel until the operator says otherwise (#4452)
 *
 * With the OMS on, #3487 skipped routing for every order whose source
 * connection had `ProductMaster` enabled, so a shop that is both the catalogue
 * and a real sales channel never put a parcel on the pack bench, and the order
 * page blamed the shipping address. #4452 keys the skip on the operator's
 * per-connection answer (`config.ownShopOrdersBypassRouting`) instead.
 *
 * Two orders through the SAME PrestaShop connection, one per answer, so the
 * difference can only come from the answer:
 *   1. not marked as packed in the shop -> routed (`handledInOpenLinker`,
 *      no skip reason), and the connection page asks the question;
 *   2. marked as packed in the shop -> `own-shop-order`, no fulfilment work,
 *      and the order page says where it is packed, with the way to change it.
 *
 * Before #4452 the first test fails on the skip reason and the second on the
 * missing notice; screenshots of every screen are attached either way, which is
 * the before/after record the issue asks for.
 *
 * MUTATING: synthesizes real PrestaShop orders and writes the connection's
 * capabilities and config (restored afterwards). Needs the OMS on (a
 * connection holding the sourcing claim with an active location), so it skips
 * on a stack that does not route.
 *
 * @module tests/order-ingestion
 */
import type { Locator, Page, TestInfo } from '@playwright/test';

import { test, expect } from '../../src/fixtures/test';
import type { Connection, OrderRecord, Product, ProductVariant } from '../../src/api/api.types';
import type { ApiClient } from '../../src/api/api-client';
import { ensureOrderFeedSeeded } from '../../src/support/order-feed-seed';
import {
  buildPrestashopWebserviceClient,
  resolvePrestashopStore,
  synthesizeOrder,
} from '../../src/support/order-synthesis';

const KEY = 'ownShopOrdersBypassRouting';

/** Whether any connection claims sourcing, i.e. OpenLinker routes orders. */
function omsRoutes(connections: readonly Connection[]): boolean {
  return connections.some((connection) => {
    const claim = (connection.config ?? {})['sourcingAuthority'];
    return (
      connection.status === 'active' &&
      (claim === true ||
        (typeof claim === 'object' &&
          claim !== null &&
          (claim as { enabled?: unknown }).enabled === true))
    );
  });
}

/**
 * A viewport screenshot with `target` scrolled into view, taken once the page
 * has settled. A full-page capture of the floating app shell renders the shell
 * detached from the content, and an early capture catches the page fade-in.
 * `start` pins the target under the top bar, so two builds of one page frame
 * the same rows and line up in a before/after comparison.
 */
async function shot(
  page: Page,
  testInfo: TestInfo,
  name: string,
  target: Locator,
  block: 'center' | 'start' = 'center'
): Promise<void> {
  await target.evaluate((element, where) => {
    (element as HTMLElement).style.scrollMarginTop = '84px';
    element.scrollIntoView({ block: where });
  }, block);
  await page.waitForTimeout(900);
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

/**
 * Wait for the connection page to settle and return what its screenshots pin:
 * the capabilities panel heading, on both builds. On a build with the own-shop
 * question it also waits for the question to open (it waits for the OMS
 * routing state before expanding), so the capture does not catch it mid-way.
 */
async function connectionTarget(page: Page): Promise<Locator> {
  const count = page.getByTestId('capability-count');
  await expect(count).toBeVisible({ timeout: 30_000 });
  const question = page.getByTestId('own-shop-packing-section');
  if ((await question.count()) > 0) {
    await expect(question).toHaveAttribute('data-open', 'true', { timeout: 15_000 });
    // Let the reveal animation finish.
    await page.waitForTimeout(1_500);
  }
  return count;
}

/**
 * A simple product (one variant, priced) of this shop. A PrestaShop order line
 * without a combination resolves to OpenLinker's synthetic variant only for a
 * simple product; for a product with combinations it resolves to no variant,
 * and the router then refuses the line for want of a stock position, which
 * would hide the routing outcome this spec is about.
 */
async function pickSimpleDriver(
  api: ApiClient,
  connectionId: string
): Promise<{ product: Product; variant: ProductVariant } | undefined> {
  const page = await api.products.list({ limit: 50, connectionId });
  for (const summary of page.items) {
    const product = await api.products.getById(summary.id);
    const variants =
      product.variants && product.variants.length > 0
        ? product.variants
        : (await api.products.listVariants(summary.id)).items;
    const only = variants.length === 1 ? variants[0] : undefined;
    if (only && only.price !== null && only.price > 0) return { product, variant: only };
  }
  return undefined;
}

test.describe('order ingestion: own-shop routing answer (#4452)', () => {
  // Tall enough that each screenshot shows the section with its context.
  test.use({ viewport: { width: 1440, height: 1400 } });

  let store: Connection | undefined;
  let original: Pick<Connection, 'enabledCapabilities' | 'config'> | undefined;
  let driver: { product: Product; variant: ProductVariant } | undefined;

  test.beforeEach(async ({ api, world, jobs }) => {
    test.skip(
      !buildPrestashopWebserviceClient(world),
      'needs OL_PS_WEBSERVICE_KEY (+ a resolvable PS base URL) to synthesize PrestaShop orders'
    );
    store = resolvePrestashopStore(world);
    test.skip(!store, 'needs an active PrestaShop connection');
    test.skip(
      !omsRoutes(await api.connections.list()),
      'needs the OMS on (a connection holding the sourcing claim)'
    );

    const connection = await api.connections.getById(store!.id);
    test.skip(
      !connection.enabledCapabilities.includes('ProductMaster'),
      'needs a PrestaShop connection that is the product catalogue'
    );
    original = { enabledCapabilities: connection.enabledCapabilities, config: connection.config };
    if (!connection.enabledCapabilities.includes('OrderSource')) {
      await api.connections.update(store!.id, {
        enabledCapabilities: [...connection.enabledCapabilities, 'OrderSource'],
        orderSyncStart: { mode: 'now' },
      });
    }
    driver = await pickSimpleDriver(api, store!.id);
    test.skip(!driver, 'needs a simple, priced product in this shop');
    // The feed starts from "now" (#4228): seed it before the orders exist.
    await ensureOrderFeedSeeded(api, jobs, store!.id);
  });

  test.afterEach(async ({ api }) => {
    if (!store || !original) return;
    await api.connections
      .update(store.id, {
        enabledCapabilities: original.enabledCapabilities,
        config: original.config ?? {},
      })
      .catch(() => undefined);
  });

  test('routes an order from a catalogue shop the operator did not mark as packed in the shop', async ({
    api,
    world,
    jobs,
    poll,
    page,
  }, testInfo) => {
    await api.connections.update(store!.id, { configPatch: { [KEY]: null } });

    const { order } = await synthesizeOrder({ api, world, jobs, poll }, { driver });
    const settled = await poll.until(
      () => api.orders.getById(order.internalOrderId),
      (record: OrderRecord) =>
        Boolean(record.handledInOpenLinker) ||
        Boolean(record.fulfillmentRoutingSkipReason) ||
        Boolean(record.fulfillmentBlockReason),
      { timeoutMs: 90_000, message: `a routing outcome for order ${order.internalOrderId}` }
    );

    await page.goto(`/orders/${order.internalOrderId}`);
    await expect(page.locator('#fulfilment-tasks')).toBeVisible({ timeout: 30_000 });
    await shot(page, testInfo, '1-order-not-marked', page.locator('#packing'), 'start');

    await page.goto(`/connections/${store!.id}`);
    await shot(page, testInfo, '2-connection-question', await connectionTarget(page), 'start');

    expect(
      settled.fulfillmentRoutingSkipReason ?? null,
      'a catalogue shop with no answer is a sales channel: its order must not be skipped as own-shop'
    ).toBeNull();
    expect(
      settled.handledInOpenLinker,
      `the order reaches the pack bench (block reason: ${settled.fulfillmentBlockReason ?? 'none'})`
    ).toBeTruthy();
    await expect(page.getByTestId('own-shop-packing-section')).toHaveAttribute('data-open', 'true');
    // No answer is stored, so neither option is checked and the hint says what happens meanwhile.
    await expect(page.getByRole('radio', { name: /I pack in OpenLinker/ })).not.toBeChecked();
    await expect(page.getByRole('radio', { name: /I pack in the shop's panel/ })).not.toBeChecked();
    await expect(page.getByText(/Until you choose, orders go to the pack bench\./)).toBeVisible();
  });

  test('skips an order from a shop marked as packed in the shop, and says so on the order', async ({
    api,
    world,
    jobs,
    poll,
    page,
  }, testInfo) => {
    await page.goto(`/connections/${store!.id}`);
    const target = await connectionTarget(page);
    const inShop = page.getByRole('radio', { name: /I pack in the shop's panel/ });
    if (await inShop.isVisible().catch(() => false)) {
      // Choose it the way an operator does, so the screen is what is under test.
      await inShop.check();
      await expect(inShop).toBeChecked();
      await shot(page, testInfo, '3-connection-marked', target, 'start');
    } else {
      // No question on this build: set the stored answer directly.
      await api.connections.update(store!.id, { configPatch: { [KEY]: true } });
      await shot(page, testInfo, '3-connection-no-question', target, 'start');
    }
    await expect
      .poll(async () => (await api.connections.getById(store!.id)).config?.[KEY], {
        timeout: 15_000,
      })
      .toBe(true);

    const { order } = await synthesizeOrder({ api, world, jobs, poll }, { driver });
    const settled = await poll.until(
      () => api.orders.getById(order.internalOrderId),
      (record: OrderRecord) =>
        Boolean(record.handledInOpenLinker) ||
        Boolean(record.fulfillmentRoutingSkipReason) ||
        Boolean(record.fulfillmentBlockReason),
      { timeoutMs: 90_000, message: `a routing outcome for order ${order.internalOrderId}` }
    );

    await page.goto(`/orders/${order.internalOrderId}`);
    await expect(page.locator('#fulfilment-tasks')).toBeVisible({ timeout: 30_000 });
    await shot(page, testInfo, '4-order-marked', page.locator('#packing'), 'start');

    expect(settled.fulfillmentRoutingSkipReason).toBe('own-shop-order');
    expect(settled.handledInOpenLinker ?? null).toBeNull();
    await expect(page.getByTestId('own-shop-skip-notice')).toContainText(
      'you pack this order in the'
    );
    const packing = page.getByTestId('packed-in-shop');
    await expect(packing).toContainText('You pack this order in the');
    await expect(packing.getByRole('link', { name: 'Change where you pack' })).toHaveAttribute(
      'href',
      `/connections/${store!.id}#own-shop-packing`
    );
  });
});
