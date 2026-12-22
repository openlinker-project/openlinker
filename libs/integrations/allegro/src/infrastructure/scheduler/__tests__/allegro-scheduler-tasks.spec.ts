/**
 * Allegro Scheduler Tasks — Unit Spec
 *
 * Covers `buildAllegroSchedulerTasks`: enable-gate semantics for each of
 * the eight tasks, payload shape, idempotency key, and the
 * `masterCatalogConnectionId` lookup on the offers-sync payload.
 *
 * @module libs/integrations/allegro/src/infrastructure/scheduler/__tests__
 */
import type { ConfigService } from '@nestjs/config';
import { Connection } from '@openlinker/core/identifier-mapping';
import type { SchedulerTaskConfig } from '@openlinker/core/sync';
import { buildAllegroSchedulerTasks } from '../allegro-scheduler-tasks';

const makeConfig = (overrides: Record<string, string> = {}): jest.Mocked<ConfigService> => {
  const get = jest.fn((key: string, defaultValue?: unknown) => {
    if (key in overrides) return overrides[key];
    return defaultValue;
  });
  return { get } as unknown as jest.Mocked<ConfigService>;
};

const makeConnection = (overrides: Partial<{ config: Record<string, unknown> }> = {}): Connection =>
  new Connection(
    'conn-allegro-1',
    'allegro',
    'Test Allegro',
    'active',
    overrides.config ?? {},
    'cred-ref',
    new Date(),
    new Date(),
    undefined,
    ['OrderSource', 'OfferManager']
  );

describe('buildAllegroSchedulerTasks', () => {
  it.each([
    ['allegro-offers-sync', 'OfferManager'],
    ['allegro-offer-status-sync', 'OfferManager'],
    ['allegro-quantity-ack-reconcile', 'OfferManager'],
    ['allegro-shipment-status-sync', 'ShippingProviderManager'],
  ])('should gate %s on %s so a connection with it off gets no jobs (#4460)', (taskId, capability) => {
    const task = buildAllegroSchedulerTasks(makeConfig()).find((t) => t.taskId === taskId);
    expect(task?.requiredCapability).toBe(capability);
  });

  describe('enable gates', () => {
    it('should return the seven default-ON tasks by default (env-vars unset), returns tasks included since #4624', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      expect(tasks.map((t) => t.taskId)).toEqual([
        'allegro-orders-poll',
        'allegro-offers-sync',
        'allegro-offer-status-sync',
        'allegro-quantity-ack-reconcile',
        'allegro-shipment-status-sync',
        'allegro-returns-poll',
        'allegro-returns-status-sync',
      ]);
    });

    it('should omit orders-poll when OL_ALLEGRO_POLL_SCHEDULER_ENABLED=false', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_POLL_SCHEDULER_ENABLED: 'false' })
      );
      expect(tasks.map((t) => t.taskId)).toEqual([
        'allegro-offers-sync',
        'allegro-offer-status-sync',
        'allegro-quantity-ack-reconcile',
        'allegro-shipment-status-sync',
        'allegro-returns-poll',
        'allegro-returns-status-sync',
      ]);
    });

    it('should omit offers-sync when OL_ALLEGRO_OFFERS_SYNC_SCHEDULER_ENABLED=false', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_OFFERS_SYNC_SCHEDULER_ENABLED: 'false' })
      );
      expect(tasks.map((t) => t.taskId)).toEqual([
        'allegro-orders-poll',
        'allegro-offer-status-sync',
        'allegro-quantity-ack-reconcile',
        'allegro-shipment-status-sync',
        'allegro-returns-poll',
        'allegro-returns-status-sync',
      ]);
    });

    it('should omit offer-status-sync when OL_ALLEGRO_OFFER_STATUS_SYNC_SCHEDULER_ENABLED=false', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_OFFER_STATUS_SYNC_SCHEDULER_ENABLED: 'false' })
      );
      expect(tasks.map((t) => t.taskId)).toEqual([
        'allegro-orders-poll',
        'allegro-offers-sync',
        'allegro-quantity-ack-reconcile',
        'allegro-shipment-status-sync',
        'allegro-returns-poll',
        'allegro-returns-status-sync',
      ]);
    });

    it('should omit quantity-ack-reconcile when OL_ALLEGRO_QUANTITY_ACK_RECONCILE_SCHEDULER_ENABLED=false', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_QUANTITY_ACK_RECONCILE_SCHEDULER_ENABLED: 'false' })
      );
      expect(tasks.map((t) => t.taskId)).toEqual([
        'allegro-orders-poll',
        'allegro-offers-sync',
        'allegro-offer-status-sync',
        'allegro-shipment-status-sync',
        'allegro-returns-poll',
        'allegro-returns-status-sync',
      ]);
    });

    it('should omit shipment-status-sync when OL_ALLEGRO_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED=false', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED: 'false' })
      );
      expect(tasks.map((t) => t.taskId)).toEqual([
        'allegro-orders-poll',
        'allegro-offers-sync',
        'allegro-offer-status-sync',
        'allegro-quantity-ack-reconcile',
        'allegro-returns-poll',
        'allegro-returns-status-sync',
      ]);
    });

    it('should return an empty array when all env-vars are false', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({
          OL_ALLEGRO_POLL_SCHEDULER_ENABLED: 'false',
          OL_ALLEGRO_OFFERS_SYNC_SCHEDULER_ENABLED: 'false',
          OL_ALLEGRO_OFFER_STATUS_SYNC_SCHEDULER_ENABLED: 'false',
          OL_ALLEGRO_QUANTITY_ACK_RECONCILE_SCHEDULER_ENABLED: 'false',
          OL_ALLEGRO_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED: 'false',
          OL_ALLEGRO_RETURNS_POLL_SCHEDULER_ENABLED: 'false',
          OL_ALLEGRO_RETURNS_STATUS_SYNC_SCHEDULER_ENABLED: 'false',
        })
      );
      expect(tasks).toEqual([]);
    });
  });

  describe('orders-poll task', () => {
    const tasks = buildAllegroSchedulerTasks(makeConfig());
    const ordersPoll = tasks.find((t) => t.taskId === 'allegro-orders-poll');

    it('should target platformType=allegro and jobType=marketplace.orders.poll', () => {
      expect(ordersPoll?.platformType).toBe('allegro');
      expect(ordersPoll?.jobType).toBe('marketplace.orders.poll');
    });

    it('should emit a payload with the allegro orders cursor key and limit 100', () => {
      const connection = makeConnection();
      expect(ordersPoll?.generatePayload(connection)).toEqual({
        schemaVersion: 1,
        cursorKey: 'allegro.orders.lastEventId',
        limit: 100,
      });
    });

    it('should generate a per-connection, per-minute idempotency key', () => {
      const connection = makeConnection();
      const key = ordersPoll?.generateIdempotencyKey(connection, '2026-05-11-12-34');
      expect(key).toBe('marketplace:conn-allegro-1:orders:poll:2026-05-11-12-34');
    });

    it('should default to an every-minute cron (#2620)', () => {
      expect(ordersPoll?.cronExpression).toBe('*/1 * * * *');
    });

    it('should honour OL_ALLEGRO_POLL_INTERVAL_CRON override', () => {
      const tasks2 = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_POLL_INTERVAL_CRON: '*/2 * * * *' })
      );
      const orders = tasks2.find((t) => t.taskId === 'allegro-orders-poll');
      expect(orders?.cronExpression).toBe('*/2 * * * *');
    });
  });

  describe('offers-sync task', () => {
    it('should target platformType=allegro and jobType=marketplace.offers.sync', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const offersSync = tasks.find((t) => t.taskId === 'allegro-offers-sync');
      expect(offersSync?.platformType).toBe('allegro');
      expect(offersSync?.jobType).toBe('marketplace.offers.sync');
    });

    it('should default feedType to events and emit the events cursor key', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const offersSync = tasks.find((t) => t.taskId === 'allegro-offers-sync');
      const payload = offersSync?.generatePayload(makeConnection());
      expect(payload).toMatchObject({
        feedType: 'events',
        cursorKey: 'allegro.offers.lastEventId',
        limit: 100,
        cursor: null,
      });
    });

    it('should switch to feedType=offers without a cursor key when OL_ALLEGRO_OFFERS_SYNC_FEED_TYPE=offers', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_OFFERS_SYNC_FEED_TYPE: 'offers' })
      );
      const offersSync = tasks.find((t) => t.taskId === 'allegro-offers-sync');
      const payload = offersSync?.generatePayload(makeConnection());
      expect(payload).toMatchObject({ feedType: 'offers' });
      expect(payload?.cursorKey).toBeUndefined();
    });

    it('should fall back to limit=100 when OL_ALLEGRO_OFFERS_SYNC_PAGE_LIMIT is non-numeric', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_OFFERS_SYNC_PAGE_LIMIT: 'not-a-number' })
      );
      const offersSync = tasks.find((t) => t.taskId === 'allegro-offers-sync');
      const payload = offersSync?.generatePayload(makeConnection());
      expect(payload?.limit).toBe(100);
    });

    it('should propagate masterCatalogConnectionId from connection.config', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const offersSync = tasks.find((t) => t.taskId === 'allegro-offers-sync');
      const connection = makeConnection({
        config: { masterCatalogConnectionId: 'conn-prestashop-master' },
      });
      const payload = offersSync?.generatePayload(connection);
      expect(payload?.masterConnectionId).toBe('conn-prestashop-master');
    });

    it('should emit masterConnectionId=null when config.masterCatalogConnectionId is missing or not a string', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const offersSync = tasks.find((t) => t.taskId === 'allegro-offers-sync');
      expect(offersSync?.generatePayload(makeConnection())?.masterConnectionId).toBeNull();
      expect(
        offersSync?.generatePayload(makeConnection({ config: { masterCatalogConnectionId: 42 } }))
          ?.masterConnectionId
      ).toBeNull();
    });

    it('should generate a per-connection, per-minute idempotency key', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const offersSync = tasks.find((t) => t.taskId === 'allegro-offers-sync');
      expect(offersSync?.generateIdempotencyKey(makeConnection(), '2026-05-11-12-34')).toBe(
        'marketplace:conn-allegro-1:offers:sync:2026-05-11-12-34'
      );
    });
  });

  describe('offer-status-sync task', () => {
    it('should target platformType=allegro and jobType=marketplace.offer.statusSync', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const statusSync = tasks.find((t) => t.taskId === 'allegro-offer-status-sync');
      expect(statusSync?.platformType).toBe('allegro');
      expect(statusSync?.jobType).toBe('marketplace.offer.statusSync');
    });

    it('should default to an hourly cron and emit the scan-offset cursor key + limit 100', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const statusSync = tasks.find((t) => t.taskId === 'allegro-offer-status-sync');
      expect(statusSync?.cronExpression).toBe('0 * * * *');
      expect(statusSync?.generatePayload(makeConnection())).toEqual({
        schemaVersion: 1,
        limit: 100,
        cursorKey: 'allegro.offerStatus.scanOffset',
      });
    });

    it('should honour OL_ALLEGRO_OFFER_STATUS_SYNC_INTERVAL_CRON override', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_OFFER_STATUS_SYNC_INTERVAL_CRON: '*/15 * * * *' })
      );
      const statusSync = tasks.find((t) => t.taskId === 'allegro-offer-status-sync');
      expect(statusSync?.cronExpression).toBe('*/15 * * * *');
    });

    it('should fall back to limit=100 when OL_ALLEGRO_OFFER_STATUS_SYNC_PAGE_LIMIT is non-numeric', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_OFFER_STATUS_SYNC_PAGE_LIMIT: 'not-a-number' })
      );
      const statusSync = tasks.find((t) => t.taskId === 'allegro-offer-status-sync');
      expect(statusSync?.generatePayload(makeConnection())?.limit).toBe(100);
    });

    it('should generate a per-connection, per-minute idempotency key', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const statusSync = tasks.find((t) => t.taskId === 'allegro-offer-status-sync');
      expect(statusSync?.generateIdempotencyKey(makeConnection(), '2026-05-11-12-34')).toBe(
        'marketplace:conn-allegro-1:offer:status:sync:2026-05-11-12-34'
      );
    });
  });

  describe('quantity-ack-reconcile task (#2621)', () => {
    it('should target platformType=allegro and jobType=marketplace.offerQuantity.reconcile', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const reconcile = tasks.find((t) => t.taskId === 'allegro-quantity-ack-reconcile');
      expect(reconcile?.platformType).toBe('allegro');
      expect(reconcile?.jobType).toBe('marketplace.offerQuantity.reconcile');
    });

    it('should default to an every-2-minute cron and emit limit 200', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const reconcile = tasks.find((t) => t.taskId === 'allegro-quantity-ack-reconcile');
      expect(reconcile?.cronExpression).toBe('*/2 * * * *');
      expect(reconcile?.generatePayload(makeConnection())).toEqual({
        schemaVersion: 1,
        limit: 200,
      });
    });

    it('should honour OL_ALLEGRO_QUANTITY_ACK_RECONCILE_INTERVAL_CRON override', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_QUANTITY_ACK_RECONCILE_INTERVAL_CRON: '*/5 * * * *' })
      );
      const reconcile = tasks.find((t) => t.taskId === 'allegro-quantity-ack-reconcile');
      expect(reconcile?.cronExpression).toBe('*/5 * * * *');
    });

    it('should fall back to limit=200 when OL_ALLEGRO_QUANTITY_ACK_RECONCILE_PAGE_LIMIT is non-numeric', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_QUANTITY_ACK_RECONCILE_PAGE_LIMIT: 'not-a-number' })
      );
      const reconcile = tasks.find((t) => t.taskId === 'allegro-quantity-ack-reconcile');
      expect(reconcile?.generatePayload(makeConnection())?.limit).toBe(200);
    });

    it('should generate a per-connection, per-minute idempotency key', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const reconcile = tasks.find((t) => t.taskId === 'allegro-quantity-ack-reconcile');
      expect(reconcile?.generateIdempotencyKey(makeConnection(), '2026-05-11-12-34')).toBe(
        'marketplace:conn-allegro-1:offerQuantity:reconcile:2026-05-11-12-34'
      );
    });
  });

  describe('shipment-status-sync task (#838)', () => {
    it('should target platformType=allegro and jobType=marketplace.shipment.statusSync', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const shipSync = tasks.find((t) => t.taskId === 'allegro-shipment-status-sync');
      expect(shipSync?.platformType).toBe('allegro');
      expect(shipSync?.jobType).toBe('marketplace.shipment.statusSync');
    });

    it('should default to every-15-minute cron and emit the scan-offset cursor key + limit 50', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const shipSync = tasks.find((t) => t.taskId === 'allegro-shipment-status-sync');
      expect(shipSync?.cronExpression).toBe('0 */15 * * * *');
      expect(shipSync?.generatePayload(makeConnection())).toEqual({
        schemaVersion: 1,
        limit: 50,
        cursorKey: 'allegro.shipmentStatus.scanOffset',
      });
    });

    it('should honour OL_ALLEGRO_SHIPMENT_STATUS_SYNC_INTERVAL_CRON override', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_SHIPMENT_STATUS_SYNC_INTERVAL_CRON: '*/5 * * * *' })
      );
      const shipSync = tasks.find((t) => t.taskId === 'allegro-shipment-status-sync');
      expect(shipSync?.cronExpression).toBe('*/5 * * * *');
    });

    it('should fall back to limit=50 when OL_ALLEGRO_SHIPMENT_STATUS_SYNC_PAGE_LIMIT is non-numeric', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({ OL_ALLEGRO_SHIPMENT_STATUS_SYNC_PAGE_LIMIT: 'not-a-number' })
      );
      const shipSync = tasks.find((t) => t.taskId === 'allegro-shipment-status-sync');
      expect(shipSync?.generatePayload(makeConnection())?.limit).toBe(50);
    });

    it('should generate a per-connection, per-minute idempotency key', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig());
      const shipSync = tasks.find((t) => t.taskId === 'allegro-shipment-status-sync');
      expect(shipSync?.generateIdempotencyKey(makeConnection(), '2026-05-11-12-34')).toBe(
        'marketplace:conn-allegro-1:shipment:status:sync:2026-05-11-12-34'
      );
    });
  });

  describe('returns tasks (#2330)', () => {
    const enabled = {
      OL_ALLEGRO_RETURNS_POLL_SCHEDULER_ENABLED: 'true',
      OL_ALLEGRO_RETURNS_STATUS_SYNC_SCHEDULER_ENABLED: 'true',
    };

    it('should register both returns tasks by default (#4624)', () => {
      // Opt-in until the live run of 2026-12-21 ingested real buyer returns end
      // to end; the mockup and the receiving flow assume returns arrive.
      const taskIds = buildAllegroSchedulerTasks(makeConfig()).map((t) => t.taskId);
      expect(taskIds).toContain('allegro-returns-poll');
      expect(taskIds).toContain('allegro-returns-status-sync');
    });

    it('should register neither once the operator opts out', () => {
      const taskIds = buildAllegroSchedulerTasks(
        makeConfig({
          OL_ALLEGRO_RETURNS_POLL_SCHEDULER_ENABLED: 'false',
          OL_ALLEGRO_RETURNS_STATUS_SYNC_SCHEDULER_ENABLED: 'false',
        })
      ).map((t) => t.taskId);
      expect(taskIds).not.toContain('allegro-returns-poll');
      expect(taskIds).not.toContain('allegro-returns-status-sync');
    });

    it('should keep the per-tick env gate on both, so a re-disable works without a restart', () => {
      const tasks = buildAllegroSchedulerTasks(makeConfig(enabled));
      expect(tasks.find((t) => t.taskId === 'allegro-returns-poll')?.enabledEnvVar).toBe(
        'OL_ALLEGRO_RETURNS_POLL_SCHEDULER_ENABLED'
      );
      expect(tasks.find((t) => t.taskId === 'allegro-returns-status-sync')?.enabledEnvVar).toBe(
        'OL_ALLEGRO_RETURNS_STATUS_SYNC_SCHEDULER_ENABLED'
      );
    });

    it('should gate BOTH on OrderSource — never the advertised-without-dispatch name', () => {
      // `ReturnSourceReader` is in the manifest for host-side discovery only.
      // Naming it here would pass the manifest gate and then throw inside
      // `dispatchCapability`, aborting the whole scheduler listing.
      const tasks = buildAllegroSchedulerTasks(makeConfig(enabled));
      for (const taskId of ['allegro-returns-poll', 'allegro-returns-status-sync']) {
        expect(tasks.find((t) => t.taskId === taskId)?.requiredCapability).toBe('OrderSource');
      }
    });

    it('should emit the discovery payload with its own cursor namespace', () => {
      const poll = buildAllegroSchedulerTasks(makeConfig(enabled)).find(
        (t) => t.taskId === 'allegro-returns-poll'
      );
      expect(poll?.jobType).toBe('marketplace.returns.poll');
      expect(poll?.cronExpression).toBe('*/15 * * * *');
      expect(poll?.generatePayload(makeConnection())).toEqual({
        schemaVersion: 1,
        cursorKey: 'allegro.customerReturns.lastReturnId',
        limit: 100,
      });
      expect(poll?.generateIdempotencyKey(makeConnection(), '2026-05-11-12-34')).toBe(
        'marketplace:conn-allegro-1:returns:poll:2026-05-11-12-34'
      );
    });

    it('should emit the sweep payload with a DISTINCT cursor namespace and an age bound', () => {
      const sweep = buildAllegroSchedulerTasks(makeConfig(enabled)).find(
        (t) => t.taskId === 'allegro-returns-status-sync'
      );
      expect(sweep?.jobType).toBe('marketplace.returns.statusSync');
      expect(sweep?.cronExpression).toBe('0 * * * *');
      expect(sweep?.generatePayload(makeConnection())).toEqual({
        schemaVersion: 1,
        limit: 50,
        // Distinct from the poll's key: sharing one would let discovery and
        // lifecycle overwrite each other's position.
        cursorKey: 'allegro.customerReturns.scanOffset',
        lookbackDays: 90,
      });
      expect(sweep?.generateIdempotencyKey(makeConnection(), '2026-05-11-12-34')).toBe(
        'marketplace:conn-allegro-1:returns:status:sync:2026-05-11-12-34'
      );
    });

    it('should fall back to safe numerics when the env values are junk', () => {
      const tasks = buildAllegroSchedulerTasks(
        makeConfig({
          ...enabled,
          OL_ALLEGRO_RETURNS_POLL_PAGE_LIMIT: 'not-a-number',
          OL_ALLEGRO_RETURNS_STATUS_SYNC_PAGE_LIMIT: '-3',
          OL_ALLEGRO_RETURNS_STATUS_SYNC_LOOKBACK_DAYS: '0',
        })
      );
      const pollPayload = tasks
        .find((t) => t.taskId === 'allegro-returns-poll')
        ?.generatePayload(makeConnection()) as { limit: number };
      const sweepPayload = tasks
        .find((t) => t.taskId === 'allegro-returns-status-sync')
        ?.generatePayload(makeConnection()) as { limit: number; lookbackDays: number };

      expect(pollPayload.limit).toBe(100);
      expect(sweepPayload.limit).toBe(50);
      // Never 0 — an unbounded sweep is precisely what the age bound prevents.
      expect(sweepPayload.lookbackDays).toBe(90);
    });
  });

  describe('source fulfillment status sync task (ADR-012 amendment)', () => {
    const enabled = { OL_ALLEGRO_SOURCE_FULFILLMENT_STATUS_SYNC_SCHEDULER_ENABLED: 'true' };
    const find = (config: Record<string, string>): SchedulerTaskConfig | undefined =>
      buildAllegroSchedulerTasks(makeConfig(config)).find(
        (t) => t.taskId === 'allegro-source-fulfillment-status-sync'
      );

    it('should NOT register by default - two Allegro requests per order is opt-in load', () => {
      expect(find({})).toBeUndefined();
    });

    it('should register once opted in, gated on OrderSource and default-off at the tick too', () => {
      const task = find(enabled);
      expect(task?.platformType).toBe('allegro');
      expect(task?.requiredCapability).toBe('OrderSource');
      expect(task?.jobType).toBe('marketplace.sourceFulfillment.statusSync');
      expect(task?.cronExpression).toBe('*/15 * * * *');
      expect(task?.enabledEnvVar).toBe('OL_ALLEGRO_SOURCE_FULFILLMENT_STATUS_SYNC_SCHEDULER_ENABLED');
      // The scheduler re-reads the env var each tick with THIS default, so it
      // must agree with the registration gate above.
      expect(task?.enabledDefault).toBe(false);
    });

    it('should page with its own scan-offset cursor key and key every tick', () => {
      const task = find(enabled);
      expect(task?.generatePayload(makeConnection())).toEqual({
        schemaVersion: 1,
        limit: 50,
        cursorKey: 'allegro.sourceFulfillmentStatus.scanOffset',
        updatedSinceDays: 30,
      });
      expect(task?.generateIdempotencyKey(makeConnection(), '2026-10-26-10-15')).toBe(
        'marketplace:conn-allegro-1:source:fulfillment:status:sync:2026-10-26-10-15'
      );
    });

    it('should honour the cron and page-limit overrides and reject a junk page limit', () => {
      const custom = find({
        ...enabled,
        OL_ALLEGRO_SOURCE_FULFILLMENT_STATUS_SYNC_INTERVAL_CRON: '0 * * * *',
        OL_ALLEGRO_SOURCE_FULFILLMENT_STATUS_SYNC_PAGE_LIMIT: '20',
      });
      expect(custom?.cronExpression).toBe('0 * * * *');
      expect((custom?.generatePayload(makeConnection()) as { limit: number }).limit).toBe(20);

      const junk = find({
        ...enabled,
        OL_ALLEGRO_SOURCE_FULFILLMENT_STATUS_SYNC_PAGE_LIMIT: 'nope',
      });
      expect((junk?.generatePayload(makeConnection()) as { limit: number }).limit).toBe(50);
    });
  });
});
