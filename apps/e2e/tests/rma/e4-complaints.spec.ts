/**
 * RMA E4 - complaints (#4624)
 *
 * An Allegro claim arrives in OpenLinker as a complaint with the channel's
 * deadline and the buyer's ask; the operator answers whether the item must
 * come back and decides it from the complaint page, and Allegro's own status
 * read back afterwards proves the decision reached it. Runs against the
 * `olrma` stack with `E2E_RMA=1`; needs an open claim on the sandbox.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';
import { createShoperOrder } from '../../src/support/rma-shoper-flow';
import { findOrderByNumber } from '../../src/support/rma-shopify-flow';

interface ComplaintDetail {
  id: string;
  kind: string;
  rawStatus: string | null;
  internalOrderId: string | null;
  complaint: {
    deadlineAt: string | null;
    customerWants: string | null;
    itemReturn: string | null;
    decision: string | null;
  } | null;
}

test.describe('RMA E4 complaints', () => {
  test.skip(process.env.E2E_RMA !== '1', 'RMA e2e runs only against the olrma stack');

  test('E4 Allegro: a claim is answered and decided from OpenLinker', async ({
    page,
    env,
  }, testInfo) => {
    test.setTimeout(420_000);
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('allegro');
    const list = await ol.get<{
      items: Array<{ id: string; kind?: string; rawStatus: string | null }>;
    }>(`/returns?limit=100&sourceConnectionId=${connectionId}`);
    const complaints: ComplaintDetail[] = [];
    for (const item of list.items.filter((i) => i.kind === 'complaint')) {
      const detail = await ol.get<ComplaintDetail>(`/returns/${item.id}`);
      if (detail.complaint !== null && detail.internalOrderId !== null) complaints.push(detail);
    }
    test.skip(complaints.length === 0, 'no Allegro claim on this stack');
    // An open claim is decided now; once every claim is decided, the run reads
    // the last decision back (OpenLinker's card and Allegro's own status).
    const claim = complaints.find((c) => c.complaint?.decision === null) ?? complaints[0];
    const decideNow = claim.complaint?.decision === null;
    expect(claim.complaint?.deadlineAt, 'the deadline comes from Allegro').not.toBeNull();

    await page.goto(`${env.webUrl}/returns/${claim.id}?lang=pl`);
    if (decideNow && claim.complaint?.itemReturn === null) {
      await expect(page.getByRole('heading', { name: 'Czy towar ma wrócić?' })).toBeVisible();
      await page.getByRole('radio', { name: /Nie musi wracać/ }).check({ force: true });
      await page.getByRole('button', { name: 'Wyślij do kupującego' }).click();
      await expect(page.getByText('Odpowiedź wysłana do kupującego.').first()).toBeVisible({
        timeout: 60_000,
      });
    }
    let said = 'decided earlier in this run';
    if (decideNow) {
      await expect(page.getByRole('heading', { name: 'Podejmij decyzję' })).toBeVisible({
        timeout: 30_000,
      });
      await page.getByRole('radio', { name: 'Obniżenie ceny' }).check({ force: true });
      await page.getByRole('textbox', { name: /Kwota zwrotu/ }).fill('20,00');
      await page
        .getByRole('textbox', { name: /Wiadomość do klienta/ })
        .fill('Uznajemy reklamację. Zwracamy 20,00 zł, klawiatura zostaje u Pana.');
      await page.getByRole('button', { name: 'Wyślij decyzję' }).click();
      // The item-return answer's toast can still be on screen; read the decision's own.
      const toast = page
        .getByRole('status')
        .filter({ hasText: /\S/ })
        .filter({ hasNotText: 'Odpowiedź wysłana do kupującego.' })
        .first();
      await expect(toast).toBeVisible({ timeout: 60_000 });
      said = (await toast.textContent()) ?? '';
      expect(said, `Allegro refused the decision: ${said}`).toContain('Decyzja wysłana.');
    }
    await expect(
      page.getByRole('heading', { name: /Reklamacja rozpatrzona: Obniżenie ceny/ })
    ).toBeVisible();

    // The returns poll re-reads the claim once its status moves; Allegro's own
    // status is the proof the decision reached it.
    let status = claim.rawStatus;
    await expect
      .poll(
        async () => {
          status = (await ol.get<ComplaintDetail>(`/returns/${claim.id}`)).rawStatus;
          return status;
        },
        { message: 'Allegro reports the claim decided', timeout: 240_000, intervals: [10_000] }
      )
      .not.toBe('CLAIM_SUBMITTED');
    await page.reload();
    await recordCell(page, testInfo, {
      feature: 'E4-complaint',
      platform: 'allegro',
      status: 'ok',
      note: decideNow
        ? `complaint ${claim.id}: item return answered, partial refund 20,00 zł decided from OpenLinker; Allegro status ${claim.rawStatus} -> ${status}`
        : `complaint ${claim.id}: decided from OpenLinker (item return not required, partial refund 20,00 zł); Allegro reports ${status}`,
      channelResponse: { said, status },
    });
  });

  test('E4 Shoper: an operator complaint is recorded and decided in OpenLinker', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    test.setTimeout(300_000);
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const shoperId = await ol.connectionId('shoper');
    const shoperOrder = await createShoperOrder(1);
    const order = await ol.waitFor(`Shoper order ${shoperOrder} in OpenLinker`, async () => {
      await jobs.trigger({ connectionId: shoperId, jobType: 'marketplace.orders.poll' });
      return findOrderByNumber(ol, shoperId, shoperOrder);
    });
    const recorded = await ol.post<{ returnId: string }>('/returns/record', {
      internalOrderId: order.internalOrderId,
      sourceConnectionId: shoperId,
      kind: 'complaint',
      customerWants: 'exchange',
      lines: [
        {
          sku: process.env.E2E_RMA_SHOPER_SKU ?? 'SHO-SYLVECO',
          reason: 'defective',
          quantityAdvised: 1,
          note: 'Pompka nie działa od pierwszego dnia.',
        },
      ],
    });
    expect(recorded.status, JSON.stringify(recorded.body)).toBeLessThan(300);
    const returnId = recorded.body.returnId;
    const before = await ol.get<ComplaintDetail>(`/returns/${returnId}`);
    expect(before.kind).toBe('complaint');
    const days = (new Date(before.complaint?.deadlineAt ?? 0).getTime() - Date.now()) / 86_400_000;
    expect(days, 'operator complaint: 14 days to answer').toBeGreaterThan(13.9);

    await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl`);
    await expect(page.getByRole('heading', { name: 'Podejmij decyzję' })).toBeVisible();
    await expect(
      page.getByText(/Brak odpowiedzi do .* oznacza uznanie reklamacji\./)
    ).toBeVisible();
    await page.getByRole('radio', { name: 'Wymiana' }).check({ force: true });
    await page
      .getByRole('textbox', { name: /Wiadomość do klienta/ })
      .fill('Uznajemy reklamację. Wysyłamy nowy krem jutro.');
    await page.getByRole('button', { name: 'Wyślij decyzję' }).click();
    await expect(
      page.getByRole('heading', { name: /Reklamacja rozpatrzona: Wymiana/ })
    ).toBeVisible({ timeout: 30_000 });
    const after = await ol.get<ComplaintDetail>(`/returns/${returnId}`);
    expect(after.complaint?.decision).toBe('exchange');
    const again = await ol.post(`/returns/${returnId}/complaint/decision`, {
      decision: 'reject',
      message: 'x',
    });
    expect(again.status, 'a complaint is decided once').toBe(409);
    await recordCell(page, testInfo, {
      feature: 'E4-complaint',
      platform: 'shoper',
      status: 'ok',
      note: `operator complaint ${returnId} on Shoper order ${shoperOrder}: deadline 14 days, decided "exchange" once, second decision 409`,
      channelResponse: { decision: after.complaint },
    });
  });
});
