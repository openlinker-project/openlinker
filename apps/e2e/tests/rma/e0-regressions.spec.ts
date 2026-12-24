/**
 * RMA E0 regressions (#4624): the eight bugs the live sandbox run of
 * 2026-12-21 found, each re-run on the platform it was found on.
 *
 * Mutating and live: it creates orders and returns on the Shopify dev store,
 * the local WooCommerce and the Shoper sandbox, and runs against the `olrma`
 * stack. Gated on `E2E_RMA=1`; every cell it proves is appended to the evidence
 * matrix (`local-e2e-runs/rma/matrix.jsonl`) with a screenshot.
 *
 * The Shopify cells need `SHOPIFY_STORE_DOMAIN`, `SHOPIFY_CLIENT_ID`,
 * `SHOPIFY_CLIENT_SECRET` and the dev-store fixtures `SHOPIFY_E2E_MUG_VARIANT_GID`,
 * `SHOPIFY_E2E_TSHIRT_M_VARIANT_GID`, `SHOPIFY_E2E_STOCKED_LOCATION_GID` and
 * `SHOPIFY_E2E_EMPTY_LOCATION_GID` (`apps/e2e/.env`); they skip without them.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import {
  ShopifyAdmin,
  shopifyAdminConfigFromEnv,
  shopifyFixturesFromEnv,
  type ShopifyFixtures,
} from '../../src/api/shopify-admin';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl, type ReturnListPage } from '../../src/support/rma-ol';
import { findOrderByNumber, shopifyReturnInOl } from '../../src/support/rma-shopify-flow';
import {
  correctionsOf,
  createShoperOrder,
  scrappedShoperReturn,
  toCorrectionLines,
  type CorrectionPreview,
} from '../../src/support/rma-shoper-flow';
import { wooOrderInOl, wp } from '../../src/support/rma-woo-flow';
import { createPsOrder, psOrderInOl } from '../../src/support/rma-ps-flow';

const RMA = process.env.E2E_RMA === '1';

interface ReturnDetail {
  id: string;
  internalOrderId: string | null;
  lines: Array<{
    id: string;
    sku: string | null;
    name: string | null;
    resolvedOrderLineId: string | null;
    quantityAdvised: number;
    quantityReceived: number;
    quantityRestocked: number;
  }>;
  restockTargets: Record<string, { status: string; sourceRestocksOnReturn: boolean }>;
  restockBlocks: Array<{ returnLineId: string; detail: string | null }>;
}

test.describe('RMA E0 regressions (#4624)', () => {
  test.skip(!RMA, 'needs the olrma sandbox stack (E2E_RMA=1)');
  test.describe.configure({ mode: 'serial', timeout: 900_000 });

  test('E0-1 Shopify: a declined return leaves the receiving worklist', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const { shopify, gids } = requireShopify();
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
      gids.mugVariant,
      '43.49'
    );
    const declined = await ol.post<{ declinedAt?: string | null }>(`/returns/${returnId}/decline`, {
      reasonCode: 'FINAL_SALE',
      comment: 'RMA e2e #4624',
    });
    expect(declined.status, JSON.stringify(declined.body)).toBeLessThan(300);

    const worklist = await ol.get<ReturnListPage>(
      `/returns?segment=needs_receiving&sourceConnectionId=${connectionId}&limit=100`
    );
    expect(worklist.items.map((item) => item.id)).not.toContain(returnId);

    await page.goto(`${env.webUrl}/returns?segment=needs_receiving&lang=pl`);
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'E0-1',
      platform: 'shopify',
      status: 'ok',
      note: `return ${returnId} declined in Shopify through OpenLinker; absent from needs_receiving`,
      channelResponse: declined.body,
    });
  });

  test('E0-2 inFakt: a return correction is never issued twice, and the next one builds on it', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const shoperId = await ol.connectionId('shoper');
    const infaktId = await ol.connectionId('infakt');

    const shoperOrder = await createShoperOrder(2);
    const order = await ol.waitFor(`Shoper order ${shoperOrder} in OpenLinker`, async () => {
      await jobs.trigger({ connectionId: shoperId, jobType: 'marketplace.orders.poll' });
      return findOrderByNumber(ol, shoperId, shoperOrder);
    });
    const invoice = await ol.post<{ id: string; status: string }>('/invoices', {
      connectionId: infaktId,
      orderId: order.internalOrderId,
      idempotencyKey: `rma-e2e-e0-2-${shoperOrder}`,
    });
    expect(invoice.body.status, JSON.stringify(invoice.body)).toBe('issued');

    const firstReturn = await scrappedShoperReturn(ol, order.internalOrderId, shoperId);
    const firstProposal = await ol.get<CorrectionPreview>(
      `/returns/${firstReturn}/correction-proposal`
    );
    expect(firstProposal.proposal.invoiceRecordId).toBe(invoice.body.id);
    const correctionKey = `rma-e2e-e0-2-corr-${shoperOrder}`;
    const corrected = await ol.post<{ id?: string; status?: string; code?: string }>(
      `/invoices/${invoice.body.id}/correct`,
      {
        lines: toCorrectionLines(firstProposal),
        reason: 'Zwrot towaru',
        idempotencyKey: correctionKey,
      }
    );
    // A slow inFakt answers 504 in-doubt; the recovery sweep then reads the task instead of re-sending.
    if (corrected.status === 504) {
      expect(corrected.body.code).toBe('INVOICE_ISSUE_IN_DOUBT');
      await ol.waitFor('the in-doubt correction resolved from the inFakt task', async () => {
        await jobs.trigger({ connectionId: infaktId, jobType: 'invoicing.pendingRecovery.sweep' });
        const list = await correctionsOf(ol, order.internalOrderId);
        return list.some((record) => record.status === 'issued') ? list : undefined;
      });
    } else {
      expect(corrected.status, JSON.stringify(corrected.body)).toBeLessThan(300);
    }
    // Asking again with the same key never creates a second correction.
    const again = await ol.post(`/invoices/${invoice.body.id}/correct`, {
      lines: toCorrectionLines(firstProposal),
      reason: 'Zwrot towaru',
      idempotencyKey: correctionKey,
    });
    expect(again.status).toBeLessThan(300);
    const corrections = await correctionsOf(ol, order.internalOrderId);
    expect(corrections.filter((record) => record.status === 'issued')).toHaveLength(1);
    const correction = corrections.find((record) => record.status === 'issued');

    const secondReturn = await scrappedShoperReturn(ol, order.internalOrderId, shoperId);
    const secondProposal = await ol.get<CorrectionPreview>(
      `/returns/${secondReturn}/correction-proposal`
    );
    expect(secondProposal.proposal.invoiceRecordId).toBe(correction?.id);
    expect(secondProposal.proposal.lines[0]?.newQuantity).toBe(0);

    await page.goto(`${env.webUrl}/returns/${secondReturn}?lang=pl`);
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'E0-2',
      platform: 'shoper',
      status: 'ok',
      note:
        `Shoper order ${shoperOrder} x2, inFakt invoice ${invoice.body.id}; return 1 -> one correction ` +
        `(${corrected.status === 504 ? 'in doubt, resolved from the task' : 'issued at once'}), ` +
        'the same key again creates none; return 2 proposes 1 -> 0 against the correction',
      channelResponse: {
        correction: correction?.id,
        secondProposal: secondProposal.proposal.lines[0],
      },
    });
  });

  test('E0-3 WooCommerce: a refund after completion is not a cancellation', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('woocommerce');

    const orderId = (
      await wp(
        "$p=wc_get_product_id_by_sku('WC-JEANS-S');$o=wc_create_order();$o->add_product(wc_get_product($p),1);" +
          "$o->set_billing_email('rma-e2e@example.com');$o->set_billing_first_name('Anna');$o->set_billing_last_name('Testowa');" +
          "$o->calculate_totals();$o->update_status('completed');echo $o->get_id();"
      )
    ).trim();
    const internalOrderId = await wooOrderInOl(ol, jobs, connectionId, orderId);

    const refund = await wp(
      `$o=wc_get_order(${orderId});$items=[];foreach($o->get_items() as $id=>$it){$items[$id]=['qty'=>$it->get_quantity(),'refund_total'=>$it->get_total()];}` +
        `$r=wc_create_refund(['order_id'=>${orderId},'amount'=>$o->get_total(),'reason'=>'rma-e2e','line_items'=>$items,'refund_payment'=>false,'restock_items'=>true]);` +
        `echo is_wp_error($r)?'ERR '.$r->get_error_message():'refund='.$r->get_id().' status='.wc_get_order(${orderId})->get_status();`
    );
    expect(refund).toContain('status=refunded');

    const after = await ol.waitFor('OpenLinker re-read the refunded order', async () => {
      await jobs.trigger({ connectionId, jobType: 'marketplace.orders.poll' });
      const order = await ol.get<{ orderSnapshot: { status: string }; cancelledAt: string | null }>(
        `/orders/${internalOrderId}`
      );
      return order.orderSnapshot.status === 'refunded' || order.cancelledAt !== null
        ? order
        : undefined;
    });
    expect(after.cancelledAt).toBeNull();
    expect(after.orderSnapshot.status).toBe('refunded');

    await page.goto(`${env.webUrl}/orders/${internalOrderId}?lang=pl`);
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'E0-3',
      platform: 'woocommerce',
      status: 'ok',
      note: `WC order ${orderId} completed then fully refunded with restock; OpenLinker cancelledAt stays null`,
      channelResponse: refund.trim(),
    });
  });

  test('E0-4/5 Shoper: a recorded return is matched to its order line and capped at the units sold', async ({
    page,
    env,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('shoper');
    const internalOrderId =
      process.env.E2E_RMA_SHOPER_ORDER ?? 'ol_order_bb21981575e24c9c9812fb2c91362c72';
    const sku = process.env.E2E_RMA_SHOPER_SKU ?? 'SHO-SYLVECO';
    const record = (
      acknowledgeOverReturn?: boolean
    ): Promise<{ status: number; body: { returnId?: string; reason?: string } }> =>
      ol.post<{ returnId?: string; reason?: string }>('/returns/record', {
        internalOrderId,
        sourceConnectionId: connectionId,
        lines: [{ sku, reason: 'other', quantityAdvised: 1 }],
        ...(acknowledgeOverReturn === undefined ? {} : { acknowledgeOverReturn }),
      });

    // The order sold one unit; earlier runs may already hold a resolved return of it.
    let first = await record();
    if (first.status === 409) {
      expect(first.body.reason).toBe('over-returned');
      first = await record(true);
    }
    expect(first.status, JSON.stringify(first.body)).toBeLessThan(300);
    const created = await ol.get<ReturnDetail>(`/returns/${first.body.returnId}`);
    expect(created.lines[0]?.resolvedOrderLineId).not.toBeNull();
    expect(created.lines[0]?.name).not.toBeNull();

    const second = await record();
    expect(second.status).toBe(409);
    expect(second.body.reason).toBe('over-returned');

    await page.goto(`${env.webUrl}/returns/${created.id}?lang=pl`);
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'E0-4-5',
      platform: 'shoper',
      status: 'ok',
      note: `recorded line resolved to order line ${created.lines[0]?.resolvedOrderLineId} with name "${created.lines[0]?.name}"; a further unit refused 409 over-returned`,
      channelResponse: second.body,
    });
  });

  test('E0-7 inFakt: a 4xx names the fields inFakt refused', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('infakt');
    // A fresh PrestaShop order for a product with no tax rule (PrestaShop "No tax"):
    // its 0% rate is what inFakt refuses without an exemption reason.
    const psId = await ol.connectionId('prestashop');
    const fresh = await createPsOrder(7, { productId: 20, attributeId: 0 });
    const orderId = await psOrderInOl(ol, jobs, psId, fresh.reference);

    const issued = await ol.post<{ message?: string; failureCode?: string }>('/invoices', {
      connectionId,
      orderId,
      idempotencyKey: `rma-e2e-e0-7-${Date.now()}`,
    });
    expect(issued.status).toBe(422);
    expect(issued.body.message).toMatch(/^inFakt refused these fields: /);

    await page.goto(`${env.webUrl}/orders/${orderId}?lang=pl`);
    await page.getByRole('tab', { name: 'Wysyłka i dokumenty' }).click();
    await expect(page.getByText(/inFakt refused these fields/).first()).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'E0-7',
      platform: 'prestashop',
      status: 'ok',
      note: 'inFakt 422 on a PrestaShop order: OpenLinker stores and shows the refused field names',
      channelResponse: issued.body,
    });
  });

  test('E0-6/8 Shopify: double-stock warning, a blocked restock names its cause and can be retried', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const { shopify, gids } = requireShopify();
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('shopify');
    const connection = await ol.get<{ config: Record<string, unknown> }>(
      `/connections/${connectionId}`
    );

    const { returnId } = await shopifyReturnInOl(
      ol,
      shopify,
      jobs,
      connectionId,
      gids.tshirtMVariant,
      '82.99'
    );
    let detail = await ol.get<ReturnDetail>(`/returns/${returnId}`);
    const line = detail.lines[0];
    expect(line).toBeDefined();
    const received = await ol.post(`/returns/${returnId}/lines/${line.id}/receive`, {
      quantity: 1,
    });
    expect(received.status, JSON.stringify(received.body)).toBeLessThan(300);

    detail = await ol.get<ReturnDetail>(`/returns/${returnId}`);
    expect(detail.restockTargets[line.id]?.sourceRestocksOnReturn).toBe(true);
    // The line table sits in the "Szczegóły i historia" panel on the rebuilt page.
    await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl&details=1`);
    await page
      .locator('.side-panel')
      .getByRole('button', { name: /^Zapisz, co się stało z / })
      .first()
      .click();
    await expect(page.getByText('Sprawdź stan przed przyjęciem')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'E0-6',
      platform: 'shopify',
      status: 'ok',
      note: 'restock of a Shopify return into Shopify asks to confirm the units are not on stock yet',
    });

    // Point the connection at a location without the variant, so Shopify refuses.
    await ol.patch(`/connections/${connectionId}`, {
      config: { ...connection.config, locationId: gids.emptyLocation },
    });
    try {
      const blocked = await ol.post<{ restockBlocked: { detail: string | null } | null }>(
        `/returns/${returnId}/lines/${line.id}/dispose`,
        { quantity: 1, disposition: 'restock' }
      );
      expect(blocked.body.restockBlocked).not.toBeNull();

      await page.reload();
      await expect(page.locator('.returns-restock-blocked__cause')).toBeVisible();
      await recordCell(page, testInfo, {
        feature: 'E0-8a',
        platform: 'shopify',
        status: 'ok',
        note: 'blocked restock shows the master refusal as the cause and offers "Spróbuj ponownie"',
        channelResponse: blocked.body.restockBlocked,
      });
    } finally {
      await ol.patch(`/connections/${connectionId}`, {
        config: { ...connection.config, locationId: gids.stockedLocation },
      });
    }

    const before = await shopify.available(gids.tshirtMVariant, gids.stockedLocation);
    await page.reload();
    await page.getByRole('button', { name: 'Spróbuj ponownie' }).click();
    await expect(page.locator('.returns-restock-blocked__cause')).toHaveCount(0, {
      timeout: 30_000,
    });
    const after = await shopify.available(gids.tshirtMVariant, gids.stockedLocation);
    expect(after).toBe((before ?? 0) + 1);
    await recordCell(page, testInfo, {
      feature: 'E0-8b',
      platform: 'shopify',
      status: 'ok',
      note: `after fixing the location, "Spróbuj ponownie" restocked: Shopify available ${before} -> ${after}`,
    });
  });
});

/** The dev store and its fixture gids, or a skip naming what is missing. */
function requireShopify(): { shopify: ShopifyAdmin; gids: ShopifyFixtures } {
  const config = shopifyAdminConfigFromEnv();
  const gids = shopifyFixturesFromEnv();
  test.skip(
    config === null,
    'SHOPIFY_STORE_DOMAIN / SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET not set'
  );
  test.skip(gids === null, 'SHOPIFY_E2E_*_GID fixtures not set (see shopifyFixturesFromEnv)');
  return { shopify: new ShopifyAdmin(config!), gids: gids! };
}

/** A fresh paid order and a buyer return request on Shopify, both ingested by OpenLinker. */
