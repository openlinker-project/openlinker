/**
 * Courier Handover Service unit tests (#831).
 *
 * An in-memory claim table stands in for the repository, so the at-most-once
 * rule is exercised through the same contract the Postgres claim keeps.
 */
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { SyncJobQueuePort } from '@openlinker/core/sync';

import { CourierHandoverService } from './courier-handover.service';
import { CourierHandover, type HandoverProtocolIssue } from '../../domain/entities/courier-handover.entity';
import { Shipment } from '../../domain/entities/shipment.entity';
import { CourierHandoverProtocolNotFoundException } from '../../domain/exceptions/courier-handover-protocol-not-found.exception';
import { DispatchProtocolNotReadyException } from '../../domain/exceptions/dispatch-protocol-not-ready.exception';
import { DispatchProtocolNotSupportedException } from '../../domain/exceptions/dispatch-protocol-not-supported.exception';
import { InvalidProtocolBatchException } from '../../domain/exceptions/invalid-protocol-batch.exception';
import type {
  CourierHandoverRepositoryPort,
  CreateCourierHandoverInput,
} from '../../domain/ports/courier-handover-repository.port';
import type { CourierPickupRepositoryPort } from '../../domain/ports/courier-pickup-repository.port';
import type { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type { ShippingProviderManagerPort } from '../../domain/ports/shipping-provider-manager.port';
import type { LabelDocument, ProtocolDocument } from '../../domain/types/label-document.types';

const DPD = 'conn-dpd';
const PDF: LabelDocument = { contentType: 'application/pdf', body: new Uint8Array([0x25, 0x50]) };

function makeShipment(id: string, overrides: Partial<Shipment> = {}): Shipment {
  return new Shipment(
    id,
    overrides.orderId ?? `order-${id}`,
    overrides.connectionId ?? DPD,
    overrides.shippingMethod ?? 'kurier',
    overrides.status ?? 'generated',
    overrides.providerShipmentId !== undefined ? overrides.providerShipmentId : `wb-${id}`,
    null,
    overrides.trackingNumber ?? null,
    null,
    null,
    null,
    null,
    null,
    null,
    new Date(),
    new Date(),
    null,
    null,
    null,
    null,
    null,
    overrides.direction ?? 'outbound',
    null,
    null,
    null,
    { relayedAt: null, failureCount: 0, lastFailureAt: null },
  );
}

class InMemoryHandovers implements CourierHandoverRepositoryPort {
  readonly claims = new Map<string, string>();
  readonly rows = new Map<
    string,
    CreateCourierHandoverInput & { protocol: ProtocolDocument[] | null; issue: HandoverProtocolIssue | null; message: string | null }
  >();

  createWithClaims(input: CreateCourierHandoverInput): Promise<string[]> {
    const won = input.shipmentIds.filter((id) => !this.claims.has(id));
    if (won.length > 0) {
      this.rows.set(input.id, { ...input, protocol: null, issue: null, message: null });
      for (const id of won) this.claims.set(id, input.id);
    }
    return Promise.resolve(won);
  }
  saveProtocol(handoverId: string, documents: readonly ProtocolDocument[]): Promise<void> {
    const row = this.rows.get(handoverId);
    if (row) Object.assign(row, { protocol: [...documents], issue: null, message: null });
    return Promise.resolve();
  }
  recordProtocolIssue(handoverId: string, issue: HandoverProtocolIssue, message: string): Promise<void> {
    const row = this.rows.get(handoverId);
    if (row) Object.assign(row, { issue, message });
    return Promise.resolve();
  }
  findById(handoverId: string): Promise<CourierHandover | null> {
    const row = this.rows.get(handoverId);
    if (!row) return Promise.resolve(null);
    const ids = [...this.claims].filter(([, owner]) => owner === handoverId).map(([id]) => id);
    return Promise.resolve(
      new CourierHandover(
        row.id,
        row.connectionId,
        ids,
        row.protocol?.[0]?.contentType ?? null,
        null,
        row.createdAt,
        row.issue,
        row.message,
        row.source ?? 'operator',
        (row.protocol ?? []).map((d, part) => ({ part, label: d.label })),
      ),
    );
  }
  findProtocol(handoverId: string, part: number): Promise<ProtocolDocument | null> {
    return Promise.resolve(this.rows.get(handoverId)?.protocol?.[part] ?? null);
  }
  findByConnection(): Promise<CourierHandover[]> {
    return Promise.all([...this.rows.keys()].map((id) => this.findById(id))).then((all) =>
      all.filter((handover): handover is CourierHandover => handover !== null),
    );
  }
  findHandedOver(shipmentIds: readonly string[]): Promise<Set<string>> {
    return Promise.resolve(new Set(shipmentIds.filter((id) => this.claims.has(id))));
  }
}

describe('CourierHandoverService', () => {
  let handovers: InMemoryHandovers;
  let shipments: Map<string, Shipment>;
  let adapter: ShippingProviderManagerPort & { generateProtocol?: jest.Mock };
  let jobQueue: { enqueue: jest.Mock };
  let pickups: { releaseLeftBehind: jest.Mock };
  let service: CourierHandoverService;
  let parcelContext: { getForOrders: jest.Mock };

  function build(withProtocol = true): void {
    adapter = {} as ShippingProviderManagerPort & { generateProtocol?: jest.Mock };
    if (withProtocol) adapter.generateProtocol = jest.fn().mockResolvedValue(PDF);
    const integrations = {
      getCapabilityAdapter: jest.fn().mockResolvedValue(adapter),
    } as unknown as IIntegrationsService;
    const shipmentRepo = {
      findById: jest.fn((id: string) => Promise.resolve(shipments.get(id) ?? null)),
      findByIds: jest.fn((ids: readonly string[]) =>
        Promise.resolve(ids.flatMap((id) => (shipments.has(id) ? [shipments.get(id) as Shipment] : []))),
      ),
    } as unknown as ShipmentRepositoryPort;
    service = new CourierHandoverService(
      handovers,
      shipmentRepo,
      integrations,
      jobQueue as unknown as SyncJobQueuePort,
      pickups as unknown as CourierPickupRepositoryPort,
      parcelContext,
    );
  }

  beforeEach(() => {
    parcelContext = { getForOrders: jest.fn().mockResolvedValue(new Map()) };
    handovers = new InMemoryHandovers();
    jobQueue = { enqueue: jest.fn().mockResolvedValue('job-1') };
    pickups = { releaseLeftBehind: jest.fn().mockResolvedValue(0) };
    shipments = new Map([
      ['s1', makeShipment('s1')],
      ['s2', makeShipment('s2', { status: 'dispatched' })],
    ]);
    build();
  });

  it('should hand over the parcels, store the protocol and tell only the channels still waiting', async () => {
    const result = await service.handOver({ connectionId: DPD, shipmentIds: ['s1', 's2'], actorUserId: null });

    expect(adapter.generateProtocol).toHaveBeenCalledWith({ providerShipmentIds: ['wb-s1', 'wb-s2'] });
    expect(result.handover?.hasProtocol).toBe(true);
    expect(result.shipments).toEqual([
      { shipmentId: 's1', outcome: 'handed-over', relayQueued: true },
      // Already dispatched: every channel was told at label time.
      { shipmentId: 's2', outcome: 'handed-over', relayQueued: false },
    ]);
    expect(jobQueue.enqueue).toHaveBeenCalledTimes(1);
    expect(jobQueue.enqueue).toHaveBeenCalledWith({
      type: 'shipping.shipment.notifyDispatched',
      connectionId: DPD,
      payload: { schemaVersion: 1, shipmentId: 's1', moment: 'on-handover' },
      options: { dedupeKey: 'shipment:handoverRelay:s1' },
    });
  });

  it('should keep each part of a protocol the carrier splits by day, and serve each one', async () => {
    const second: ProtocolDocument = { contentType: 'application/pdf', body: new Uint8Array([0x31]), label: '2026-12-16' };
    Object.assign(adapter, {
      generateProtocols: jest.fn().mockResolvedValue([{ ...PDF, label: '2026-12-08' }, second]),
    });

    const result = await service.handOver({ connectionId: DPD, shipmentIds: ['s1', 's2'], actorUserId: null });

    expect(result.handover?.protocolParts).toEqual([
      { part: 0, label: '2026-12-08' },
      { part: 1, label: '2026-12-16' },
    ]);
    expect(await service.getProtocol(result.handover!.id, 1)).toEqual(second);
    expect(adapter.generateProtocol).not.toHaveBeenCalled();
  });

  it('should free the parcels the courier left behind, so they can be booked again', async () => {
    const result = await service.handOver({ connectionId: DPD, shipmentIds: ['s1'], actorUserId: null });

    expect(result.handover).not.toBeNull();
    expect(pickups.releaseLeftBehind).toHaveBeenCalledWith(['s1']);
  });

  it('should keep the handover when freeing the parcels left behind fails', async () => {
    pickups.releaseLeftBehind.mockRejectedValue(new Error('db down'));

    const result = await service.handOver({ connectionId: DPD, shipmentIds: ['s1'], actorUserId: null });

    expect(result.handover).not.toBeNull();
  });

  it('should never put one parcel on two handovers', async () => {
    await service.handOver({ connectionId: DPD, shipmentIds: ['s1'], actorUserId: null });
    const second = await service.handOver({ connectionId: DPD, shipmentIds: ['s1', 's2'], actorUserId: null });

    expect(second.shipments[0]).toEqual({ shipmentId: 's1', outcome: 'already-handed-over', relayQueued: false });
    expect(second.handover?.shipmentIds).toEqual(['s2']);
  });

  it('should keep the handover without paper when the carrier issues no protocol', async () => {
    adapter.generateProtocol?.mockRejectedValue(new DispatchProtocolNotSupportedException(DPD));

    const result = await service.handOver({ connectionId: DPD, shipmentIds: ['s1'], actorUserId: null });

    expect(result.handover?.hasProtocol).toBe(false);
    expect(result.shipments[0]?.outcome).toBe('handed-over');
  });

  it('should hand over without a protocol on a carrier that has no protocol concept', async () => {
    build(false);
    const result = await service.handOver({ connectionId: DPD, shipmentIds: ['s1'], actorUserId: null });

    expect(result.handover?.hasProtocol).toBe(false);
  });

  it('should keep the handover and tell the channels when the carrier refuses the protocol', async () => {
    adapter.generateProtocol?.mockRejectedValue(new Error('carrier 500'));

    const result = await service.handOver({ connectionId: DPD, shipmentIds: ['s1'], actorUserId: null });

    expect(result.shipments[0].outcome).toBe('handed-over');
    expect(result.handover?.hasProtocol).toBe(false);
    expect(result.handover?.protocolIssue).toBe('failed');
    expect(result.handover?.protocolIssueMessage).toBe('carrier 500');
    expect(jobQueue.enqueue).toHaveBeenCalledTimes(1);
  });

  it('should record a protocol the carrier issues only later, and fetch it on retry', async () => {
    adapter.generateProtocol?.mockRejectedValueOnce(new DispatchProtocolNotReadyException('not before 16.12'));

    const result = await service.handOver({ connectionId: DPD, shipmentIds: ['s1'], actorUserId: null });
    expect(result.handover?.protocolIssue).toBe('later');

    const retried = await service.retryProtocol(result.handover!.id);
    expect(retried.hasProtocol).toBe(true);
    expect(retried.protocolIssue).toBeNull();
    expect(adapter.generateProtocol).toHaveBeenLastCalledWith({ providerShipmentIds: ['wb-s1'] });
  });

  it('should leave parcels the seller drops off at a locker off the protocol', async () => {
    Object.assign(adapter, { dropOffShippingMethods: () => ['paczkomat'] });
    shipments.set('s3', makeShipment('s3', { shippingMethod: 'paczkomat' }));

    const mixed = await service.handOver({ connectionId: DPD, shipmentIds: ['s1', 's3'], actorUserId: null });
    expect(adapter.generateProtocol).toHaveBeenCalledWith({ providerShipmentIds: ['wb-s1'] });
    expect(mixed.shipments.map((s) => s.outcome)).toEqual(['handed-over', 'handed-over']);

    adapter.generateProtocol?.mockClear();
    shipments.set('s4', makeShipment('s4', { shippingMethod: 'paczkomat' }));
    const onlyDropOff = await service.handOver({ connectionId: DPD, shipmentIds: ['s4'], actorUserId: null });
    expect(adapter.generateProtocol).not.toHaveBeenCalled();
    expect(onlyDropOff.handover?.protocolIssue).toBeNull();
  });

  it('should leave out parcels of another account, without a waybill, or already terminal', async () => {
    shipments.set('s3', makeShipment('s3', { connectionId: 'conn-other' }));
    shipments.set('s4', makeShipment('s4', { providerShipmentId: null }));
    shipments.set('s5', makeShipment('s5', { status: 'delivered' }));

    const result = await service.handOver({
      connectionId: DPD,
      shipmentIds: ['s3', 's4', 's5', 'missing'],
      actorUserId: null,
    });

    expect(result.handover).toBeNull();
    expect(result.shipments.map((s) => s.outcome)).toEqual([
      'other-connection',
      'not-eligible',
      'not-eligible',
      'not-found',
    ]);
    expect(handovers.claims.size).toBe(0);
  });

  it('should still report the parcel handed over when the notice cannot be queued', async () => {
    jobQueue.enqueue.mockRejectedValue(new Error('db down'));

    const result = await service.handOver({ connectionId: DPD, shipmentIds: ['s1'], actorUserId: null });

    expect(result.shipments[0]).toEqual({ shipmentId: 's1', outcome: 'handed-over', relayQueued: false });
  });

  it('should refuse an empty batch', async () => {
    await expect(service.handOver({ connectionId: DPD, shipmentIds: [], actorUserId: null })).rejects.toBeInstanceOf(
      InvalidProtocolBatchException,
    );
  });

  it('should answer not found for a handover without a stored protocol', async () => {
    await expect(service.getProtocol('nope')).rejects.toBeInstanceOf(CourierHandoverProtocolNotFoundException);
  });

  describe('listHandovers', () => {
    it('should pass the window through and attach each parcel with its waybill and order', async () => {
      shipments.set('s3', makeShipment('s3', { orderId: 'order-77', trackingNumber: '0000123456789' }));
      const findByConnection = jest.spyOn(handovers, 'findByConnection');
      await service.handOver({ connectionId: DPD, shipmentIds: ['s1', 's3'], actorUserId: null });
      const since = new Date('2026-12-14T00:00:00Z');
      const until = new Date('2026-12-15T00:00:00Z');

      const [listed] = await service.listHandovers(DPD, since, until);

      expect(findByConnection).toHaveBeenCalledWith(DPD, since, until);
      expect(listed.parcels).toEqual([
        { shipmentId: 's1', trackingNumber: null, orderId: 'order-s1' },
        { shipmentId: 's3', trackingNumber: '0000123456789', orderId: 'order-77' },
      ]);
    });

    it('should leave out a parcel whose shipment no longer exists', async () => {
      await service.handOver({ connectionId: DPD, shipmentIds: ['s1'], actorUserId: null });
      shipments.delete('s1');

      const [listed] = await service.listHandovers(DPD, new Date(0));

      expect(listed.handover.shipmentIds).toEqual(['s1']);
      expect(listed.parcels).toEqual([]);
    });
  });

  describe('recordCarrierPickup', () => {
    it('should record the parcel as handed over by the carrier, with no protocol and no notice', async () => {
      const at = new Date('2026-12-15T09:12:00Z');

      await expect(service.recordCarrierPickup(makeShipment('s1'), at)).resolves.toBe(true);

      const [row] = [...handovers.rows.values()];
      expect(row).toMatchObject({ shipmentIds: ['s1'], createdByUserId: null, createdAt: at, source: 'carrier' });
      expect(handovers.claims.get('s1')).toBe(row.id);
      expect(adapter.generateProtocol).not.toHaveBeenCalled();
      expect(jobQueue.enqueue).not.toHaveBeenCalled();
    });

    it('should leave a parcel the operator already handed over alone', async () => {
      await service.handOver({ connectionId: DPD, shipmentIds: ['s1'], actorUserId: 'u1' });

      await expect(service.recordCarrierPickup(makeShipment('s1'), new Date())).resolves.toBe(false);
      expect(handovers.rows.size).toBe(1);
    });

    it('should not record a parcel that is no longer on the desk', async () => {
      await expect(
        service.recordCarrierPickup(makeShipment('s1', { status: 'in-transit' }), new Date()),
      ).resolves.toBe(false);
      expect(handovers.rows.size).toBe(0);
    });
  });
});
