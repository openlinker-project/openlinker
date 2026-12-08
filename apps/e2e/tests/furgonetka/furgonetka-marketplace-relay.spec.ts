/**
 * Furgonetka labels reach the marketplace (#4500 follow-up).
 *
 * A label bought through a broker must land on the SOURCE order under the
 * carrier that really delivers: the buyer tracks a DPD parcel at DPD, not at
 * "Furgonetka". For each order you bought (Allegro, Shoper, Shopify or Amazon,
 * routed to the Furgonetka connection), the run buys the label, hands the
 * parcel over, and then asks the MARKETPLACE what it holds
 * (`GET /orders/:id/source-fulfillment`): the waybill OpenLinker sent must be
 * there, under the expected carrier, and the order must read as dispatched.
 *
 * Attended: orders cannot be bought by the suite. Set
 * `E2E_FURGONETKA_RELAY_ORDER_IDS` to the internal order ids, comma separated.
 * `retries: 0` (project): every case buys a real sandbox label.
 *
 * @module tests/furgonetka
 */
import { test, expect } from '../../src/fixtures/test';
import type { OrderRecord, Shipment } from '../../src/api/api.types';
import {
  SYNTHETIC_COURIER_PARCEL,
  buildCourierRecipient,
  buildPickupRecipient,
  readShippingOrderSnapshot,
  resolveDispatchedShipment,
  resolveOrderDeliveryMethodId,
} from '../../src/support/shipments';

const ORDER_IDS = (process.env.E2E_FURGONETKA_RELAY_ORDER_IDS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

/** Carrier ids a marketplace stores, for the carrier a Furgonetka label was bought from. */
const MARKETPLACE_CARRIER: Record<string, string> = {
  dpd: 'DPD',
  inpost: 'INPOST',
  orlen: 'ORLEN',
  dhl: 'DHL',
  ups: 'UPS',
  gls: 'GLS',
  'poczta-polska': 'POCZTA_POLSKA',
  fedex: 'FEDEX',
};

test.describe('furgonetka - waybill reaches the marketplace', () => {
  test.skip(ORDER_IDS.length === 0, 'E2E_FURGONETKA_RELAY_ORDER_IDS not set (buy the orders first)');

  for (const orderId of ORDER_IDS) {
    test(`relays the waybill and carrier of ${orderId}`, async ({ api, poll }) => {
      const order: OrderRecord = await api.orders.getById(orderId);
      const raw = order.orderSnapshot as { pickupPoint?: { id?: string }; shipping?: { methodName?: string } } | null;
      const pickupPoint = raw?.pickupPoint?.id;
      const method = raw?.shipping?.methodName ?? readShippingOrderSnapshot(order).shipping?.methodId ?? 'order';

      // A delivered parcel is no longer "active"; reuse any live label instead of buying a second one.
      const existing = (await api.shipments.listForOrder(orderId)).find(
        (s) => s.trackingNumber && !['cancelled', 'draft'].includes(s.status),
      );
      let shipment: Shipment | null = existing ?? null;
      if (!shipment) {
        const result = await api.shipments.generateLabel({
          sourceConnectionId: order.sourceConnectionId,
          sourceDeliveryMethodId: resolveOrderDeliveryMethodId(order),
          orderId,
          ...(pickupPoint
            ? { deliveryIntent: 'pickup_point' as const, paczkomatId: pickupPoint, recipient: buildPickupRecipient(order) }
            : { deliveryIntent: 'address' as const, recipient: buildCourierRecipient(order) }),
          parcel: { ...SYNTHETIC_COURIER_PARCEL },
        });
        shipment = await resolveDispatchedShipment(api, result, orderId);
      }
      expect(shipment.trackingNumber, `${method}: the label carries a waybill`).toBeTruthy();
      const expectedCarrier = MARKETPLACE_CARRIER[shipment.carrier ?? ''];
      expect(expectedCarrier, `known marketplace carrier for '${shipment.carrier}'`).toBeTruthy();

      if (shipment.status === 'generated') {
        await api.shipments.notifyDispatched(shipment.id);
      }

      // What the MARKETPLACE holds, not what OpenLinker recorded.
      const view = await poll.until(
        () => api.orders.sourceFulfillment(orderId),
        (v) =>
          v.readback?.outcome === 'read' &&
          (v.readback.waybills ?? []).some((w) => w.waybill === shipment.trackingNumber),
        { message: `waybill ${shipment.trackingNumber} to appear on the marketplace order`, timeoutMs: 120_000, intervalMs: 5_000 },
      );
      const relayed = (view.readback?.waybills ?? []).find((w) => w.waybill === shipment.trackingNumber);
      expect(relayed?.carrierId, 'the marketplace stores the real carrier, not the broker').toBe(expectedCarrier);
      expect(view.readback?.dispatched, `marketplace status ${view.readback?.rawStatus ?? 'unknown'}`).toBe(true);
    });
  }
});
