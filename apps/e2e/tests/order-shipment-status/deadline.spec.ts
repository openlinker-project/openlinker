/**
 * The promised delivery date decides "Wysłane" or "Problem" (#4663)
 *
 * SEEDED data: no sandbox lets a delivery date pass.
 *
 * @module tests/order-shipment-status
 */
import { test, expect } from '../../src/fixtures/test';
import { OrderStatusPage } from '../../src/pages/order-status.page';
import { changeOrder, clearOrderShipmentStatus, orderIdOf, seedOrderShipmentStatus } from '../../src/support/order-shipment-status-seed';

const DAY = 86_400_000;

test.describe('order and shipment status: delivery deadline', () => {
  test.beforeAll(() => seedOrderShipmentStatus());
  test.afterAll(clearOrderShipmentStatus);

  test('a parcel on its way turns to a problem once the date has passed, and back when it has not', async ({ page }) => {
    const list = new OrderStatusPage(page);
    const item = 'Plecak miejski 20 l';
    await changeOrder(orderIdOf(1056), { deliverBy: new Date(Date.now() + 2 * DAY) });
    await list.open('/orders');
    await list.expectWord(item, 'sent');

    await changeOrder(orderIdOf(1056), { deliverBy: new Date(Date.now() - 2 * DAY) });
    await list.open('/orders');
    await list.expectWord(item, 'bad');
    await expect(await list.explain(item)).toContainText('Termin dostawy minął');
    await list.open('/shipments');
    await expect(list.rows.filter({ hasText: '#1056' })).toContainText('Sprawdź');

    await changeOrder(orderIdOf(1056), { deliverBy: new Date(Date.now() + 2 * DAY) });
    await list.open('/orders');
    await list.expectWord(item, 'sent');
  });
});
