/**
 * Fulfilment Parcel Closure Notifier — unit specs (#3525, #3506)
 *
 * Covers the notifier's own contract: it records a `'shipped'` progress event,
 * then hands the resulting `dispatch` intent to the shared shipment-first
 * router (`IFulfillmentWorkDispatchRouterService`) — and NEVER throws, the
 * property `BenchParcelService.verifyUnit` and
 * `FulfillmentWorkController.applyAction` both depend on without a try/catch
 * of their own.
 *
 * Which relay path a work takes (shipment-grain vs work-grain) is the
 * router's decision since #3506 and is pinned by
 * `fulfillment-work-dispatch-router.service.spec.ts`, not re-asserted here.
 *
 * @module apps/api/src/fulfillment/application/services/__tests__
 */
import type {
  IFulfillmentProgressService,
  IFulfillmentWorklistService,
} from '@openlinker/core/fulfillment';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { IFulfillmentWorkDispatchRouterService } from '@openlinker/core/shipping';
import type { JobEnqueuePort } from '@openlinker/core/sync';

import { FulfillmentParcelClosureNotifierService } from '../fulfillment-parcel-closure-notifier.service';

const WORK_ID = 'ol_fulfillmentwork_1';
const ORDER_ID = 'ol_order_1';
const CONNECTION_ID = '11111111-1111-1111-1111-111111111111';
const CLOSED_AT = new Date('2026-09-04T10:00:00Z');

function harness(options: {
  progress?: jest.Mock;
  routeDispatch?: jest.Mock;
  /** The holder's `Connection.config`; defaults to one with no auto-dispatch at all. */
  holderConfig?: Record<string, unknown>;
  getAdapter?: jest.Mock;
  enqueueJob?: jest.Mock;
  /** The work's holder; `null` for a work nobody was assigned. */
  assignedConnectionId?: string | null;
}) {
  const integrations = {
    getAdapter:
      options.getAdapter ??
      jest.fn().mockResolvedValue({ connection: { config: options.holderConfig ?? {} } }),
  } as unknown as jest.Mocked<IIntegrationsService>;
  const worklist = {
    get: jest.fn().mockResolvedValue({
      id: WORK_ID,
      orderId: ORDER_ID,
      assignedConnectionId:
        options.assignedConnectionId === undefined ? CONNECTION_ID : options.assignedConnectionId,
    }),
  } as unknown as jest.Mocked<IFulfillmentWorklistService>;
  const jobEnqueue = {
    enqueueJob: options.enqueueJob ?? jest.fn().mockResolvedValue({ isExisting: false }),
  } as unknown as jest.Mocked<JobEnqueuePort>;

  const progress = {
    record:
      options.progress ??
      jest.fn().mockResolvedValue({
        status: 'recorded',
        intents: [{ kind: 'dispatch', workId: WORK_ID }],
      }),
  } as unknown as jest.Mocked<IFulfillmentProgressService>;

  const router = {
    routeDispatch: options.routeDispatch ?? jest.fn().mockResolvedValue({ status: 'relayed' }),
  } as unknown as jest.Mocked<IFulfillmentWorkDispatchRouterService>;

  const service = new FulfillmentParcelClosureNotifierService(
    progress,
    router,
    integrations,
    worklist,
    jobEnqueue
  );
  const warn = jest
    .spyOn((service as unknown as { logger: { warn: jest.Mock } }).logger, 'warn')
    .mockImplementation(() => undefined);
  jest
    .spyOn((service as unknown as { logger: { error: jest.Mock } }).logger, 'error')
    .mockImplementation(() => undefined);

  return { service, progress, router, warn, integrations, jobEnqueue };
}

const close = (service: FulfillmentParcelClosureNotifierService, closedAt = CLOSED_AT) =>
  service.notifyParcelClosed({ workId: WORK_ID, connectionId: CONNECTION_ID, closedAt });

describe('FulfillmentParcelClosureNotifierService (#3525)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should record a `shipped` event keyed by the closing instant when a parcel closes, never `closed`', async () => {
    const { service, progress } = harness({});

    await close(service);

    expect(progress.record).toHaveBeenCalledWith({
      kind: 'shipped',
      workId: WORK_ID,
      connectionId: CONNECTION_ID,
      idempotencyKey: `parcel-closed:${WORK_ID}:${String(CLOSED_AT.getTime())}`,
      occurredAt: CLOSED_AT,
    });
  });

  it('should hand the reported `dispatch` intent to the shipment-first router when the record reports one', async () => {
    const { service, router } = harness({});

    await close(service);

    expect(router.routeDispatch).toHaveBeenCalledWith(WORK_ID);
    expect(router.routeDispatch).toHaveBeenCalledTimes(1);
  });

  it('should ignore an intent that is not `dispatch` when the record reports one', async () => {
    const { service, router } = harness({
      progress: jest.fn().mockResolvedValue({
        status: 'recorded',
        intents: [{ kind: 'reroute', workId: WORK_ID }],
      }),
    });

    await close(service);

    expect(router.routeDispatch).not.toHaveBeenCalled();
  });

  it('should mint a DIFFERENT key when a work is reopened and reclosed, so the second close is not deduplicated away', async () => {
    const { service, progress } = harness({});

    await close(service);
    await close(service, new Date('2026-09-04T11:30:00Z'));

    const keys = progress.record.mock.calls.map((call) => call[0].idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });

  it('should not route when the progress outcome is `duplicate`', async () => {
    const { service, router } = harness({
      progress: jest.fn().mockResolvedValue({ status: 'duplicate' }),
    });

    await close(service);

    expect(router.routeDispatch).not.toHaveBeenCalled();
  });

  it('should not route when the progress outcome is `unknown-work`', async () => {
    const { service, router } = harness({
      progress: jest.fn().mockResolvedValue({ status: 'unknown-work', workId: WORK_ID }),
    });

    await close(service);

    expect(router.routeDispatch).not.toHaveBeenCalled();
  });

  it('should never throw when the progress record itself throws', async () => {
    const { service } = harness({
      progress: jest.fn().mockRejectedValue(new Error('db unavailable')),
    });

    await expect(close(service)).resolves.toBeUndefined();
  });

  it('should never throw when the router itself throws', async () => {
    const { service } = harness({
      routeDispatch: jest.fn().mockRejectedValue(new Error('claim read exploded')),
    });

    await expect(close(service)).resolves.toBeUndefined();
  });

  it.each([
    [{ status: 'released', reason: 'adapter-unresolved' }],
    [{ status: 'shipment-failed', shipmentId: 'ol_shipment_1', reason: 'source=failed' }],
  ])(
    'should leave a %o outcome for the reconcile sweep without retrying it itself',
    async (outcome) => {
      const routeDispatch = jest.fn().mockResolvedValue(outcome);
      const { service, warn } = harness({ routeDispatch });

      await close(service);

      // Called exactly once — no synchronous retry loop; the slot is open, so
      // `fulfillment.work.relaySweep` owns the retry.
      expect(routeDispatch).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls.some((call) => String(call[0]).includes('relaySweep'))).toBe(true);
    }
  );

  it.each([
    [{ status: 'via-shipment', shipmentId: 'ol_shipment_1' }],
    [{ status: 'relayed' }],
    [{ status: 'already-relayed' }],
  ])('should stay quiet when the route outcome is the steady state %o', async (outcome) => {
    const { service, warn } = harness({ routeDispatch: jest.fn().mockResolvedValue(outcome) });

    await close(service);

    expect(warn).not.toHaveBeenCalled();
  });

  describe('auto-dispatch on close (#2729, D1)', () => {
    const onClose = { autoDispatch: { enabled: true, trigger: 'on-parcel-closed' } };

    it('should enqueue the label job when the holder chose on-parcel-closed', async () => {
      const { service, jobEnqueue } = harness({ holderConfig: onClose });

      await close(service);

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith({
        jobType: 'fulfillment.work.autoDispatch',
        connectionId: CONNECTION_ID,
        payload: { schemaVersion: 1, workId: WORK_ID, orderId: ORDER_ID },
        // The accept producer's key: the two producers can never both land a job.
        idempotencyKey: `fulfillment:autoDispatch:${WORK_ID}`,
      });
    });

    it.each([
      ['no autoDispatch configured', {}],
      ['auto-dispatch off', { autoDispatch: { enabled: false, trigger: 'on-parcel-closed' } }],
      ['the default trigger', { autoDispatch: { enabled: true } }],
      ['on-accept', { autoDispatch: { enabled: true, trigger: 'on-accept' } }],
    ])('should NOT enqueue on close when the holder has %s', async (_label, holderConfig) => {
      const { service, jobEnqueue } = harness({ holderConfig });

      await close(service);

      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should still try on a duplicate close, so a replay can heal a failed enqueue', async () => {
      const { service, jobEnqueue } = harness({
        holderConfig: onClose,
        progress: jest.fn().mockResolvedValue({ status: 'duplicate' }),
      });

      await close(service);

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledTimes(1);
    });

    it('should not enqueue for work the progress record does not know', async () => {
      const { service, jobEnqueue } = harness({
        holderConfig: onClose,
        progress: jest.fn().mockResolvedValue({ status: 'unknown-work', workId: WORK_ID }),
      });

      await close(service);

      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should never throw, and still route the dispatch, when the enqueue fails', async () => {
      const { service, router } = harness({
        holderConfig: onClose,
        enqueueJob: jest.fn().mockRejectedValue(new Error('queue down')),
      });

      await expect(close(service)).resolves.toBeUndefined();

      expect(router.routeDispatch).toHaveBeenCalledWith(WORK_ID);
    });

    it('should never throw when the holder connection cannot be resolved', async () => {
      const { service, jobEnqueue, router } = harness({
        getAdapter: jest.fn().mockRejectedValue(new Error('connection disabled')),
      });

      await expect(close(service)).resolves.toBeUndefined();

      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
      expect(router.routeDispatch).toHaveBeenCalledWith(WORK_ID);
    });
  });
});

describe('FulfillmentParcelClosureNotifierService.relayRecordedClose (#3961)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should route a close core already recorded, without recording it again', async () => {
    const { service, progress, router } = harness({});

    await service.relayRecordedClose(WORK_ID);

    expect(progress.record).not.toHaveBeenCalled();
    expect(router.routeDispatch).toHaveBeenCalledWith(WORK_ID);
  });

  it('should never throw when the route fails, leaving the relay sweep to retry', async () => {
    const { service } = harness({ routeDispatch: jest.fn().mockRejectedValue(new Error('down')) });

    await expect(service.relayRecordedClose(WORK_ID)).resolves.toBeUndefined();
  });

  describe('auto-dispatch for a box that closed without a scan (#4657)', () => {
    const onClose = { autoDispatch: { enabled: true, trigger: 'on-parcel-closed' } };

    it('should enqueue the label job under the key the scan-driven close uses', async () => {
      const { service, jobEnqueue, integrations } = harness({ holderConfig: onClose });

      await service.relayRecordedClose(WORK_ID);

      expect(integrations.getAdapter).toHaveBeenCalledWith(CONNECTION_ID);
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledTimes(1);
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith({
        jobType: 'fulfillment.work.autoDispatch',
        connectionId: CONNECTION_ID,
        payload: { schemaVersion: 1, workId: WORK_ID, orderId: ORDER_ID },
        idempotencyKey: `fulfillment:autoDispatch:${WORK_ID}`,
      });
    });

    it.each([
      ['on-accept', { autoDispatch: { enabled: true, trigger: 'on-accept' } }],
      ['automatic labels off', { autoDispatch: { enabled: false, trigger: 'on-parcel-closed' } }],
    ])('should enqueue nothing when the holder has %s', async (_label, holderConfig) => {
      const { service, jobEnqueue } = harness({ holderConfig });

      await service.relayRecordedClose(WORK_ID);

      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should enqueue nothing for a work with no holder, and still tell the channel', async () => {
      const { service, jobEnqueue, router } = harness({
        holderConfig: onClose,
        assignedConnectionId: null,
      });

      await service.relayRecordedClose(WORK_ID);

      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
      expect(router.routeDispatch).toHaveBeenCalledWith(WORK_ID);
    });

    it('should still tell the channel when the enqueue fails', async () => {
      const { service, router } = harness({
        holderConfig: onClose,
        enqueueJob: jest.fn().mockRejectedValue(new Error('queue down')),
      });

      await expect(service.relayRecordedClose(WORK_ID)).resolves.toBeUndefined();

      expect(router.routeDispatch).toHaveBeenCalledWith(WORK_ID);
    });
  });
});
