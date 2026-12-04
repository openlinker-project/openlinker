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
 *      and the order page says where it is packed.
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
import type { Page, TestInfo } from '@playwright/test';

import { test, expect } from '../../src/fixtures/test';
import type { Connection, OrderRecord } from '../../src/api/api.types';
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

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const body = await page.screenshot({ fullPage: true });
  await testInfo.attach(name, { body, contentType: 'image/png' });
}

test.describe('order ingestion: own-shop routing answer (#4452)', () => {
  let store: Connection | undefined;
  let original: Pick<Connection, 'enabledCapabilities' | 'config'> | undefined;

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

    const { order } = await synthesizeOrder({ api, world, jobs, poll });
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
    await page.locator('#fulfilment-tasks').scrollIntoViewIfNeeded();
    await shot(page, testInfo, '1-order-not-marked');

    await page.goto(`/connections/${store!.id}`);
    await expect(page.getByTestId('capability-count')).toBeVisible({ timeout: 30_000 });
    await shot(page, testInfo, '2-connection-question');

    expect(
      settled.fulfillmentRoutingSkipReason ?? null,
      'a catalogue shop with no answer is a sales channel: its order must not be skipped as own-shop'
    ).toBeNull();
    expect(
      settled.handledInOpenLinker,
      `the order reaches the pack bench (block reason: ${settled.fulfillmentBlockReason ?? 'none'})`
    ).toBeTruthy();
    await expect(page.getByTestId('own-shop-packing-section')).toHaveAttribute('data-open', 'true');
    await expect(page.getByRole('radio', { name: /In OpenLinker/ })).toBeChecked();
  });

  test('skips an order from a shop marked as packed in the shop, and says so on the order', async ({
    api,
    world,
    jobs,
    poll,
    page,
  }, testInfo) => {
    await page.goto(`/connections/${store!.id}`);
    const inShop = page.getByRole('radio', { name: /In this shop's panel/ });
    if (await inShop.isVisible().catch(() => false)) {
      // Choose it the way an operator does, so the screen is what is under test.
      await inShop.check();
      await expect(inShop).toBeChecked();
      await shot(page, testInfo, '3-connection-marked');
    } else {
      // No question on this build: set the stored answer directly.
      await api.connections.update(store!.id, { configPatch: { [KEY]: true } });
      await shot(page, testInfo, '3-connection-no-question');
    }
    await expect
      .poll(async () => (await api.connections.getById(store!.id)).config?.[KEY], {
        timeout: 15_000,
      })
      .toBe(true);

    const { order } = await synthesizeOrder({ api, world, jobs, poll });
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
    await page.locator('#fulfilment-tasks').scrollIntoViewIfNeeded();
    await shot(page, testInfo, '4-order-marked');

    expect(settled.fulfillmentRoutingSkipReason).toBe('own-shop-order');
    expect(settled.handledInOpenLinker ?? null).toBeNull();
    const notice = page.getByTestId('own-shop-skip-notice');
    await expect(notice).toContainText('This shop is marked as your own.');
    await expect(notice.getByRole('link', { name: "Change the shop's role" })).toHaveAttribute(
      'href',
      `/connections/${store!.id}`
    );
  });
});
