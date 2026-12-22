/**
 * RMA E1 ingestion (#4624): returns reach OpenLinker from each channel, with
 * the source's reason, comment and status, and a Shopify request can be
 * approved from OpenLinker.
 *
 * Mutating and live against the `olrma` stack: it creates a Shopify order and
 * return request on the dev store and a merchandise return in the local
 * PrestaShop. Erli is read only (the demo key's order 260917x10001 already
 * carries a return); the Erli orders poll is never run. Gated on `E2E_RMA=1`.
 *
 * @module apps/e2e/tests/rma
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { expect, test } from '../../src/fixtures/test';
import {
  ShopifyAdmin,
  shopifyAdminConfigFromEnv,
  shopifyFixturesFromEnv,
} from '../../src/api/shopify-admin';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl, type RmaOl, type ReturnListPage } from '../../src/support/rma-ol';

const run = promisify(execFile);
const RMA = process.env.E2E_RMA === '1';
const PS_CONTAINER = process.env.E2E_PS_CONTAINER ?? 'olrma-prestashop';
const PG_CONTAINER = process.env.E2E_PG_CONTAINER ?? 'olrma-postgres';
const ERLI_ORDER_WITH_RETURN = '260917x10001';

type Jobs = {
  trigger(input: { connectionId: string; jobType: string; payload?: unknown }): Promise<string>;
};

interface ReturnDetail {
  id: string;
  externalReturnId: string | null;
  internalOrderId: string | null;
  rawStatus: string | null;
  authorizedAt: string | null;
  authorizeAvailability: { supported: boolean; reason: string | null };
  lines: Array<{
    sku: string | null;
    name: string | null;
    quantityAdvised: number;
    note: string | null;
    sourceReasonCode: string | null;
  }>;
}

test.describe('RMA E1 ingestion (#4624)', () => {
  test.skip(!RMA, 'needs the olrma sandbox stack (E2E_RMA=1)');
  test.describe.configure({ mode: 'serial', timeout: 900_000 });

  test('E1-approve Shopify: a requested return is approved at Shopify from OpenLinker', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const config = shopifyAdminConfigFromEnv();
    test.skip(config === null, 'SHOPIFY_* not set');
    const mug = shopifyFixturesFromEnv()?.mugVariant;
    test.skip(mug === undefined, 'SHOPIFY_E2E_*_GID fixtures not set (see shopifyFixturesFromEnv)');
    const shopify = new ShopifyAdmin(config!);
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('shopify');

    const order = await shopify.createFulfilledOrder([{ variantId: mug!, quantity: 1 }], '43.49');
    const orderNumber = order.name.replace(/^#/, '');
    await ol.waitFor(`order ${order.name} in OpenLinker`, async () => {
      await jobs.trigger({ connectionId, jobType: 'marketplace.orders.poll' });
      return findOrderByNumber(ol, connectionId, orderNumber);
    });
    const shopifyReturnGid = await shopify.requestReturn(order.id);
    const shopifyReturnId = shopifyReturnGid.split('/').pop() ?? '';
    const ingested = await waitForReturn(
      ol,
      jobs,
      connectionId,
      shopifyReturnId,
      'marketplace.returns.poll'
    );

    const before = await ol.get<ReturnDetail>(`/returns/${ingested}`);
    expect(before.authorizeAvailability).toEqual({ supported: true, reason: null });
    expect(before.authorizedAt).toBeNull();

    // The operator's path: Akceptuj in the header, then confirm in the dialog.
    await page.goto(`${env.webUrl}/returns/${ingested}?lang=pl`);
    await page.getByRole('button', { name: 'Akceptuj', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('instrukcją zwrotu');
    await dialog.getByRole('button', { name: 'Akceptuj', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Akceptuj', exact: true })).toHaveCount(0);
    expect(await shopify.returnStatus(shopifyReturnGid)).toBe('OPEN');
    const after = await ol.get<ReturnDetail>(`/returns/${ingested}`);
    expect(after.authorizedAt).not.toBeNull();
    await recordCell(page, testInfo, {
      feature: 'E1-approve',
      platform: 'shopify',
      status: 'ok',
      note: `Shopify return ${shopifyReturnId} (order ${order.name}) REQUESTED -> approved from OpenLinker -> OPEN`,
      channelResponse: { shopifyStatus: 'OPEN', authorizedAt: after.authorizedAt },
    });
  });

  test('E1-cancelled Shopify: a return cancelled at Shopify reads as cancelled and leaves the worklist', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const config = shopifyAdminConfigFromEnv();
    test.skip(config === null, 'SHOPIFY_* not set');
    const mug = shopifyFixturesFromEnv()?.mugVariant;
    test.skip(mug === undefined, 'SHOPIFY_E2E_*_GID fixtures not set (see shopifyFixturesFromEnv)');
    const shopify = new ShopifyAdmin(config!);
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('shopify');

    const order = await shopify.createFulfilledOrder([{ variantId: mug!, quantity: 1 }], '43.49');
    const orderNumber = order.name.replace(/^#/, '');
    await ol.waitFor(`order ${order.name} in OpenLinker`, async () => {
      await jobs.trigger({ connectionId, jobType: 'marketplace.orders.poll' });
      return findOrderByNumber(ol, connectionId, orderNumber);
    });
    const shopifyReturnGid = await shopify.requestReturn(order.id);
    const shopifyReturnId = shopifyReturnGid.split('/').pop() ?? '';
    const returnId = await waitForReturn(
      ol,
      jobs,
      connectionId,
      shopifyReturnId,
      'marketplace.returns.poll'
    );

    await shopify.approveReturn(shopifyReturnGid);
    await shopify.cancelReturn(shopifyReturnGid);
    expect(await shopify.returnStatus(shopifyReturnGid)).toBe('CANCELED');

    const cancelled = await ol.waitFor(`return ${returnId} read back as cancelled`, async () => {
      await jobs.trigger({ connectionId, jobType: 'marketplace.returns.statusSync' });
      const detail = await ol.get<ReturnDetail & { sourceCancelledAt: string | null }>(
        `/returns/${returnId}`
      );
      return detail.sourceCancelledAt !== null ? detail : undefined;
    });
    expect(cancelled.rawStatus).toBe('CANCELED');
    const inStage = await ol.get<ReturnListPage>(
      `/returns?stage=cancelled&sourceConnectionId=${connectionId}&limit=100`
    );
    expect(inStage.items.map((item) => item.id)).toContain(returnId);
    const worklist = await ol.get<ReturnListPage>(
      `/returns?segment=needs_receiving&sourceConnectionId=${connectionId}&limit=100`
    );
    expect(worklist.items.map((item) => item.id)).not.toContain(returnId);

    await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl`);
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'E1-cancelled',
      platform: 'shopify',
      status: 'ok',
      note: `Shopify return ${shopifyReturnId} cancelled at Shopify -> stage cancelled in OpenLinker, out of to-receive`,
      channelResponse: {
        shopifyStatus: 'CANCELED',
        sourceCancelledAt: cancelled.sourceCancelledAt,
      },
    });
  });

  test('E1-reason Allegro: a re-read keeps the buyer reason and comment apart', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('allegro');
    const list = await ol.get<ReturnListPage>(
      `/returns?sourceConnectionId=${connectionId}&limit=100`
    );
    const target = list.items.find((item) => item.externalReturnId !== null);
    test.skip(
      target === undefined,
      'no Allegro return on this stack yet (needs the buyer session)'
    );

    // Every Allegro return from the live run predates the reason columns, so a
    // per-return re-read is what fills them.
    await jobs.trigger({
      connectionId,
      jobType: 'marketplace.return.sync',
      payload: {
        schemaVersion: 1,
        externalReturnId: target!.externalReturnId,
        eventKey: `e2e-${Date.now()}`,
        occurredAt: new Date().toISOString(),
      },
    });
    const detail = await ol.waitFor(
      `Allegro return ${target!.externalReturnId} re-read`,
      async () => {
        const now = await ol.get<ReturnDetail>(`/returns/${target!.id}`);
        return now.lines.some((line) => line.sourceReasonCode !== null) ? now : undefined;
      }
    );
    expect(detail.rawStatus).not.toBe('');

    await page.goto(`${env.webUrl}/returns/${target!.id}?lang=pl`);
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'E1-reason',
      platform: 'allegro',
      status: 'ok',
      note: `Allegro return ${target!.externalReturnId}: reason code kept on the line, comment as the line note, status ${detail.rawStatus}`,
      channelResponse: { rawStatus: detail.rawStatus, lines: detail.lines },
    });
  });

  test('E1-ingest Erli: a return inside an Erli order is found by the order fetch', async ({
    page,
    env,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('erli', 'Demo-OL');
    const key = `erli:${ERLI_ORDER_WITH_RETURN}:0`;

    // The operator's "fetch this order now": one GET of the order, never the inbox poll.
    const fetched = await ol.post(`/connections/${connectionId}/source-orders/sync`, {
      reference: ERLI_ORDER_WITH_RETURN,
    });
    expect([202, 409], JSON.stringify(fetched.body)).toContain(fetched.status);
    const returnId = await ol.waitFor(`Erli return ${key} in OpenLinker`, async () => {
      const list = await ol.get<ReturnListPage>(
        `/returns?sourceConnectionId=${connectionId}&limit=100`
      );
      return list.items.find((item) => item.externalReturnId === key)?.id;
    });

    const detail = await ol.get<ReturnDetail>(`/returns/${returnId}`);
    expect(detail.internalOrderId).not.toBeNull();
    expect(detail.lines).toHaveLength(1);
    expect(detail.lines[0]).toMatchObject({ quantityAdvised: 1, sourceReasonCode: 'resign' });
    const raw = await psql(`select "rawPayload"::text from returns where id = '${returnId}'`);
    expect(raw).not.toContain('bankAccount');

    await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl`);
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'E1-ingest',
      platform: 'erli',
      status: 'ok',
      note: `Erli order ${ERLI_ORDER_WITH_RETURN}: returns[0] -> ${key}, reason resign, 1 unit; bank account not stored`,
      channelResponse: { externalReturnId: detail.externalReturnId, lines: detail.lines },
    });
  });

  test('E1-ingest PrestaShop: a merchandise return arrives with its line and follows its state', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    // In a full run the status re-read waits in the bulk lane behind other specs' jobs.
    test.setTimeout(600_000);
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('prestashop');
    const question = `RMA e2e ${Date.now()}: kubek pekniety`;

    const created = await psPhp(`
      $d = Db::getInstance()->getRow('SELECT o.id_order, o.id_customer, od.id_order_detail FROM '._DB_PREFIX_.'orders o JOIN '._DB_PREFIX_.'order_detail od USING(id_order) ORDER BY o.id_order DESC');
      Configuration::updateValue('PS_ORDER_RETURN', 1);
      $r = new OrderReturn(); $r->id_customer = (int)$d['id_customer']; $r->id_order = (int)$d['id_order'];
      $r->state = 1; $r->question = ${JSON.stringify(question)};
      $r->add(); $r->addReturnDetail([(int)$d['id_order_detail']], [1], [], []);
      echo json_encode(['id' => $r->id, 'order' => (int)$d['id_order']]);
    `);
    const { id: psReturnId, order: psOrderId } = JSON.parse(created) as {
      id: number;
      order: number;
    };

    const returnId = await waitForReturn(
      ol,
      jobs,
      connectionId,
      String(psReturnId),
      'marketplace.returns.poll',
      {
        schemaVersion: 1,
        cursorKey: 'prestashop.returns.cursor',
        limit: 50,
      }
    );
    const detail = await ol.get<ReturnDetail>(`/returns/${returnId}`);
    expect(detail.rawStatus).toBe('WAITING_FOR_CONFIRMATION');
    expect(detail.internalOrderId).not.toBeNull();
    expect(detail.lines[0]).toMatchObject({ quantityAdvised: 1, note: question });

    await psPhp(`$r = new OrderReturn(${psReturnId}); $r->state = 2; $r->update(); echo 'ok';`);
    await ol.waitFor(
      `PrestaShop return ${psReturnId} moves to WAITING_FOR_PACKAGE`,
      async () => {
        await jobs.trigger({
          connectionId,
          jobType: 'marketplace.returns.statusSync',
          payload: {
            schemaVersion: 1,
            limit: 50,
            cursorKey: 'prestashop.returns.scanOffset',
            lookbackDays: 90,
          },
        });
        const now = await ol.get<ReturnDetail>(`/returns/${returnId}`);
        return now.rawStatus === 'WAITING_FOR_PACKAGE' ? now : undefined;
      },
      480_000
    );
    const outbox = await psPhp(
      `echo (int) Db::getInstance()->getValue("SELECT COUNT(*) FROM "._DB_PREFIX_."openlinker_webhook_outbox WHERE object_type='return' AND external_id='${psReturnId}'");`
    );
    expect(Number(outbox)).toBeGreaterThanOrEqual(2);

    await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl`);
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'E1-ingest',
      platform: 'prestashop',
      status: 'ok',
      note:
        `PrestaShop return ${psReturnId} on order ${psOrderId}: line and buyer question read through module 1.12.0; ` +
        `state 1 -> 2 followed by the status re-read; ${outbox} return events in the module outbox`,
      channelResponse: { rawStatus: 'WAITING_FOR_PACKAGE', lines: detail.lines },
    });
  });
});

async function waitForReturn(
  ol: RmaOl,
  jobs: Jobs,
  connectionId: string,
  externalReturnId: string,
  jobType: string,
  payload?: unknown
): Promise<string> {
  const found = await ol.waitFor(`return ${externalReturnId} in OpenLinker`, async () => {
    await jobs.trigger({ connectionId, jobType, ...(payload === undefined ? {} : { payload }) });
    const list = await ol.get<ReturnListPage>(
      `/returns?sourceConnectionId=${connectionId}&limit=100`
    );
    const match = list.items.find((item) => item.externalReturnId === externalReturnId);
    return match !== undefined && match.internalOrderId !== null ? match : undefined;
  });
  return found.id;
}

async function findOrderByNumber(
  ol: RmaOl,
  connectionId: string,
  orderNumber: string
): Promise<{ internalOrderId: string } | undefined> {
  const page = await ol.get<{
    items: Array<{
      internalOrderId: string;
      orderSnapshot: { orderNumber?: string; externalOrderId?: string };
    }>;
  }>(
    `/orders?search=${encodeURIComponent(orderNumber)}&sourceConnectionId=${connectionId}&limit=20`
  );
  return page.items.find(
    (item) =>
      item.orderSnapshot.orderNumber === orderNumber ||
      item.orderSnapshot.externalOrderId === orderNumber
  );
}

/** Runs PHP inside the PrestaShop container with the shop's config loaded. */
async function psPhp(code: string): Promise<string> {
  const script =
    'define("_PS_ADMIN_DIR_", "/var/www/html/admin"); require "/var/www/html/config/config.inc.php"; ' +
    code;
  const { stdout } = await run('docker', [
    'exec',
    PS_CONTAINER,
    'php',
    '-d',
    'error_reporting=0',
    '-r',
    script,
  ]);
  return stdout.trim();
}

async function psql(sql: string): Promise<string> {
  const { stdout } = await run('docker', [
    'exec',
    PG_CONTAINER,
    'sh',
    '-c',
    `psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c ${JSON.stringify(sql)}`,
  ]);
  return stdout.trim();
}
