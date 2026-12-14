/**
 * Order Lifecycle Relay Service — unit tests (#1158 / ADR-027)
 *
 * @module libs/core/src/orders/application/services/__tests__
 */
import { OrderLifecycleRelayService } from '../order-lifecycle-relay.service';
import { CapabilityNotSupportedException, type IIntegrationsService } from '@openlinker/core/integrations';
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import type { IOrderShippingNoticeService } from '../../interfaces/order-shipping-notice.service.interface';
import type { OrderLifecycleRelayInput } from '../../interfaces/order-lifecycle-relay.service.interface';

const origin = 'allegro-conn';

const mapping = (connectionId: string, externalId: string) => ({
  connectionId,
  externalId,
  platformType: 'x',
  entityType: 'Order',
});

describe('OrderLifecycleRelayService', () => {
  let service: OrderLifecycleRelayService;
  let integrations: jest.Mocked<IIntegrationsService>;
  let identifierMapping: jest.Mocked<IIdentifierMappingService>;
  let notice: jest.Mocked<IOrderShippingNoticeService>;

  beforeEach(() => {
    integrations = {
      getCapabilityAdapter: jest.fn(),
      getAdapter: jest.fn(),
      listCapabilityAdapters: jest.fn(),
    } as unknown as jest.Mocked<IIntegrationsService>;
    identifierMapping = {
      getExternalIds: jest.fn(),
    } as unknown as jest.Mocked<IIdentifierMappingService>;
    notice = {
      markPending: jest.fn().mockResolvedValue(undefined),
      recordResults: jest.fn().mockResolvedValue(undefined),
      markRetrying: jest.fn(),
    } as unknown as jest.Mocked<IOrderShippingNoticeService>;
    service = new OrderLifecycleRelayService(integrations, identifierMapping, notice);
  });

  it('writes the event to each non-origin participant and collects outcomes', async () => {
    identifierMapping.getExternalIds.mockResolvedValue([
      mapping(origin, 'allegro-1'),
      mapping('ps-conn', 'ps-7'),
    ]);
    const adapter = { write: jest.fn().mockResolvedValue({ outcome: 'applied' }) };
    integrations.getCapabilityAdapter.mockResolvedValue(adapter);

    const result = await service.relay({
      internalOrderId: 'ol_order_1',
      originConnectionId: origin,
      event: { type: 'cancelled', reason: 'buyer-cancel' },
    });

    expect(integrations.getCapabilityAdapter).toHaveBeenCalledTimes(1);
    expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith('ps-conn', 'OrderProcessorManager');
    expect(adapter.write).toHaveBeenCalledWith({
      type: 'cancelled',
      externalOrderId: 'ps-7',
      reason: 'buyer-cancel',
    });
    expect(result.targets).toEqual([
      { connectionId: 'ps-conn', outcome: 'applied', detail: undefined },
    ]);
  });

  it('maps a dispatched event with tracking + carrier through to the participant', async () => {
    identifierMapping.getExternalIds.mockResolvedValue([mapping('ps-conn', 'ps-7')]);
    const adapter = { write: jest.fn().mockResolvedValue({ outcome: 'applied' }) };
    integrations.getCapabilityAdapter.mockResolvedValue(adapter);

    await service.relay({
      internalOrderId: 'ol_order_1',
      originConnectionId: origin,
      event: { type: 'dispatched', trackingNumber: 'TRK1', carrier: { platformType: 'inpost' } },
    });

    expect(adapter.write).toHaveBeenCalledWith({
      type: 'dispatched',
      externalOrderId: 'ps-7',
      trackingNumber: 'TRK1',
      carrier: { platformType: 'inpost' },
    });
  });

  it('excludes the origin participant (self-echo suppression)', async () => {
    identifierMapping.getExternalIds.mockResolvedValue([mapping(origin, 'allegro-1')]);

    const result = await service.relay({
      internalOrderId: 'ol_order_1',
      originConnectionId: origin,
      event: { type: 'cancelled' },
    });

    expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
    expect(result.targets).toEqual([]);
  });

  it('reports unsupported when the participant does not implement OrderStatusWriteback', async () => {
    identifierMapping.getExternalIds.mockResolvedValue([mapping('ps-conn', 'ps-7')]);
    integrations.getCapabilityAdapter.mockResolvedValue({ createOrder: jest.fn() });

    const result = await service.relay({
      internalOrderId: 'ol_order_1',
      originConnectionId: origin,
      event: { type: 'cancelled' },
    });

    // STRUCTURAL — nothing to retry (#1947).
    expect(result.targets[0]).toMatchObject({
      connectionId: 'ps-conn',
      outcome: 'unsupported',
      unsupportedReason: 'no-capability',
    });
  });

  it('reports unsupported when the participant adapter cannot be resolved', async () => {
    identifierMapping.getExternalIds.mockResolvedValue([mapping('ps-conn', 'ps-7')]);
    integrations.getCapabilityAdapter.mockRejectedValue(new Error('no adapter'));

    const result = await service.relay({
      internalOrderId: 'ol_order_1',
      originConnectionId: origin,
      event: { type: 'cancelled' },
    });

    // TRANSIENT — the same call may succeed after a re-auth (#1947).
    expect(result.targets[0]).toMatchObject({
      connectionId: 'ps-conn',
      outcome: 'unsupported',
      unsupportedReason: 'adapter-unresolved',
    });
  });

  it('reports rejected and continues to the next participant when a write throws', async () => {
    identifierMapping.getExternalIds.mockResolvedValue([
      mapping('ps-a', 'a'),
      mapping('ps-b', 'b'),
    ]);
    integrations.getCapabilityAdapter
      .mockResolvedValueOnce({ write: jest.fn().mockRejectedValue(new Error('boom')) })
      .mockResolvedValueOnce({ write: jest.fn().mockResolvedValue({ outcome: 'applied' }) });

    const result = await service.relay({
      internalOrderId: 'ol_order_1',
      originConnectionId: origin,
      event: { type: 'cancelled' },
    });

    expect(result.targets).toEqual([
      { connectionId: 'ps-a', outcome: 'rejected', detail: 'boom', adapterThrew: true },
      { connectionId: 'ps-b', outcome: 'applied', detail: undefined },
    ]);
  });

  it('should report adapterThrew when an adapter returns a transient rejection (C-28)', async () => {
    identifierMapping.getExternalIds.mockResolvedValue([mapping('ps-conn', 'ps-7')]);
    integrations.getCapabilityAdapter.mockResolvedValue({
      write: jest.fn().mockResolvedValue({ outcome: 'rejected', detail: 'timeout', transient: true }),
    });

    const result = await service.relay({
      internalOrderId: 'ol_order_1',
      originConnectionId: origin,
      event: { type: 'cancelled' },
    });

    expect(result.targets[0]).toMatchObject({ outcome: 'rejected', adapterThrew: true });
  });

  it('surfaces a rejected outcome returned by the adapter (e.g. already shipped)', async () => {
    identifierMapping.getExternalIds.mockResolvedValue([mapping('ps-conn', 'ps-7')]);
    integrations.getCapabilityAdapter.mockResolvedValue({
      write: jest.fn().mockResolvedValue({ outcome: 'rejected', detail: 'order already shipped' }),
    });

    const result = await service.relay({
      internalOrderId: 'ol_order_1',
      originConnectionId: origin,
      event: { type: 'cancelled' },
    });

    expect(result.targets[0]).toEqual({
      connectionId: 'ps-conn',
      outcome: 'rejected',
      detail: 'order already shipped',
    });
  });

  it('returns no targets when the order has only the origin participant', async () => {
    identifierMapping.getExternalIds.mockResolvedValue([mapping(origin, 'allegro-1')]);

    const result = await service.relay({
      internalOrderId: 'ol_order_1',
      originConnectionId: origin,
      event: { type: 'cancelled' },
    });

    expect(result.targets).toEqual([]);
  });

  it('resolves a source-role participant (OrderSource) when it is not an OrderProcessorManager (#1159)', async () => {
    identifierMapping.getExternalIds.mockResolvedValue([mapping('allegro-dest', 'cf-9')]);
    const adapter = { write: jest.fn().mockResolvedValue({ outcome: 'applied' }) };
    integrations.getCapabilityAdapter.mockImplementation((_conn: string, capability: string) =>
      capability === 'OrderSource'
        ? Promise.resolve(adapter)
        : Promise.reject(new CapabilityNotSupportedException('allegro.publicapi.v1', capability))
    );

    const result = await service.relay({
      internalOrderId: 'ol_order_1',
      originConnectionId: origin,
      event: { type: 'cancelled', reason: 'buyer-cancel' },
    });

    // Destination tried first, then the source role — guard-dispatched, no platform branching.
    expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith('allegro-dest', 'OrderProcessorManager');
    expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith('allegro-dest', 'OrderSource');
    expect(adapter.write).toHaveBeenCalledWith({
      type: 'cancelled',
      externalOrderId: 'cf-9',
      reason: 'buyer-cancel',
    });
    expect(result.targets).toEqual([
      { connectionId: 'allegro-dest', outcome: 'applied', detail: undefined },
    ]);
  });

  it('surfaces a connection-level resolution failure as "adapter unresolved" without trying further roles (#1159)', async () => {
    identifierMapping.getExternalIds.mockResolvedValue([mapping('ps-conn', 'ps-7')]);
    // A non-capability error (e.g. connection disabled) must not be swallowed as a
    // capability mismatch — it short-circuits the role loop and surfaces.
    integrations.getCapabilityAdapter.mockRejectedValue(new Error('connection disabled'));

    const result = await service.relay({
      internalOrderId: 'ol_order_1',
      originConnectionId: origin,
      event: { type: 'cancelled' },
    });

    expect(integrations.getCapabilityAdapter).toHaveBeenCalledTimes(1);
    expect(result.targets[0]).toEqual({
      connectionId: 'ps-conn',
      outcome: 'unsupported',
      detail: 'adapter unresolved',
      // TRANSIENT (#1947) — a caller keying durable state on the outcome must be
      // able to tell this apart from a structural capability gap, or it records
      // a delivery that never happened.
      unsupportedReason: 'adapter-unresolved',
    });
  });

  // #2286 — the runtime half of the exhaustiveness guard. The relay's default
  // arm THROWS (unlike the adapters', which degrade to `unsupported`): a member
  // core itself cannot map is an in-tree defect, and the pre-#2286 ternary
  // stamped `type: 'cancelled'` onto anything that was not `dispatched` — i.e.
  // it would have pushed a cancellation to every participant of the order.
  describe('unknown member (never-default, #2286)', () => {
    it('throws and writes to no participant, rather than relaying it as a cancellation', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([
        mapping(origin, 'allegro-1'),
        mapping('ps-conn', 'ps-7'),
      ]);
      const adapter = { write: jest.fn().mockResolvedValue({ outcome: 'applied' }) };
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await expect(
        service.relay({
          internalOrderId: 'ol_order_1',
          originConnectionId: origin,
          event: { type: 'amended' } as unknown as OrderLifecycleRelayInput['event'],
        })
      ).rejects.toThrow(/Unhandled union member.*amended/);

      expect(adapter.write).not.toHaveBeenCalled();
    });
  });

  // #3526 — `delivered` and `in-progress` join the union, and a bare adapter
  // decline is defaulted to `unsupportedReason: 'no-capability'`.
  describe('delivered / in-progress (#3526)', () => {
    it('maps a delivered event with its instant through to the participant', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([mapping('ps-conn', 'ps-7')]);
      const adapter = { write: jest.fn().mockResolvedValue({ outcome: 'applied' }) };
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);
      const deliveredAt = new Date('2026-09-04T10:00:00Z');

      await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: origin,
        event: { type: 'delivered', deliveredAt },
      });

      expect(adapter.write).toHaveBeenCalledWith({
        type: 'delivered',
        externalOrderId: 'ps-7',
        deliveredAt,
      });
    });

    it('maps an in-progress event through to the participant', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([mapping('ps-conn', 'ps-7')]);
      const adapter = { write: jest.fn().mockResolvedValue({ outcome: 'applied' }) };
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: origin,
        event: { type: 'in-progress' },
      });

      expect(adapter.write).toHaveBeenCalledWith({
        type: 'in-progress',
        externalOrderId: 'ps-7',
      });
    });

    // The product decision this epic states plainly: "a platform that cannot
    // show a state declines it as no-capability; that is never an error."
    it('defaults a BARE adapter decline to unsupportedReason: no-capability', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([mapping('ps-conn', 'ps-7')]);
      integrations.getCapabilityAdapter.mockResolvedValue({
        // No `unsupportedReason` — this is what an in-tree adapter's own
        // `default:` arm (or an explicit per-event decline) actually returns;
        // that field belongs to the RELAY's vocabulary, never the adapter's.
        write: jest.fn().mockResolvedValue({ outcome: 'unsupported', detail: 'no such status' }),
      });

      const result = await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: origin,
        event: { type: 'delivered' },
      });

      expect(result.targets[0]).toEqual({
        connectionId: 'ps-conn',
        outcome: 'unsupported',
        detail: 'no such status',
        unsupportedReason: 'no-capability',
      });
    });

    it('never defaults a reason onto an applied or rejected outcome', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([
        mapping('ps-a', 'a'),
        mapping('ps-b', 'b'),
      ]);
      integrations.getCapabilityAdapter
        .mockResolvedValueOnce({ write: jest.fn().mockResolvedValue({ outcome: 'applied' }) })
        .mockResolvedValueOnce({
          write: jest.fn().mockResolvedValue({ outcome: 'rejected', detail: 'no' }),
        });

      const result = await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: origin,
        event: { type: 'in-progress' },
      });

      for (const target of result.targets) {
        expect(target).not.toHaveProperty('unsupportedReason');
      }
    });
  });

  // #2401 — author exclusion. Each case asserts the TARGET LIST, not a call count:
  // a count can pass while the wrong participant was excluded.
  describe('authoredByConnectionId (#2401)', () => {
    it('excludes the event author from the targets', async () => {
      // The author must be a participant AND distinct from the origin, or the
      // assertion would pass with the new field ignored entirely.
      identifierMapping.getExternalIds.mockResolvedValue([
        mapping(origin, 'allegro-1'),
        mapping('threepl-conn', '3pl-9'),
        mapping('ps-conn', 'ps-7'),
      ]);
      const adapter = { write: jest.fn().mockResolvedValue({ outcome: 'applied' }) };
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      const result = await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: origin,
        authoredByConnectionId: 'threepl-conn',
        event: { type: 'dispatched' },
      });

      expect(result.targets.map((t) => t.connectionId)).toEqual(['ps-conn']);
    });

    it('reproduces the origin-only exclusion set exactly when absent', async () => {
      const participants = [
        mapping(origin, 'allegro-1'),
        mapping('threepl-conn', '3pl-9'),
        mapping('ps-conn', 'ps-7'),
      ];
      identifierMapping.getExternalIds.mockResolvedValue(participants);
      const adapter = { write: jest.fn().mockResolvedValue({ outcome: 'applied' }) };
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      const result = await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: origin,
        event: { type: 'dispatched' },
      });

      expect(result.targets.map((t) => t.connectionId)).toEqual(['threepl-conn', 'ps-conn']);
    });

    it('collapses to one exclusion when the author IS the origin', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([
        mapping(origin, 'allegro-1'),
        mapping('ps-conn', 'ps-7'),
      ]);
      const adapter = { write: jest.fn().mockResolvedValue({ outcome: 'applied' }) };
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      const result = await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: origin,
        authoredByConnectionId: origin,
        event: { type: 'dispatched' },
      });

      expect(result.targets.map((t) => t.connectionId)).toEqual(['ps-conn']);
    });
  });

  describe('operator sentinel origin and onlyConnectionIds (#3540)', () => {
    it('includes the SOURCE when the origin is the operator sentinel, which names no participant', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([
        mapping(origin, 'allegro-1'),
        mapping('ps-conn', 'ps-7'),
      ]);
      const adapter = { write: jest.fn().mockResolvedValue({ outcome: 'applied' }) };
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      const result = await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: 'openlinker:operator',
        event: { type: 'cancelled', reason: 'fraud' },
      });

      expect(result.targets.map((t) => t.connectionId)).toEqual([origin, 'ps-conn']);
    });

    it('narrows the fan-out to the named connections only', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([
        mapping(origin, 'allegro-1'),
        mapping('ps-conn', 'ps-7'),
      ]);
      const adapter = { write: jest.fn().mockResolvedValue({ outcome: 'applied' }) };
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      const result = await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: 'openlinker:operator',
        onlyConnectionIds: [origin],
        event: { type: 'cancelled' },
      });

      expect(result.targets.map((t) => t.connectionId)).toEqual([origin]);
      expect(adapter.write).toHaveBeenCalledTimes(1);
    });

    it('still honours the exclusions when a connection is both named and excluded', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([mapping(origin, 'allegro-1')]);

      const result = await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: origin,
        onlyConnectionIds: [origin],
        event: { type: 'cancelled' },
      });

      expect(result.targets).toEqual([]);
    });

    it('echoes the adapter scope so a stock-only cancel is not read as a channel cancel', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([mapping('erli-conn', 'e-1')]);
      const adapter = {
        write: jest.fn().mockResolvedValue({ outcome: 'applied', scope: 'stock-only' }),
      };
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      const result = await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: 'openlinker:operator',
        event: { type: 'cancelled' },
      });

      expect(result.targets[0].scope).toBe('stock-only');
    });
  });

  describe('shipping notice recording (#4384)', () => {
    beforeEach(() => {
      identifierMapping.getExternalIds.mockResolvedValue([mapping('ps-conn', 'ps-7')]);
      integrations.getCapabilityAdapter.mockResolvedValue({
        write: jest.fn().mockResolvedValue({ outcome: 'applied' }),
      });
    });

    it('should mark pending then record results for a dispatched event with the flag', async () => {
      await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: origin,
        recordShippingNotice: true,
        event: { type: 'dispatched' },
      });

      expect(notice.markPending).toHaveBeenCalledWith('ol_order_1', ['ps-conn']);
      expect(notice.recordResults).toHaveBeenCalledWith(
        'ol_order_1',
        [expect.objectContaining({ connectionId: 'ps-conn', outcome: 'applied' })],
        { withoutTracking: true }
      );
    });

    it('should not flag the notice as without tracking when it carried a number (#4465)', async () => {
      await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: origin,
        recordShippingNotice: true,
        event: { type: 'dispatched', trackingNumber: 'WB-1' },
      });

      expect(notice.recordResults).toHaveBeenCalledWith('ol_order_1', expect.any(Array), {
        withoutTracking: false,
      });
    });

    it('should record nothing without the flag', async () => {
      await service.relay({
        internalOrderId: 'ol_order_1',
        originConnectionId: origin,
        event: { type: 'dispatched' },
      });
      expect(notice.markPending).not.toHaveBeenCalled();
      expect(notice.recordResults).not.toHaveBeenCalled();
    });

    it.each([{ type: 'cancelled' as const }, { type: 'delivered' as const }, { type: 'in-progress' as const }])(
      'should record nothing for a $type event even with the flag',
      async (event) => {
        await service.relay({
          internalOrderId: 'ol_order_1',
          originConnectionId: origin,
          recordShippingNotice: true,
          event,
        });
        expect(notice.markPending).not.toHaveBeenCalled();
        expect(notice.recordResults).not.toHaveBeenCalled();
      }
    );
  });
});
