/**
 * Display status in SQL (#4664) - integration.
 *
 * The rule exists twice: TypeScript for a row, SQL for the filters, counters and
 * sorting. This seeds every case of the shared table and asks Postgres; the unit
 * spec beside `parcel-facts.ts` runs the same table through the TypeScript. It
 * also holds the counters to their rows and both hand-over paths to the stop.
 *
 * @module apps/api/test/integration
 */
import {
  DISPLAY_STATUS_FIXTURES,
  DISPLAY_STATUS_NOW,
  DISPLAY_STATUS_ORDER_TOTAL,
  type DisplayStatusFixture,
} from '@openlinker/core/orders/testing';
import { DisplayStatusKindValues, ORDER_RECORD_REPOSITORY_TOKEN } from '@openlinker/core/orders';
import type {
  DisplayStatusKind,
  OrderHealthSummaryFilters,
  OrderRecordFilters,
  OrderRecordPagination,
  PaginatedOrderRecords,
} from '@openlinker/core/orders';
import {
  COURIER_HANDOVER_SERVICE_TOKEN,
  ORDER_FULFILLMENT_PROJECTION_SERVICE_TOKEN,
  SHIPMENT_DISPATCH_NOTIFICATION_SERVICE_TOKEN,
  SHIPMENT_QUERY_SERVICE_TOKEN,
  ShipmentViewValues,
} from '@openlinker/core/shipping';
import type {
  ICourierHandoverService,
  IShipmentDispatchNotificationService,
  IShipmentQueryService,
  ShipmentView,
} from '@openlinker/core/shipping';

import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';
import { createTestOrderRecord } from './fixtures/order.fixtures';

/** The reads this spec drives; the port type is a deny shape for apps. */
interface OrderReadsView {
  findMany(f: OrderRecordFilters, p: OrderRecordPagination): Promise<PaginatedOrderRecords>;
  countMany(f: OrderRecordFilters): Promise<number>;
  countByDisplayStatus(f: OrderHealthSummaryFilters): Promise<Record<DisplayStatusKind, number>>;
  findDisplayStatuses(ids: string[]): Promise<Map<string, DisplayStatusKind>>;
}

const CARRIER = '33333333-3333-4333-8333-333333333333';
const DAY = 86_400_000;
const ALL = { limit: 500, offset: 0 };
const orderId = (i: number): string => `ol_order_case_${String(i).padStart(3, '0')}`;
const shipmentId = (i: number, p: number): string =>
  `ol_shipment_case_${String(i).padStart(3, '0')}_${p}`;

const VIEW: Record<DisplayStatusKind, ShipmentView | null> = {
  hold: 'held',
  bad: 'failed',
  done: 'delivered',
  off: 'cancelled',
  todo: null,
  sent: null,
};

describe('Display status in SQL (#4664, integration)', () => {
  let harness: IntegrationTestHarness;
  let orders: OrderReadsView;
  let shipments: IShipmentQueryService;

  beforeAll(async () => {
    harness = await getTestHarness();
    orders = harness.getApp().get<OrderReadsView>(ORDER_RECORD_REPOSITORY_TOKEN);
    shipments = harness.getApp().get<IShipmentQueryService>(SHIPMENT_QUERY_SERVICE_TOKEN);
  });
  afterEach(async () => {
    await resetTestHarness();
  });
  afterAll(async () => {
    await teardownTestHarness();
  });

  /**
   * The repositories read the real clock, so a case's instants are moved from
   * the table's `now` to a moment `lead` ms ahead of the query. A bare date
   * cannot be moved; those two cases are seeded relative to today.
   */
  function deadline(to: string, lead: number): string {
    const isDate = to.length === 10;
    const shift = Date.now() + lead - DISPLAY_STATUS_NOW.getTime();
    if (!isDate) {
      const offset = Date.parse(to) - DISPLAY_STATUS_NOW.getTime();
      // One second either way in the table; a minute here, so a slow run cannot cross it.
      return new Date(Date.now() + Math.sign(offset) * 60_000).toISOString();
    }
    return new Date(Date.parse(to) + shift).toISOString().slice(0, 10);
  }

  async function seed(fixture: DisplayStatusFixture, i: number): Promise<void> {
    const ds = harness.getDataSource();
    const order = fixture.order ?? {};
    const id = orderId(i);
    await createTestOrderRecord(ds, {
      internalOrderId: id,
      recordStatus: order.recordStatus ?? 'ready',
      cancelledAt: order.cancelled ? new Date() : null,
      activeHoldReason: order.held ? 'operator' : null,
      fulfillmentBlockReason: order.blockReason ?? null,
      fulfillmentState: order.fulfillmentState ?? null,
      packedAt: order.packStage === 'packed' ? new Date() : null,
      placedAt: new Date(Date.now() - (order.placedDaysAgo ?? 0) * DAY),
      totalAmount: DISPLAY_STATUS_ORDER_TOTAL,
      currency: 'PLN',
      taxTreatment: 'inclusive',
      syncStatus: order.copyFailed
        ? [{ destinationConnectionId: CARRIER, status: 'failed' }]
        : [],
      orderSnapshot: {
        items: [],
        ...(order.paymentStatus && { paymentStatus: order.paymentStatus }),
        ...(order.deliverBy && { deliveryTime: { to: deadline(order.deliverBy, 0) } }),
      },
    });
    if (order.refunded !== undefined) {
      await ds.query(
        `INSERT INTO refund_records ("internalOrderId", "amount", "currency", "reason", "recordedAt")
         VALUES ($1, $2, 'PLN', 'other', now())`,
        [id, order.refunded]
      );
    }
    if (order.openAmendment) {
      await ds.query(
        `INSERT INTO order_changes ("internalOrderId", "kind", "targetRef", "status", "requestedAt")
         VALUES ($1, 'order.cancel_request', $1, 'requested', now())`,
        [id]
      );
    }
    for (const [p, parcel] of (fixture.parcels ?? []).entries()) {
      // `createdAt` spaced so "newest" is the last one in the table. Branch-one
      // uniqueness is per provider id, so every label gets its own.
      await ds.query(
        `INSERT INTO shipments ("id", "orderId", "connectionId", "shippingMethod", "status", "direction",
           "providerShipmentId", "providerCode", "errorMessage", "labelReason", "replacesShipmentId",
           "supersededAt", "createdAt")
         VALUES ($1, $2, $3, 'kurier', $4, $5, $1, $6, $7, $8, $9, $10, now() - ($11 * interval '1 minute'))`,
        [
          shipmentId(i, p),
          id,
          CARRIER,
          parcel.status,
          parcel.direction ?? 'outbound',
          parcel.providerCode ?? null,
          parcel.errorMessage ?? null,
          parcel.secondParcel ? 'second-parcel' : parcel.replaces !== undefined ? 'replacement' : null,
          parcel.replaces !== undefined ? shipmentId(i, parcel.replaces) : null,
          parcel.superseded ? new Date() : null,
          60 - p,
        ]
      );
    }
  }

  const seedAll = async (): Promise<void> => {
    for (const [i, fixture] of DISPLAY_STATUS_FIXTURES.entries()) await seed(fixture, i);
  };

  it('should agree with the TypeScript rule on every case of the shared table', async () => {
    await seedAll();

    const orderKinds: Record<string, string> = {};
    for (const kind of DisplayStatusKindValues) {
      const { items } = await orders.findMany({ displayStatus: kind }, ALL);
      for (const order of items) orderKinds[order.internalOrderId] = kind;
    }
    const shipmentViews: Record<string, string> = {};
    for (const view of ShipmentViewValues) {
      const { items } = await shipments.list({ views: [view] }, ALL);
      for (const shipment of items) shipmentViews[shipment.id] = view;
    }

    const expectedOrders = DISPLAY_STATUS_FIXTURES.map((f, i) => [f.name, orderKinds[orderId(i)]]);
    expect(expectedOrders).toEqual(DISPLAY_STATUS_FIXTURES.map((f) => [f.name, f.expected[0]]));

    const parcels = DISPLAY_STATUS_FIXTURES.flatMap((f, i) =>
      (f.parcels ?? []).map((parcel, p) => ({ name: `${f.name} #${p}`, parcel, id: shipmentId(i, p) }))
    );
    expect(parcels.map(({ name, id }) => [name, shipmentViews[id]])).toEqual(
      parcels.map(({ name, parcel }) => [name, VIEW[parcel.expected[0]] ?? parcel.status])
    );
  });

  it('should count what each filter returns, and add up to everything', async () => {
    await seedAll();

    const byStatus = await orders.countByDisplayStatus({});
    for (const kind of DisplayStatusKindValues) {
      expect([kind, await orders.countMany({ displayStatus: kind })]).toEqual([kind, byStatus[kind]]);
      // The export reads the same words (#4666).
      const page = await orders.findMany({ displayStatus: kind }, { limit: 500, offset: 0 });
      const read = await orders.findDisplayStatuses(page.items.map((o) => o.internalOrderId));
      expect([...read.values()]).toEqual(page.items.map(() => kind));
    }
    expect(sum(byStatus)).toBe(DISPLAY_STATUS_FIXTURES.length);

    const summary = await shipments.summarize({}, { waybillRelayStuckFloor: 3 });
    for (const view of ShipmentViewValues) {
      const { total } = await shipments.list({ views: [view] }, { limit: 1, offset: 0 });
      expect([view, total]).toEqual([view, summary.byView[view]]);
    }
    expect(sum(summary.byView)).toBe(summary.total);
    expect(summary.toSend).toBe(
      DISPLAY_STATUS_FIXTURES.flatMap((f) => f.parcels ?? []).filter(
        (p) => p.expected[0] === 'todo' && p.direction !== 'return'
      ).length
    );
  });

  it('should sort by status, worst first, and compose with paging and other filters', async () => {
    await seedAll();

    const pages = await Promise.all(
      [0, 40].map((offset) => orders.findMany({ sort: 'status', dir: 'asc' }, { limit: 40, offset }))
    );
    const kinds = pages
      .flatMap((page) => page.items)
      .map((o) => DISPLAY_STATUS_FIXTURES[Number(o.internalOrderId.slice(-3))].expected[0]);
    const rank = ['bad', 'hold', 'todo', 'sent', 'done', 'off'];
    expect(kinds).toHaveLength(DISPLAY_STATUS_FIXTURES.length);
    expect(kinds.map((k) => rank.indexOf(k))).toEqual(
      kinds.map((k) => rank.indexOf(k)).sort((a, b) => a - b)
    );

    const { items } = await orders.findMany({ displayStatus: 'hold', activeHoldReason: 'operator' }, ALL);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((o) => o.activeHoldReason === 'operator')).toBe(true);
  });

  it('should keep an order that only has a label on the ship-by lists', async () => {
    const label = { status: 'generated', expected: ['todo', 'label-ready'] } as const;
    const gone = { status: 'dispatched', expected: ['sent', 'handed-over'] } as const;
    const order = { fulfillmentState: 'dispatched' } as const;
    await seed({ name: 'label only', order, parcels: [label], expected: ['todo', 'label-ready'] }, 0);
    await seed({ name: 'gone', order, parcels: [gone], expected: ['sent', 'handed-over'] }, 1);
    await harness.getDataSource().query(`UPDATE order_records SET "dispatchByAt" = now() - interval '1 hour'`);

    const { items } = await orders.findMany({ slaState: 'overdue' }, ALL);

    expect(items.map((o) => o.internalOrderId)).toEqual([orderId(0)]);
  });

  it('should refuse a stopped parcel on both hand-over paths and keep it out of the waiting list', async () => {
    const stops = DISPLAY_STATUS_FIXTURES.filter((f) =>
      f.parcels?.some((p) => p.status === 'generated' && p.doNotSend)
    );
    for (const [i, fixture] of stops.entries()) await seed(fixture, i);
    const stopped = stops.flatMap((f, i) =>
      (f.parcels ?? []).flatMap((p, n) =>
        p.status === 'generated' && p.doNotSend ? [[shipmentId(i, n), p.doNotSend] as const] : []
      )
    );
    expect(new Set(stopped.map(([, reason]) => reason))).toEqual(
      new Set(['cancelled', 'refunded', 'held', 'superseded'])
    );

    const notify = harness
      .getApp()
      .get<IShipmentDispatchNotificationService>(SHIPMENT_DISPATCH_NOTIFICATION_SERVICE_TOKEN);
    for (const [id, reason] of stopped) {
      expect(await notify.notifyDispatched({ shipmentId: id, byOperator: true })).toMatchObject({
        outcome: 'do-not-send',
        doNotSend: reason,
      });
    }

    const handover = harness.getApp().get<ICourierHandoverService>(COURIER_HANDOVER_SERVICE_TOKEN);
    const result = await handover.handOver({
      connectionId: CARRIER,
      shipmentIds: stopped.map(([id]) => id),
      actorUserId: null,
    });
    expect(result.handover).toBeNull();
    expect(result.shipments.map((s) => [s.shipmentId, s.outcome, s.doNotSend])).toEqual(
      stopped.map(([id, reason]) => [id, 'do-not-send', reason])
    );

    const waiting = await shipments.list({ awaitingHandover: true }, ALL);
    const stoppedIds = new Set(stopped.map(([id]) => id));
    expect(waiting.items.filter((s) => stoppedIds.has(s.id))).toEqual([]);
    const stillGenerated = await shipments.list({ status: 'generated' }, ALL);
    expect(stopped.every(([id]) => stillGenerated.items.some((s) => s.id === id))).toBe(true);
  });

  it('should mark a parcel sent though its channel cannot be reached, and tell the buyer only then', async () => {
    const ds = harness.getDataSource();
    const label = { status: 'generated', expected: ['todo', 'label-ready'] } as const;
    await seed({ name: 'label printed', parcels: [label], expected: ['todo', 'label-ready'] }, 0);
    await ds.query(`UPDATE shipments SET "trackingNumber" = '6200' WHERE id = $1`, [shipmentId(0, 0)]);
    // The order's source names a connection that does not exist, so it cannot be told.
    await ds.query(
      `INSERT INTO identifier_mappings ("entityType", "internalId", "externalId", "platformType", "connectionId")
       SELECT 'Order', "internalOrderId", 'ext-1', 'allegro', "sourceConnectionId" FROM order_records WHERE "internalOrderId" = $1`,
      [orderId(0)]
    );
    const read = async (): Promise<unknown> => {
      const [row] = await ds.query<unknown[]>(
        `SELECT s.status, s."waybillRelayFailureCount" AS owed, o."shippedNotifiedAt" IS NOT NULL AS announced
             FROM shipments s JOIN order_records o ON o."internalOrderId" = s."orderId" WHERE s.id = $1`,
        [shipmentId(0, 0)]
      );
      return row;
    };

    await harness
      .getApp()
      .get<{ recompute(id: string): Promise<void> }>(ORDER_FULFILLMENT_PROJECTION_SERVICE_TOKEN)
      .recompute(orderId(0));
    expect(await read()).toEqual({ status: 'generated', owed: 0, announced: false });

    const result = await harness
      .getApp()
      .get<IShipmentDispatchNotificationService>(SHIPMENT_DISPATCH_NOTIFICATION_SERVICE_TOKEN)
      .notifyDispatched({ shipmentId: shipmentId(0, 0), byOperator: true });
    expect(result).toMatchObject({ source: 'failed', noticeOwed: true });
    expect(await read()).toEqual({ status: 'dispatched', owed: 1, announced: true });
    expect((await orders.findDisplayStatuses([orderId(0)])).get(orderId(0))).toBe('sent');
  });
});

function sum(counts: Record<string, number>): number {
  return Object.values(counts).reduce((a, b) => a + b, 0);
}
