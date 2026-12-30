/**
 * A stopped order's parcel must not leave (#4664)
 *
 * The hold goes on and off through the real API. A cancelled and a refunded
 * order come from the channel, so those two are written to the database.
 *
 * @module tests/order-shipment-status
 */
import { test, expect } from '../../src/fixtures/test';
import { OrderStatusPage } from '../../src/pages/order-status.page';
import {
  OSS_CONNECTIONS, changeOrder, clearOrderShipmentStatus, orderIdOf, seedOrderShipmentStatus, shipmentIdOf, type StatusKind,
} from '../../src/support/order-shipment-status-seed';
import { orderStatusApi, type OrderStatusApi } from '../../src/support/order-status-api';

const N = 1055;
const ITEM = 'Notes A5 w kropki';

/** Both ways out of the building refuse, and say why. */
async function expectRefused(api: OrderStatusApi, reason: string): Promise<void> {
  const mark = await api.post(`/shipments/${shipmentIdOf(N)}/notify-dispatched`);
  expect(mark.status()).toBe(409);
  expect(await mark.json()).toMatchObject({ code: 'SHIPMENT_DO_NOT_SEND', params: { reason } });
  const courier = await api.post('/courier-handovers', { connectionId: OSS_CONNECTIONS.dpd, shipmentIds: [shipmentIdOf(N)] });
  expect(await courier.json()).toMatchObject({ handover: null, shipments: [{ outcome: 'do-not-send', doNotSend: reason }] });
}

test.describe('order and shipment status: stops', () => {
  test.beforeEach(() => seedOrderShipmentStatus());
  test.afterAll(clearOrderShipmentStatus);

  async function expectStopped(list: OrderStatusPage, kind: StatusKind, orderKind = kind): Promise<void> {
    await list.open('/shipments');
    const row = list.rows.filter({ hasText: `#${N}` });
    await expect(list.badge(row)).toHaveClass(new RegExp(`word-badge--${kind}\\b`));
    await expect(row).toContainText('Nie nadawaj');
    await list.open('/orders');
    await list.expectWord(ITEM, orderKind);
  }

  test('hold: refused on both paths, no button in the side panel; released: it can be sent', async ({ page, request, env }) => {
    const api = await orderStatusApi(request, env);
    const list = new OrderStatusPage(page);
    await list.open('/shipments');
    await list.rows.filter({ hasText: `#${N}` }).locator('td').last().click();
    await expect(page.getByRole('button', { name: /^Oznacz jako nadan/ })).toBeVisible();

    const hold = await api.post(`/orders/${orderIdOf(N)}/holds`, { reason: 'fraud-review', note: 'e2e' });
    expect(hold.status()).toBe(201);
    await expectStopped(list, 'hold');
    await expectRefused(api, 'held');
    await list.open('/shipments');
    await list.rows.filter({ hasText: `#${N}` }).locator('td').last().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Oznacz jako nadan/ })).toHaveCount(0);

    const { id } = ((await hold.json()) as { hold: { id: string } }).hold;
    expect((await api.post(`/orders/${orderIdOf(N)}/holds/${id}/release`, { note: 'e2e' })).ok()).toBe(true);
    await list.open('/orders');
    await list.expectWord(ITEM, 'todo');
    expect((await api.post(`/shipments/${shipmentIdOf(N)}/notify-dispatched`)).ok()).toBe(true);
  });

  test('cancelled: refused on both paths', async ({ page, request, env }) => {
    await changeOrder(orderIdOf(N), { cancelled: true });
    await expectStopped(new OrderStatusPage(page), 'off');
    await expectRefused(await orderStatusApi(request, env), 'cancelled');
  });

  test('refunded: refused on both paths', async ({ page, request, env }) => {
    await changeOrder(orderIdOf(N), { paymentStatus: 'refunded' });
    await expectStopped(new OrderStatusPage(page), 'hold');
    await expectRefused(await orderStatusApi(request, env), 'refunded');
  });
});
