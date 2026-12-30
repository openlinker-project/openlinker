/**
 * ShipmentDispatchNotificationService — unit tests (#837 / #1168)
 *
 * Since #1168 the cross-system "shipped + tracking" propagation runs through the
 * single role-agnostic `OrderStatusWriteback` lifecycle relay. These tests mock
 * `IOrderLifecycleRelayService` and assert: the relay is driven once with the
 * carrier connection as origin + the dispatched event; the per-target relay
 * outcomes are re-labelled back into the `{source, destinations}` contract by
 * connection id; and the advance-gate (advance iff source ∈ {ok, absent}) is
 * preserved.
 *
 * @module libs/core/src/shipping/application/services
 */
import { Logger } from '@openlinker/shared/logging';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import type {
  IOrderLifecycleRelayService,
  IOrderRecordService,
  OrderLifecycleRelayResult,
  OrderRecord,
} from '@openlinker/core/orders';

import { Shipment } from '../../domain/entities/shipment.entity';
import type { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import { ShipmentDispatchNotificationService } from './shipment-dispatch-notification.service';

const SOURCE = 'conn-allegro';
const INPOST = 'conn-inpost';
const PS = 'conn-ps';

function makeShipment(overrides: Partial<Shipment> = {}): Shipment {
  return new Shipment(
    overrides.id ?? 'ol_shipment_1',
    overrides.orderId ?? 'ol_order_1',
    overrides.connectionId ?? INPOST,
    overrides.shippingMethod ?? 'paczkomat',
    overrides.status ?? 'generated',
    overrides.providerShipmentId ?? 'prov-1',
    overrides.paczkomatId ?? 'POZ08A',
    // `=== undefined`, not `??`: an explicit `null` is the #1947 case (the
    // carrier has not minted the waybill yet) and must not be masked by the
    // default.
    overrides.trackingNumber === undefined ? '6800000001' : overrides.trackingNumber,
    overrides.labelPdfRef ?? 'shipx:label:1',
    overrides.dispatchedAt ?? null,
    overrides.deliveredAt ?? null,
    overrides.cancelledAt ?? null,
    overrides.failedAt ?? null,
    overrides.errorMessage ?? null,
    overrides.createdAt ?? new Date('2026-05-27T10:00:00.000Z'),
    overrides.updatedAt ?? new Date('2026-05-27T10:00:00.000Z'),
    overrides.sourceDeliveryMethodId ?? 'allegro-method',
    overrides.carrier ?? null,
    overrides.deliveryIntent ?? null,
    overrides.providerCode ?? null,
    overrides.waybillRelayedAt ?? null,
    overrides.direction ?? 'outbound',
    overrides.reservationConsumedAt ?? null,
    overrides.fulfillmentWorkId ?? null,
    // #2073 waybill-relay failure history — none by default.
    overrides.waybillRelayFailure ?? null,
    // #3506 delivered-relay bookkeeping — nothing owed by default.
    overrides.deliveredRelay ?? { relayedAt: null, failureCount: 0, lastFailureAt: null },
    null,
    null,
    null,
    null,
    overrides.labelReason ?? null,
    overrides.replacesShipmentId ?? null,
    overrides.supersededAt ?? null,
  );
}

function makeRecord(partial: Partial<OrderRecord> = {}): OrderRecord {
  // The service reads `sourceConnectionId` to re-label relay targets and
  // `shippingNotice` to skip a channel already told at label time (#4465).
  return {
    sourceConnectionId: SOURCE,
    syncStatus: [{ destinationConnectionId: PS, status: 'synced', externalOrderId: 'ps-100' }],
    shippingNotice: {},
    ...partial,
  } as OrderRecord;
}

/** A label-time notice written after `makeShipment()`'s default creation instant. */
const TOLD_AT = '2026-05-27T10:05:00.000Z';

describe('ShipmentDispatchNotificationService', () => {
  let shipments: jest.Mocked<ShipmentRepositoryPort>;
  let integrations: jest.Mocked<IIntegrationsService>;
  let orderRecords: jest.Mocked<IOrderRecordService>;
  let relay: jest.Mocked<IOrderLifecycleRelayService>;
  let identifierMapping: jest.Mocked<IIdentifierMappingService>;
  let service: ShipmentDispatchNotificationService;
  let parcelContext: { getForOrders: jest.Mock };
  let projection: { recompute: jest.Mock; announceShippedWithoutTracking: jest.Mock };

  function relayResult(...targets: OrderLifecycleRelayResult['targets']): OrderLifecycleRelayResult {
    return { targets };
  }

  beforeEach(() => {
    shipments = {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      countByView: jest.fn(),
      listConnectionIds: jest.fn(),
      findByIds: jest.fn(),
      findById: jest.fn(),
      findByOrderId: jest.fn(),
      findActiveByOrderId: jest.fn(),
      findByProviderShipmentId: jest.fn(),
      findBranchOneByOrderAndConnection: jest.fn(),
      update: jest.fn(),
      claimWaybillRelay: jest.fn(),
      releaseWaybillRelay: jest.fn(),
      giveUpWaybillRelay: jest.fn(),
      reopenGivenUpWaybillRelay: jest.fn().mockResolvedValue(false),
      clearWaybillRelayFailures: jest.fn(),
      listDispatchedAwaitingReservationConsume: jest.fn(),
      claimReservationConsume: jest.fn(),
      claimFulfillmentWorkLink: jest.fn(),
      findByOrderIds: jest.fn(),
      findByFulfillmentWorkIds: jest.fn(),
      findDeliveredRelayPending: jest.fn(),
      markDeliveredRelayed: jest.fn(),
      recordDeliveredRelayFailure: jest.fn(),
    };
    orderRecords = {
      persistOrder: jest.fn(),
      markSentToChosenShop: jest.fn(),
      wasSentToChosenShop: jest.fn(),
      updateSyncStatus: jest.fn(),
      persistIncomingSnapshot: jest.fn(),
      getOrderRecord: jest.fn().mockResolvedValue(makeRecord()),
      findMany: jest.fn(),
      findByIds: jest.fn(),
      findInternalIdsByOrderNumber: jest.fn(),
      updateFulfillmentState: jest.fn(),
      markItemResolutionFailure: jest.fn(),
      getFailedSyncValueSummary: jest.fn(),
      markCancelled: jest.fn(),
      recordEarlyCancellationSignal: jest.fn(),
      markSalesDocumentBlock: jest.fn(),
      markFulfillmentBlock: jest.fn(),
      markDestinationRoutingBlock: jest.fn(),
      markFulfillmentRoutingSkip: jest.fn(),
      listOrderIdsByFulfillmentBlockReasons: jest.fn(),
      listOrderIdsHeldForVariant: jest.fn(),
      markPacked: jest.fn(),
      markBuyerNoteRead: jest.fn(),
      setGiftOrder: jest.fn(),
      clearPacked: jest.fn(),
      applyOrderEdit: jest.fn(),
      recordAmendment: jest.fn(),
      getActivityByConnection: jest.fn(),
      getEarliestOrderDateByConnection: jest.fn(),
      getSalesAndChannelAnalytics: jest.fn(),
      getHourlySalesTrend: jest.fn(),
      getOrderPipelineSummary: jest.fn(),
      getTopProducts: jest.fn(),
      findDispatchDeadlineCandidates: jest.fn(),
      countOrdersWithOmsAttention: jest.fn(),
      markOmsAttention: jest.fn(),
      getTopProductVariantSales: jest.fn(),
      discoverSalesDocumentMarkets: jest.fn(),
      getDeliveryCountryFacts: jest.fn(),
      getCurrencyMismatchOrders: jest.fn(),
      getCurrencyMismatchOrdersByConnection: jest.fn(),
      getProductMatchingErrorOrders: jest.fn(),
      notifyOrderReceived: jest.fn(),
      notifyIngestionTransitions: jest.fn().mockResolvedValue(undefined),
      notifyDocumentIssued: jest.fn(),
      notifyShippedIfPending: jest.fn(),
      freezeLineExpansion: jest.fn(),
      countOpenOrdersByBundleVersion: jest.fn(),
      countOrdersForSkusSince: jest.fn(),
      listObservedSourcePaymentMethods: jest.fn(),
      fillUnknownPaymentMethodForKey: jest.fn(),
      getDisplayStatuses: jest.fn(),
      setUnreadBuyerMessages: jest.fn(),
    };

    integrations = {
      getAdapter: jest.fn().mockResolvedValue({ connection: {}, metadata: { platformType: 'inpost' } }),
      getCapabilityAdapter: jest.fn(),
      listCapabilityAdapters: jest.fn(),
      resolveAdapterMetadata: jest.fn(),
    } as unknown as jest.Mocked<IIntegrationsService>;

    // Default: source applied, destination applied.
    relay = {
      relay: jest.fn().mockResolvedValue(
        relayResult(
          { connectionId: SOURCE, outcome: 'applied' },
          { connectionId: PS, outcome: 'applied' },
        ),
      ),
    };

    identifierMapping = {
      getExternalIds: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<IIdentifierMappingService>;

    parcelContext = { getForOrders: jest.fn().mockResolvedValue(new Map()) };
    projection = { recompute: jest.fn(), announceShippedWithoutTracking: jest.fn() };
    service = new ShipmentDispatchNotificationService(
      shipments,
      integrations,
      orderRecords,
      relay,
      identifierMapping,
      parcelContext,
      projection,
    );
  });

  it('should refuse an operator while the order is held, and still record a carrier pickup (#4664)', async () => {
    shipments.findById.mockResolvedValue(makeShipment());
    parcelContext.getForOrders.mockImplementation((ids: string[]) =>
      Promise.resolve(new Map(ids.map((id) => [id, { stop: 'held', deliverBy: null }]))),
    );

    const refused = await service.notifyDispatched({ shipmentId: 'ship-1', byOperator: true });
    expect(refused).toMatchObject({ outcome: 'do-not-send', doNotSend: 'held' });
    expect(relay.relay).not.toHaveBeenCalled();
    expect(shipments.update).not.toHaveBeenCalled();

    expect((await service.notifyDispatched({ shipmentId: 'ship-1' })).outcome).toBe('notified');
  });

  it('should return shipment-not-found when the shipment does not exist', async () => {
    shipments.findById.mockResolvedValue(null);
    const result = await service.notifyDispatched({ shipmentId: 'missing' });
    expect(result.outcome).toBe('shipment-not-found');
    expect(relay.relay).not.toHaveBeenCalled();
  });

  it('should skip an inbound shipment without relaying, even when it is otherwise notifiable', async () => {
    // The shipment is `generated` and carries a waybill — i.e. it clears every
    // OTHER gate — so a pass here proves the direction check, not the status one.
    shipments.findById.mockResolvedValue(makeShipment({ direction: 'return' }));

    const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(result.outcome).toBe('skipped-inbound');
    expect(relay.relay).not.toHaveBeenCalled();
    expect(shipments.update).not.toHaveBeenCalled();
  });

  it('should skip (status-gate) when the shipment is not generated — relay not called', async () => {
    shipments.findById.mockResolvedValue(makeShipment({ status: 'dispatched' }));
    const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });
    expect(result.outcome).toBe('skipped-not-generated');
    expect(relay.relay).not.toHaveBeenCalled();
    expect(shipments.update).not.toHaveBeenCalled();
  });

  it('should relay the dispatched event once with the carrier connection as origin', async () => {
    shipments.findById.mockResolvedValue(makeShipment());

    await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(relay.relay).toHaveBeenCalledTimes(1);
    expect(relay.relay).toHaveBeenCalledWith({
      internalOrderId: 'ol_order_1',
      originConnectionId: INPOST, // the carrier connection — never an order participant
      event: {
        type: 'dispatched',
        trackingNumber: '6800000001',
        carrier: { platformType: 'inpost' },
      },
      recordShippingNotice: true, // the operator-dispatch path leaves a shipping notice (#4384)
    });
  });

  it('should carry the shipment carrier-of-record next to the platformType (#4496)', async () => {
    shipments.findById.mockResolvedValue(makeShipment({ carrier: 'ups' }));

    await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(relay.relay).toHaveBeenCalledWith(
      expect.objectContaining({
        event: {
          type: 'dispatched',
          trackingNumber: '6800000001',
          carrier: { platformType: 'inpost', carrier: 'ups' },
        },
      }),
    );
  });

  it('should re-label relay targets into {source, destinations} and advance on source applied', async () => {
    shipments.findById.mockResolvedValue(makeShipment());

    const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(result).toMatchObject({
      outcome: 'notified',
      source: 'ok',
      destinations: [{ connectionId: PS, status: 'ok' }],
    });
    expect(shipments.update).toHaveBeenCalledWith(
      'ol_shipment_1',
      expect.objectContaining({ status: 'dispatched', dispatchedAt: expect.any(Date) }),
    );
  });

  it('should NOT advance to dispatched when the source target is rejected (retriable)', async () => {
    shipments.findById.mockResolvedValue(makeShipment());
    relay.relay.mockResolvedValue(
      relayResult(
        { connectionId: SOURCE, outcome: 'rejected', detail: 'Allegro 422' },
        { connectionId: PS, outcome: 'applied' },
      ),
    );

    const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(result.source).toBe('failed');
    expect(shipments.update).not.toHaveBeenCalled(); // stays generated → retriable
    expect(result.destinations).toEqual([{ connectionId: PS, status: 'ok' }]);
  });

  it('should advance when there is no source target (absent)', async () => {
    shipments.findById.mockResolvedValue(makeShipment());
    relay.relay.mockResolvedValue(relayResult({ connectionId: PS, outcome: 'applied' }));

    const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(result.source).toBe('absent');
    expect(shipments.update).toHaveBeenCalledWith(
      'ol_shipment_1',
      expect.objectContaining({ status: 'dispatched' }),
    );
  });

  it('should map a source `unsupported`/no-capability outcome to absent and still advance', async () => {
    shipments.findById.mockResolvedValue(makeShipment());
    relay.relay.mockResolvedValue(
      relayResult({
        connectionId: SOURCE,
        outcome: 'unsupported',
        unsupportedReason: 'no-capability',
        detail: 'no order-writeback capability',
      }),
    );

    const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(result.source).toBe('absent');
    expect(shipments.update).toHaveBeenCalledWith(
      'ol_shipment_1',
      expect.objectContaining({ status: 'dispatched' }),
    );
  });

  it('should NOT advance when the source adapter could not be resolved (transient, #1947)', async () => {
    // A source mid-re-auth reports `unsupported`, but for a TRANSIENT reason.
    // Advancing here would close the at-most-once gate forever on a source that
    // was merely briefly unreachable — the silent-loss shape #1947 fixes.
    shipments.findById.mockResolvedValue(makeShipment());
    relay.relay.mockResolvedValue(
      relayResult({
        connectionId: SOURCE,
        outcome: 'unsupported',
        unsupportedReason: 'adapter-unresolved',
        detail: 'adapter unresolved',
      }),
    );

    const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(result.source).toBe('failed');
    expect(shipments.update).not.toHaveBeenCalled();
  });

  it('should warn when the dispatch relays with no waybill (#1947)', async () => {
    // ShipX mints the waybill at confirmation, so a promptly-dispatched shipment
    // legitimately has none — but it used to be entirely invisible, which is how
    // the defect survived.
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    shipments.findById.mockResolvedValue(makeShipment({ trackingNumber: null }));

    await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('carries NO'));
    expect(relay.relay).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({ trackingNumber: undefined }),
      }),
    );
    warn.mockRestore();
  });

  it('should map a destination `unsupported`/`rejected` outcome without blocking the dispatch advance', async () => {
    const PS2 = 'conn-ps-2';
    shipments.findById.mockResolvedValue(makeShipment());
    relay.relay.mockResolvedValue(
      relayResult(
        { connectionId: SOURCE, outcome: 'applied' },
        { connectionId: PS, outcome: 'unsupported' },
        { connectionId: PS2, outcome: 'rejected', detail: 'PS2 500' },
      ),
    );

    const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(result.source).toBe('ok');
    expect(result.destinations).toEqual([
      { connectionId: PS, status: 'unsupported' },
      { connectionId: PS2, status: 'failed' },
    ]);
    // Source applied → still advances despite the per-destination failures.
    expect(shipments.update).toHaveBeenCalledWith(
      'ol_shipment_1',
      expect.objectContaining({ status: 'dispatched' }),
    );
  });

  it('should degrade carrier hint to undefined when adapter metadata resolution fails', async () => {
    shipments.findById.mockResolvedValue(makeShipment());
    (integrations.getAdapter as jest.Mock).mockRejectedValue(new Error('connection gone'));

    await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(relay.relay).toHaveBeenCalledWith(
      expect.objectContaining({
        event: { type: 'dispatched', trackingNumber: '6800000001', carrier: undefined },
      }),
    );
  });

  it('should NOT advance when the relay throws catastrophically (retriable, not silently dispatched)', async () => {
    shipments.findById.mockResolvedValue(makeShipment());
    relay.relay.mockRejectedValue(new Error('identifier resolution boom'));

    const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    // A relay throw is a source `failed`, NOT `absent` — the shipment stays
    // `generated` so the operator/retry can re-drive rather than skipping
    // notification permanently past the at-most-once gate.
    expect(result.source).toBe('failed');
    expect(result.destinations).toEqual([]);
    expect(shipments.update).not.toHaveBeenCalled();
  });

  describe('the parcel left but the source could not be told (#4661)', () => {
    beforeEach(() => {
      shipments.findById.mockResolvedValue(makeShipment());
      relay.relay.mockResolvedValue(
        relayResult({ connectionId: SOURCE, outcome: 'unsupported', unsupportedReason: 'adapter-unresolved' }),
      );
    });

    it.each([{ byOperator: true as const }, { moment: 'on-handover' as const }])(
      'should mark it dispatched and record the notice as owed: %j',
      async (how) => {
        const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1', ...how });

        expect(result).toMatchObject({ outcome: 'notified', source: 'failed', noticeOwed: true });
        expect(shipments.update).toHaveBeenCalledWith(
          'ol_shipment_1',
          expect.objectContaining({ status: 'dispatched' }),
        );
        expect(shipments.releaseWaybillRelay).toHaveBeenCalledWith(
          'ol_shipment_1',
          expect.objectContaining({ reason: 'adapter-unresolved', connectionId: SOURCE }),
        );
      },
    );

    it('should name no connection when the relay itself threw', async () => {
      relay.relay.mockRejectedValue(new Error('boom'));

      await service.notifyDispatched({ shipmentId: 'ol_shipment_1', byOperator: true });

      expect(shipments.releaseWaybillRelay).toHaveBeenCalledWith(
        'ol_shipment_1',
        expect.objectContaining({ reason: 'threw', connectionId: null }),
      );
    });
  });

  it('should refresh the order rollup once the parcel is dispatched', async () => {
    shipments.findById.mockResolvedValue(makeShipment());
    relay.relay.mockResolvedValue(relayResult({ connectionId: SOURCE, outcome: 'applied' }));

    await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(projection.recompute).toHaveBeenCalledWith('ol_order_1');
  });

  describe('label-time moment (#4465)', () => {
    /** The order's participants plus the carrier, with each channel's chosen moment. */
    function givenParticipants(moments: Record<string, 'on-label' | 'on-handover' | 'unreadable'>): void {
      identifierMapping.getExternalIds.mockResolvedValue(
        [...Object.keys(moments), INPOST].map((connectionId) => ({
          externalId: `ext-${connectionId}`,
          platformType: 'x',
          connectionId,
          entityType: 'Order',
        })) as never,
      );
      integrations.getAdapter.mockImplementation((connectionId: string) => {
        const moment = moments[connectionId];
        if (moment === 'unreadable') {
          return Promise.reject(new Error('connection disabled'));
        }
        return Promise.resolve({
          connection: { config: moment ? { shipping: { trackingNoticeMoment: moment } } : {} },
          metadata: { platformType: 'inpost' },
        } as never);
      });
    }

    it('should tell only the on-label channels and keep the shipment generated for the rest', async () => {
      givenParticipants({ [SOURCE]: 'on-label', [PS]: 'on-handover' });
      shipments.findById.mockResolvedValue(makeShipment());
      relay.relay.mockResolvedValue(relayResult({ connectionId: SOURCE, outcome: 'applied' }));

      const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1', moment: 'on-label' });

      expect(relay.relay).toHaveBeenCalledWith(
        expect.objectContaining({ onlyConnectionIds: [SOURCE] }),
      );
      expect(result).toMatchObject({ outcome: 'notified', source: 'ok' });
      // PS waits for the handover, so the `generated` gate must stay open.
      expect(shipments.update).not.toHaveBeenCalled();
    });

    it('should skip without relaying when no channel chose on-label', async () => {
      givenParticipants({ [SOURCE]: 'on-handover', [PS]: 'on-handover' });
      shipments.findById.mockResolvedValue(makeShipment());

      const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1', moment: 'on-label' });

      expect(result).toEqual({
        shipmentId: 'ol_shipment_1',
        outcome: 'skipped-awaiting-handover',
        source: 'absent',
        destinations: [],
      });
      expect(relay.relay).not.toHaveBeenCalled();
      expect(shipments.update).not.toHaveBeenCalled();
    });

    it('should treat a channel whose config cannot be read as on-handover', async () => {
      givenParticipants({ [SOURCE]: 'unreadable', [PS]: 'on-handover' });
      shipments.findById.mockResolvedValue(makeShipment());

      const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1', moment: 'on-label' });

      expect(result.outcome).toBe('skipped-awaiting-handover');
      expect(relay.relay).not.toHaveBeenCalled();
    });

    it('should advance to dispatched when every channel chose on-label', async () => {
      givenParticipants({ [SOURCE]: 'on-label', [PS]: 'on-label' });
      shipments.findById.mockResolvedValue(makeShipment());

      const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1', moment: 'on-label' });

      expect(relay.relay).toHaveBeenCalledWith(
        expect.objectContaining({ onlyConnectionIds: [SOURCE, PS] }),
      );
      expect(result).toMatchObject({ outcome: 'notified', source: 'ok' });
      expect(shipments.update).toHaveBeenCalledWith(
        'ol_shipment_1',
        expect.objectContaining({ status: 'dispatched' }),
      );
    });

    it('should keep the shipment generated when only a destination is on-label and the source waits', async () => {
      givenParticipants({ [SOURCE]: 'on-handover', [PS]: 'on-label' });
      shipments.findById.mockResolvedValue(makeShipment());
      relay.relay.mockResolvedValue(relayResult({ connectionId: PS, outcome: 'applied' }));

      const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1', moment: 'on-label' });

      // The untold source reads as `absent`, which alone would advance the row.
      expect(result).toMatchObject({ outcome: 'notified', source: 'absent' });
      expect(shipments.update).not.toHaveBeenCalled();
    });

    it('should tell every channel on the handover moment, whatever they chose', async () => {
      givenParticipants({ [SOURCE]: 'on-label', [PS]: 'on-handover' });
      shipments.findById.mockResolvedValue(makeShipment());

      await service.notifyDispatched({ shipmentId: 'ol_shipment_1', moment: 'on-handover' });

      expect(relay.relay.mock.calls[0][0]).not.toHaveProperty('onlyConnectionIds');
      expect(shipments.update).toHaveBeenCalledWith(
        'ol_shipment_1',
        expect.objectContaining({ status: 'dispatched' }),
      );
    });

    it('should not tell an on-label channel again at handover once its notice was ok', async () => {
      // Amazon-shaped source: it refuses a second confirmShipment, so a repeat
      // would keep the row generated and re-send to everyone on every poll.
      givenParticipants({ [SOURCE]: 'on-label', [PS]: 'on-handover' });
      shipments.findById.mockResolvedValue(makeShipment());
      orderRecords.getOrderRecord.mockResolvedValue(
        makeRecord({ shippingNotice: { [SOURCE]: { state: 'ok', at: TOLD_AT } } }),
      );
      relay.relay.mockResolvedValue(relayResult({ connectionId: PS, outcome: 'applied' }));

      const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1', moment: 'on-handover' });

      expect(relay.relay).toHaveBeenCalledWith(expect.objectContaining({ onlyConnectionIds: [PS] }));
      expect(result).toMatchObject({ outcome: 'notified', source: 'absent' });
      expect(shipments.update).toHaveBeenCalledWith(
        'ol_shipment_1',
        expect.objectContaining({ status: 'dispatched' }),
      );
    });

    it('should tell an on-label channel again at handover when its notice had no tracking number and one exists now', async () => {
      givenParticipants({ [SOURCE]: 'on-label', [PS]: 'on-handover' });
      shipments.findById.mockResolvedValue(makeShipment({ trackingNumber: '6800000001' }));
      orderRecords.getOrderRecord.mockResolvedValue(
        makeRecord({ shippingNotice: { [SOURCE]: { state: 'ok', at: TOLD_AT, withoutTracking: true } } }),
      );

      await service.notifyDispatched({ shipmentId: 'ol_shipment_1', moment: 'on-handover' });

      expect(relay.relay.mock.calls[0][0]).not.toHaveProperty('onlyConnectionIds');
    });

    it('should tell an on-label channel again at handover when its ok notice is older than the shipment', async () => {
      // The notice is kept per order: an entry left by an earlier shipment of
      // the same order says nothing about this one.
      givenParticipants({ [SOURCE]: 'on-label', [PS]: 'on-handover' });
      shipments.findById.mockResolvedValue(makeShipment());
      orderRecords.getOrderRecord.mockResolvedValue(
        makeRecord({ shippingNotice: { [SOURCE]: { state: 'ok', at: '2026-05-26T10:00:00.000Z' } } }),
      );

      await service.notifyDispatched({ shipmentId: 'ol_shipment_1', moment: 'on-handover' });

      expect(relay.relay.mock.calls[0][0]).not.toHaveProperty('onlyConnectionIds');
    });

    it('should tell an on-label channel again at handover when its label-time notice was rejected', async () => {
      givenParticipants({ [SOURCE]: 'on-label', [PS]: 'on-handover' });
      shipments.findById.mockResolvedValue(makeShipment());
      orderRecords.getOrderRecord.mockResolvedValue(
        makeRecord({ shippingNotice: { [SOURCE]: { state: 'rejected', at: TOLD_AT } } }),
      );

      await service.notifyDispatched({ shipmentId: 'ol_shipment_1', moment: 'on-handover' });

      expect(relay.relay.mock.calls[0][0]).not.toHaveProperty('onlyConnectionIds');
    });

    it('should advance without telling anyone when every channel was already told at label time', async () => {
      givenParticipants({ [SOURCE]: 'on-label', [PS]: 'on-label' });
      shipments.findById.mockResolvedValue(makeShipment());
      orderRecords.getOrderRecord.mockResolvedValue(
        makeRecord({
          shippingNotice: { [SOURCE]: { state: 'ok', at: TOLD_AT }, [PS]: { state: 'ok', at: TOLD_AT } },
        }),
      );
      relay.relay.mockResolvedValue(relayResult());

      const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1', moment: 'on-handover' });

      expect(relay.relay).toHaveBeenCalledWith(expect.objectContaining({ onlyConnectionIds: [] }));
      expect(result).toMatchObject({ outcome: 'notified', source: 'absent' });
      expect(shipments.update).toHaveBeenCalledWith(
        'ol_shipment_1',
        expect.objectContaining({ status: 'dispatched' }),
      );
    });
  });

  it('should mark a second parcel dispatched without telling the order participants (#4467)', async () => {
    shipments.findById.mockResolvedValue(
      makeShipment({ status: 'generated', labelReason: 'second-parcel' }),
    );

    const result = await service.notifyDispatched({ shipmentId: 'ol_shipment_1' });

    expect(relay.relay).not.toHaveBeenCalled();
    expect(shipments.update).toHaveBeenCalledWith(
      'ol_shipment_1',
      expect.objectContaining({ status: 'dispatched' }),
    );
    expect(result).toMatchObject({ outcome: 'notified', source: 'absent', destinations: [] });
  });
});
