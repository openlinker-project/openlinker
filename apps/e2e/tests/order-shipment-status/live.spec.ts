/**
 * One real order, one real sandbox label (#4661)
 *
 * LIVE: `E2E_OSS_LIVE_ORDER_ID` is an order that came from a sales channel the
 * stack can reach and is routed to a carrier account; the label is bought in the
 * carrier's sandbox.
 * Its earlier labels are forgotten first, so use a stack you own.
 * `E2E_OSS_REFUSED_ORDER_ID` is a second one, sent to a locker the sandbox does
 * not know; `E2E_OSS_GOOD_POINT` is a locker it knows.
 *
 * What a sandbox cannot do is written to the database and says so in the step
 * name: "(inserted)".
 *
 * @module tests/order-shipment-status
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import { OrderStatusPage, WORD } from '../../src/pages/order-status.page';
import { changeOrder, forgetLabels, putBackOnDesk, type StatusKind } from '../../src/support/order-shipment-status-seed';
import { orderStatusApi } from '../../src/support/order-status-api';
import { shot } from '../../src/support/shot';

const ORDER = process.env.E2E_OSS_LIVE_ORDER_ID ?? '';
const REFUSED = process.env.E2E_OSS_REFUSED_ORDER_ID ?? '';
/** A parcel locker the carrier's sandbox does know. */
const POINT = process.env.E2E_OSS_GOOD_POINT ?? '';
const DAY = 86_400_000;

async function fillLabelForm(page: Page): Promise<Locator> {
  await page.locator('main').getByRole('button', { name: 'Wygeneruj etykietę' }).last().click();
  return fillParcel(page);
}

async function fillParcel(page: Page): Promise<Locator> {
  const form = page.getByRole('dialog', { name: 'Wygeneruj etykietę' });
  await form.getByPlaceholder('D', { exact: true }).fill('200');
  await form.getByPlaceholder('S', { exact: true }).fill('150');
  await form.getByPlaceholder('W', { exact: true }).fill('100');
  await form.getByLabel('Waga (g)').fill('800');
  return form;
}

/** The button on the label card asks once more before it acts. */
async function markOnCard(page: Page): Promise<void> {
  await page.locator('main').getByRole('button', { name: 'Oznacz jako nadaną' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Oznacz jako nadaną' }).click();
}

test.describe('order and shipment status: live', () => {
  test.describe.configure({ timeout: 240_000 });

  test('label, hold and refusal, handed over, past the promised date', async ({ page, request, env }, info) => {
    test.skip(!ORDER, 'E2E_OSS_LIVE_ORDER_ID is not set');
    const api = await orderStatusApi(request, env);
    const list = new OrderStatusPage(page);
    const { orderSnapshot } = (await (await api.get(`/orders/${ORDER}`)).json()) as { orderSnapshot: { orderNumber: string } };
    const lists = [
      ['orders', `/orders?search=${encodeURIComponent(orderSnapshot.orderNumber)}`],
      ['shipments', `/shipments?createdFrom=${new Date(Date.now() - 60_000).toISOString()}`],
    ] as const;
    let step = 0;
    /** Orders list, shipments list and label card agree. */
    const everywhere = async (name: string, kind: StatusKind): Promise<void> => {
      step += 1;
      for (const [place, path] of lists) {
        await list.open(path);
        await expect(list.badge(list.rowOf(ORDER)), `${name}: ${place}`).toHaveText(WORD[kind]);
        await list.rowOf(ORDER).scrollIntoViewIfNeeded();
        await shot(page, info, `live-${step}-${name}-${place}`, 'order-shipment-status');
      }
      await list.openLabelCard(ORDER);
      const badges = page.locator('main .word-badge');
      await expect(badges.first()).toHaveText(WORD[kind]);
      await expect(badges.nth(1)).toHaveText(WORD[kind]);
      await shot(page, info, `live-${step}-${name}-card`, 'order-shipment-status');
    };

    await forgetLabels(ORDER);
    await changeOrder(ORDER, { deliverBy: null });
    await list.openLabelCard(ORDER);
    const form = await fillLabelForm(page);
    await form.getByRole('button', { name: 'Wygeneruj etykietę' }).click();
    await expect(form).toBeHidden({ timeout: 25_000 });
    const { items } = (await (await api.get(`/shipments?orderId=${ORDER}`)).json()) as {
      items: { id: string; status: string; providerShipmentId: string | null }[];
    };
    expect(items[0]).toMatchObject({ status: 'generated' });
    expect(items[0].providerShipmentId, 'the carrier made it').toBeTruthy();
    info.annotations.push({ type: 'carrier shipment', description: String(items[0].providerShipmentId) });
    await everywhere('label', 'todo');

    const hold = await api.post(`/orders/${ORDER}/holds`, { reason: 'fraud-review', note: 'e2e' });
    expect(hold.status()).toBe(201);
    await everywhere('held', 'hold');
    const refused = await api.post(`/shipments/${items[0].id}/notify-dispatched`);
    expect(refused.status()).toBe(409);
    await markOnCard(page);
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Nie nadawaj tej paczki.');
    await shot(page, info, 'live-2-held-refused', 'order-shipment-status');
    const { id } = ((await hold.json()) as { hold: { id: string } }).hold;
    expect((await api.post(`/orders/${ORDER}/holds/${id}/release`, { note: 'e2e' })).ok()).toBe(true);

    await list.openLabelCard(ORDER);
    const answer = page.waitForResponse(/notify-dispatched/);
    await markOnCard(page);
    // `failed` would keep the parcel waiting. A shop that takes no dispatch notice answers `absent`.
    const { source } = (await (await answer).json()) as { source: string };
    info.annotations.push({ type: 'channel answer', description: source });
    expect(source).not.toBe('failed');
    await everywhere('handed-over', 'sent');

    await test.step('the promised date passes (inserted)', async () => {
      await changeOrder(ORDER, { deliverBy: new Date(Date.now() - 2 * DAY) });
      await everywhere('past-date', 'bad');
      await changeOrder(ORDER, { deliverBy: null });
    });
  });

  test('a label the carrier refuses is a problem with its words, and the corrected one works', async ({ page, request, env }, info) => {
    test.skip(!REFUSED || !POINT, 'E2E_OSS_REFUSED_ORDER_ID or E2E_OSS_GOOD_POINT is not set');
    const api = await orderStatusApi(request, env);
    const { orderSnapshot } = (await (await api.get(`/orders/${REFUSED}`)).json()) as { orderSnapshot: { orderNumber: string } };
    const orders = `/orders?search=${encodeURIComponent(orderSnapshot.orderNumber)}`;
    const list = new OrderStatusPage(page);
    await forgetLabels(REFUSED);
    await list.openLabelCard(REFUSED);
    const form = await fillLabelForm(page);
    await form.getByRole('button', { name: 'Wygeneruj etykietę' }).click();
    await expect(form.getByText('does_not_exist')).toBeVisible({ timeout: 25_000 });
    await shot(page, info, 'live-5-refused-form', 'order-shipment-status');
    await list.open(orders);
    await expect(list.badge(list.rowOf(REFUSED))).toHaveText(WORD.bad);
    await list.explain(list.rowOf(REFUSED));
    await expect(list.panel).toContainText('Przewoźnik odrzucił etykietę');
    await shot(page, info, 'live-5-refused-orders', 'order-shipment-status');

    await list.openLabelCard(REFUSED);
    await page.getByRole('button', { name: 'Wygeneruj ponownie' }).click();
    const again = await fillParcel(page);
    await again.getByLabel('Paczkomat', { exact: true }).fill(POINT);
    await again.getByRole('button', { name: /^Wygeneruj/ }).click();
    await expect(again).toBeHidden({ timeout: 25_000 });
    await list.open(orders);
    await expect(list.badge(list.rowOf(REFUSED))).toHaveText(WORD.todo);
    await shot(page, info, 'live-6-corrected-orders', 'order-shipment-status');

    // This order's channel is switched off on the stack, so nobody can be told. The parcel still left.
    const parcels = async (): Promise<{ id: string; connectionId: string; status: string }[]> =>
      ((await (await api.get(`/shipments?orderId=${REFUSED}`)).json()) as { items: { id: string; connectionId: string; status: string }[] }).items;
    const label = (await parcels()).find((s) => s.status === 'generated')!;
    await list.openLabelCard(REFUSED);
    await markOnCard(page);
    await expect(page.locator('.toast__description', { hasText: 'Kanał sprzedaży nie przyjął jeszcze informacji o wysyłce.' })).toBeVisible();
    await expect(list.badge(page)).toHaveText(WORD.sent);
    await shot(page, info, 'live-7-channel-unreachable', 'order-shipment-status');

    await test.step('the courier takes it (the label is put back on the desk by hand)', async () => {
      await putBackOnDesk(label.id);
      const handover = await api.post('/courier-handovers', { connectionId: label.connectionId, shipmentIds: [label.id] });
      expect(handover.status()).toBe(200);
      await expect
        .poll(async () => (await parcels()).find((s) => s.id === label.id)?.status, { timeout: 30_000 })
        .toBe('dispatched');
      await list.open(orders);
      await expect(list.badge(list.rowOf(REFUSED))).toHaveText(WORD.sent);
      await shot(page, info, 'live-8-courier-took-it', 'order-shipment-status');
    });
  });
});
