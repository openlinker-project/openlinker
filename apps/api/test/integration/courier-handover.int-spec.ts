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
  type LabelDocument,
} from '@openlinker/core/shipping';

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
  }): Promise<string[]>;
  saveProtocol(id: string, document: LabelDocument): Promise<void>;
  recordProtocolIssue(id: string, issue: 'later' | 'failed', message: string): Promise<void>;
  findById(id: string): Promise<CourierHandover | null>;
  findProtocol(id: string): Promise<LabelDocument | null>;
  findByConnection(connectionId: string, since: Date): Promise<CourierHandover[]>;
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
  });

  it('should keep a handover without a protocol and store the protocol fetched later', async () => {
    await create('ol_courierhandover_a', ['s1', 's2']);
    await repo.recordProtocolIssue('ol_courierhandover_a', 'later', 'not before the shipment day');
    const pending = await repo.findById('ol_courierhandover_a');
    expect(pending?.hasProtocol).toBe(false);
    expect(pending?.protocolIssue).toBe('later');
    expect(pending?.protocolIssueMessage).toBe('not before the shipment day');

    await repo.saveProtocol('ol_courierhandover_a', {
      contentType: 'application/pdf',
      body: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    });

    const handover = await repo.findById('ol_courierhandover_a');
    expect(handover?.hasProtocol).toBe(true);
    // A stored protocol clears the earlier issue.
    expect(handover?.protocolIssue).toBeNull();
    expect([...(handover?.shipmentIds ?? [])].sort()).toEqual(['s1', 's2']);
    expect(Array.from((await repo.findProtocol('ol_courierhandover_a'))?.body ?? [])).toEqual([0x25, 0x50, 0x44, 0x46]);
    expect(await repo.findByConnection(CONNECTION_ID, new Date(Date.now() - 60_000))).toHaveLength(1);
    expect((await repo.findHandedOver(['s1', 's2'])).size).toBe(2);
  });
});
