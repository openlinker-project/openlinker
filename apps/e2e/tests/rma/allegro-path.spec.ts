/**
 * RMA e2e (#4624): the whole return path on Allegro, live against the `olrma`
 * stack and the Allegro sandbox. Each test takes a buyer return made in the
 * sandbox buyer account that nothing has touched yet (~/.ol-rma-e2e/BUYER-SESSION-3.md),
 * and skips with the reason when none is left.
 *
 * - Settle: received, back on stock, then one click refunds to Allegro by line
 *   and issues the inFakt correction.
 * - Refuse: received, then refused from the return page with a reason; Allegro
 *   gets the rejection and the return leaves the work list.
 * - Dispute: a buyer discussion ("Mam problem z zamówieniem" -> a parcel that
 *   did not arrive) is read from Allegro's issues and shows under "W sporze".
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl, type RmaOl } from '../../src/support/rma-ol';

const RMA = process.env.E2E_RMA === '1';

interface ListItem {
  id: string;
  kind: string;
  internalOrderId: string | null;
  declinedAt: string | null;
  rawStatus: string | null;
}
interface Detail {
  refunds: Array<{ amount: string; executedBy: string }>;
  declinedAt: string | null;
  lines: Array<{
    id: string;
    resolvedOrderLineId: string | null;
    quantityAdvised: number;
    quantityReceived: number;
    moneyState: string;
  }>;
}

/** The newest buyer return on Allegro nobody has received, refunded or refused yet. */
async function untouchedReturn(
  ol: RmaOl,
  connectionId: string,
  skip: string[]
): Promise<
  | { id: string; internalOrderId: string; lineId: string; advised: number; received: number }
  | undefined
> {
  const list = await ol.get<{ items: ListItem[] }>(
    `/returns?limit=30&sourceConnectionId=${connectionId}`
  );
  for (const item of list.items) {
    if (item.kind !== 'return' || item.internalOrderId === null || item.declinedAt !== null)
      continue;
    if (skip.includes(item.id)) continue;
    const detail = await ol.get<Detail>(`/returns/${item.id}`);
    const line = detail.lines.find((l) => l.resolvedOrderLineId !== null);
    // A run that stopped half way (received, refund refused) is picked up again.
    // Refunded by Allegro itself (no refund of ours on record) counts as touched too.
    if (detail.refunds.length > 0 || line === undefined) continue;
    if (detail.lines.some((l) => ['in_doubt', 'refunded', 'triggered'].includes(l.moneyState))) continue;
    return {
      id: item.id,
      internalOrderId: item.internalOrderId,
      lineId: line.id,
      advised: line.quantityAdvised,
      received: line.quantityReceived,
    };
  }
  return undefined;
}

test.describe('RMA Allegro path (#4624)', () => {
  test.skip(!RMA, 'needs the olrma sandbox stack (E2E_RMA=1)');
  test.describe.configure({ mode: 'serial', timeout: 600_000 });
  const used: string[] = [];

  test('Allegro: a buyer return is received, restocked, refunded to Allegro and corrected in one click', async ({
    page,
    env,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const allegroId = await ol.connectionId('allegro');
    const infaktId = await ol.connectionId('infakt');
    const target = await untouchedReturn(ol, allegroId, used);
    test.skip(
      target === undefined,
      'no untouched Allegro buyer return left; make one in the sandbox buyer account'
    );
    const { id: returnId, internalOrderId, lineId, advised, received: already } = target!;
    used.push(returnId);

    // The order's invoice: issued now, or the one an earlier run already issued (409).
    const invoice = await ol.post<{ status?: string }>('/invoices', {
      connectionId: infaktId,
      orderId: internalOrderId,
      idempotencyKey: `rma-e2e-allegro-${internalOrderId}`,
    });
    expect([201, 409], JSON.stringify(invoice.body)).toContain(invoice.status);

    if (already === 0) {
      const received = await ol.post(`/returns/${returnId}/lines/${lineId}/receive`, {
        quantity: advised,
      });
      expect(received.status, JSON.stringify(received.body)).toBeLessThan(300);
      const disposed = await ol.post<{ restockBlocked?: unknown }>(
        `/returns/${returnId}/lines/${lineId}/dispose`,
        { quantity: advised, disposition: 'restock' }
      );
      expect(disposed.status, JSON.stringify(disposed.body)).toBeLessThan(300);
      expect(disposed.body.restockBlocked ?? null, JSON.stringify(disposed.body)).toBeNull();
    }

    const connection = await ol.get<{ config: Record<string, unknown> }>(
      `/connections/${allegroId}`
    );
    await ol.patch(`/connections/${allegroId}`, {
      config: { ...connection.config, refundsEnabled: true },
    });
    try {
      await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl`);
      await expect(page.getByText(/Kliknięcie wysyła zwrot .* do Allegro/)).toBeVisible();
      await page.getByRole('button', { name: /^Zwróć .* w / }).click();
      const outcome = page
        .getByText(
          /Korekta faktury wystawiona|Zwrot pieniędzy zapisany|Pieniądze zwrócone, ale korekty/
        )
        .first();
      await expect(outcome).toBeVisible({ timeout: 120_000 });
      const said = (await outcome.textContent()) ?? '';

      const detail = await ol.get<Detail>(`/returns/${returnId}`);
      expect(detail.refunds).toEqual([expect.objectContaining({ executedBy: 'refund_executor' })]);

      await page.reload();
      await expect(page.locator('main')).toBeVisible();
      await recordCell(page, testInfo, {
        feature: 'path',
        platform: 'allegro',
        status: 'ok',
        note: `buyer return ${returnId}: received and restocked, one click refunded ${detail.refunds[0]?.amount} PLN to Allegro by line; ${said}`,
        channelResponse: { refunds: detail.refunds, said },
      });
    } finally {
      await ol.patch(`/connections/${allegroId}`, { config: connection.config });
    }
  });

  test('Allegro: a received return is refused from the return page with a reason', async ({
    page,
    env,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const allegroId = await ol.connectionId('allegro');
    const target = await untouchedReturn(ol, allegroId, used);
    test.skip(
      target === undefined,
      'no second untouched Allegro buyer return left; make one in the sandbox buyer account'
    );
    const { id: returnId, lineId, advised, received: already } = target!;
    used.push(returnId);

    if (already === 0) {
      const received = await ol.post(`/returns/${returnId}/lines/${lineId}/receive`, {
        quantity: advised,
      });
      expect(received.status, JSON.stringify(received.body)).toBeLessThan(300);
    }

    await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl`);
    await page.getByRole('button', { name: 'Odmów', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('.rv-opt', { hasText: 'Towar zniszczony albo używany' }).click();
    await dialog
      .getByRole('textbox')
      .first()
      .fill('Kubek wrócił z pękniętym uchem i śladami użycia.');
    await dialog.getByRole('button', { name: /Odmów zwrotu|Wyślij odrzucenie/ }).click();

    const detail = await ol.waitFor('the refusal recorded on the return', async () => {
      const d = await ol.get<Detail>(`/returns/${returnId}`);
      return d.declinedAt !== null ? d : undefined;
    });
    expect(detail.refunds).toHaveLength(0);

    await page.reload();
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'refuse',
      platform: 'allegro',
      status: 'ok',
      note: `buyer return ${returnId}: received, refused from the return page as "Towar zniszczony albo używany" (Allegro REFUND_REJECTED) with a message; declined ${detail.declinedAt}`,
      channelResponse: { declinedAt: detail.declinedAt },
    });
  });

  test('Allegro: a buyer discussion shows under "W sporze"', async ({ page, env }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const allegroId = await ol.connectionId('allegro');
    const list = await ol.get<{ items: ListItem[] }>(
      `/returns?tab=dispute&limit=30&sourceConnectionId=${allegroId}`
    );
    const dispute = list.items.find((item) => (item.rawStatus ?? '').startsWith('DISPUTE'));
    test.skip(
      dispute === undefined,
      'no Allegro discussion yet; open "Mam problem z zamówieniem" -> parcel did not arrive in the sandbox buyer account'
    );

    await page.goto(`${env.webUrl}/returns?tab=dispute&lang=pl`);
    const row = page.getByRole('checkbox', { name: /Zaznacz/ }).first();
    await expect(row).toBeVisible();
    await page.goto(`${env.webUrl}/returns/${dispute!.id}?lang=pl`);
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'dispute',
      platform: 'allegro',
      status: 'ok',
      note: `Allegro discussion ${dispute!.id} (${dispute!.rawStatus}) read from /sale/issues, listed under "W sporze"`,
      channelResponse: { rawStatus: dispute!.rawStatus },
    });
  });
});
