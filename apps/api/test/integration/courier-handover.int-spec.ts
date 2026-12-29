/**
 * Courier handover claim against real Postgres (#831)
 *
 * The at-most-once rule lives in SQL (`INSERT ... ON CONFLICT ("shipmentId")
 * DO NOTHING RETURNING`), so it is asserted here rather than only through the
 * unit spec's in-memory stand-in: two overlapping handovers of one parcel,
 * started together, end with the parcel on exactly one of them.
 *
 * @module apps/api/test/integration
 */
import {
  COURIER_HANDOVER_REPOSITORY_TOKEN,
  SHIPMENT_REPOSITORY_TOKEN,
  type PaginatedShipments,
  type ShipmentFilters,
  type CourierHandover,
  type ProtocolDocument,
} from '@openlinker/core/shipping';

import { loginAsViewer } from './helpers/test-auth.helper';
import {
  getTestHarness,
  resetTestHarness,
  teardownTestHarness,
  type IntegrationTestHarness,
} from './setup';

const CONNECTION_ID = '00000000-0000-0000-0000-000000000831';

/** The slice of the repository this spec drives (the port type is intra-context). */
interface HandoverRepo {
  createWithClaims(input: {
    id: string;
    connectionId: string;
    shipmentIds: string[];
    createdByUserId: string | null;
    createdAt: Date;
    source?: 'operator' | 'carrier';
  }): Promise<string[]>;
  saveProtocol(id: string, documents: ProtocolDocument[]): Promise<void>;
  recordProtocolIssue(id: string, issue: 'later' | 'failed', message: string): Promise<void>;
  findById(id: string): Promise<CourierHandover | null>;
  findProtocol(id: string, part: number): Promise<ProtocolDocument | null>;
  findByConnection(connectionId: string, since: Date, until?: Date): Promise<CourierHandover[]>;
  findHandedOver(ids: string[]): Promise<Set<string>>;
}

describe('Courier handover claim (#831)', () => {
  let harness: IntegrationTestHarness;
  let repo: HandoverRepo;

  beforeAll(async () => {
    harness = await getTestHarness();
    repo = harness.getApp().get<HandoverRepo>(COURIER_HANDOVER_REPOSITORY_TOKEN, {
      strict: false,
    });
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  const create = (id: string, shipmentIds: string[]): Promise<string[]> =>
    repo.createWithClaims({ id, connectionId: CONNECTION_ID, shipmentIds, createdByUserId: null, createdAt: new Date() });

  it('should give each parcel to exactly one of two overlapping handovers', async () => {
    const [a, b] = await Promise.all([create('ol_courierhandover_a', ['s1', 's2']), create('ol_courierhandover_b', ['s2', 's3'])]);

    const all = [...a, ...b].sort();
    expect(all).toEqual(['s1', 's2', 's3']);
    expect((await repo.findHandedOver(['s1', 's2', 's3', 's4'])).size).toBe(3);
  });

  it('should persist nothing when every parcel was already handed over', async () => {
    await create('ol_courierhandover_a', ['s1']);
    const second = await create('ol_courierhandover_b', ['s1']);

    expect(second).toEqual([]);
    expect(await repo.findById('ol_courierhandover_b')).toBeNull();
  });

  it('should keep who said the parcels left: the operator by default, or the carrier', async () => {
    await create('ol_courierhandover_a', ['s1']);
    await repo.createWithClaims({
      id: 'ol_courierhandover_b',
      connectionId: CONNECTION_ID,
      shipmentIds: ['s2'],
      createdByUserId: null,
      createdAt: new Date(),
      source: 'carrier',
    });

    expect((await repo.findById('ol_courierhandover_a'))?.source).toBe('operator');
    expect((await repo.findById('ol_courierhandover_b'))?.source).toBe('carrier');
  });

  it('should list only parcels still waiting for the courier', async () => {
    const insert = (id: string, status: string, providerShipmentId: string | null): Promise<unknown> =>
      harness.getDataSource().query(
        `INSERT INTO shipments ("id", "orderId", "connectionId", "direction", "shippingMethod", "status",
           "providerShipmentId", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, 'outbound', 'kurier', $4, $5, now(), now())`,
        [id, `order-${id}`, CONNECTION_ID, status, providerShipmentId],
      );
    await insert('ol_shipment_wait', 'generated', 'wb-1');
    await insert('ol_shipment_sent', 'dispatched', 'wb-2');
    await insert('ol_shipment_given', 'generated', 'wb-3');
    await insert('ol_shipment_done', 'delivered', 'wb-4');
    await insert('ol_shipment_nolabel', 'draft', null);
    await create('ol_courierhandover_a', ['ol_shipment_given']);

    const shipments = harness.getApp().get<{
      findMany(filters: ShipmentFilters, page: { limit: number; offset: number }): Promise<PaginatedShipments>;
    }>(SHIPMENT_REPOSITORY_TOKEN, { strict: false });
    const page = await shipments.findMany(
      { connectionId: CONNECTION_ID, awaitingHandover: true },
      { limit: 50, offset: 0 },
    );

    expect(page.items.map((s) => s.id).sort()).toEqual(['ol_shipment_sent', 'ol_shipment_wait']);

    // It narrows the caller's own filters, never replaces them.
    const narrowed = await shipments.findMany(
      { connectionId: CONNECTION_ID, awaitingHandover: true, status: 'generated' },
      { limit: 50, offset: 0 },
    );
    expect(narrowed.items.map((s) => s.id)).toEqual(['ol_shipment_wait']);
    const none = await shipments.findMany(
      { connectionId: CONNECTION_ID, awaitingHandover: true, status: 'delivered' },
      { limit: 50, offset: 0 },
    );
    expect(none.items).toEqual([]);
    const returns = await shipments.findMany(
      { connectionId: CONNECTION_ID, awaitingHandover: true, direction: 'return' },
      { limit: 50, offset: 0 },
    );
    expect(returns.items).toEqual([]);
  });

  it('should keep a handover without a protocol and store the protocol fetched later', async () => {
    await create('ol_courierhandover_a', ['s1', 's2']);
    await repo.recordProtocolIssue('ol_courierhandover_a', 'later', 'not before the shipment day');
    const pending = await repo.findById('ol_courierhandover_a');
    expect(pending?.hasProtocol).toBe(false);
    expect(pending?.protocolIssue).toBe('later');
    expect(pending?.protocolIssueMessage).toBe('not before the shipment day');

    await repo.saveProtocol('ol_courierhandover_a', [
      { contentType: 'application/pdf', body: new Uint8Array([0x25, 0x50, 0x44, 0x46]), label: '2026-12-08' },
      { contentType: 'application/pdf', body: new Uint8Array([0x31]), label: '2026-12-16' },
    ]);

    const handover = await repo.findById('ol_courierhandover_a');
    expect(handover?.hasProtocol).toBe(true);
    // A stored protocol clears the earlier issue.
    expect(handover?.protocolIssue).toBeNull();
    expect([...(handover?.shipmentIds ?? [])].sort()).toEqual(['s1', 's2']);
    // DHL's protocol comes one part per label day: both are kept, in order, and each downloads alone.
    expect(handover?.protocolParts).toEqual([
      { part: 0, label: '2026-12-08' },
      { part: 1, label: '2026-12-16' },
    ]);
    expect(Array.from((await repo.findProtocol('ol_courierhandover_a', 0))?.body ?? [])).toEqual([0x25, 0x50, 0x44, 0x46]);
    expect(Array.from((await repo.findProtocol('ol_courierhandover_a', 1))?.body ?? [])).toEqual([0x31]);
    expect(await repo.findByConnection(CONNECTION_ID, new Date(Date.now() - 60_000))).toHaveLength(1);
    expect((await repo.findHandedOver(['s1', 's2'])).size).toBe(2);
  });

  it('should keep `since` inclusive and `until` exclusive', async () => {
    const at = (id: string, createdAt: string): Promise<string[]> =>
      repo.createWithClaims({
        id,
        connectionId: CONNECTION_ID,
        shipmentIds: [`${id}-parcel`],
        createdByUserId: null,
        createdAt: new Date(createdAt),
      });
    await at('ol_courierhandover_before', '2026-12-13T23:59:59.999Z');
    await at('ol_courierhandover_start', '2026-12-14T00:00:00.000Z');
    await at('ol_courierhandover_mid', '2026-12-14T12:00:00.000Z');
    await at('ol_courierhandover_end', '2026-12-15T00:00:00.000Z');

    const listed = await repo.findByConnection(
      CONNECTION_ID,
      new Date('2026-12-14T00:00:00.000Z'),
      new Date('2026-12-15T00:00:00.000Z'),
    );

    expect(listed.map((h) => h.id)).toEqual(['ol_courierhandover_mid', 'ol_courierhandover_start']);
  });

  describe('GET /courier-handovers', () => {
    // The query DTO takes a real UUID; CONNECTION_ID above is a nil-style id it refuses.
    const HTTP_CONNECTION_ID = '6f1c2b3a-0d4e-4f5a-8b6c-7d8e9f0a1b2c';

    it("should list each handover with its parcels' waybills and orders", async () => {
      await harness.getDataSource().query(
        `INSERT INTO shipments ("id", "orderId", "connectionId", "direction", "shippingMethod", "status",
           "providerShipmentId", "trackingNumber", "createdAt", "updatedAt")
         VALUES ('ol_shipment_p1', 'ol_order_1042', $1, 'outbound', 'kurier', 'generated', 'wb-1', '0000123456789', now(), now())`,
        [HTTP_CONNECTION_ID],
      );
      await repo.createWithClaims({
        id: 'ol_courierhandover_a',
        connectionId: HTTP_CONNECTION_ID,
        shipmentIds: ['ol_shipment_p1'],
        createdByUserId: null,
        createdAt: new Date(),
      });
      const token = await loginAsViewer(harness.getHttp(), harness.getDataSource());

      const response = await harness
        .getHttp()
        .get(`/v1/courier-handovers?connectionId=${HTTP_CONNECTION_ID}`)
        .set('Authorization', `Bearer ${token}`);

      expect(response.status).toBe(200);
      const body = response.body as Array<{ shipmentIds: string[]; parcels: unknown[] }>;
      expect(body).toHaveLength(1);
      expect(body[0].shipmentIds).toEqual(['ol_shipment_p1']);
      expect(body[0].parcels).toEqual([
        // No order record in this spec, so its summary is null rather than missing.
        { shipmentId: 'ol_shipment_p1', trackingNumber: '0000123456789', orderId: 'ol_order_1042', orderSummary: null },
      ]);
    });

    it.each([
      ['until before since', '2026-12-15T00:00:00.000Z', '2026-12-14T00:00:00.000Z'],
      ['until equal to since', '2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.000Z'],
      ['more than 31 days', '2026-11-01T00:00:00.000Z', '2026-12-15T00:00:00.000Z'],
    ])('should refuse a window with %s', async (_label, since, until) => {
      const token = await loginAsViewer(harness.getHttp(), harness.getDataSource());

      const response = await harness
        .getHttp()
        .get(`/v1/courier-handovers?connectionId=${HTTP_CONNECTION_ID}&since=${since}&until=${until}`)
        .set('Authorization', `Bearer ${token}`);

      expect(response.status).toBe(400);
      expect(JSON.stringify(response.body)).toContain('until must be after since');
    });
  });
});
