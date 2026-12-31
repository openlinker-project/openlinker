/**
 * InPost Von Halsky Scheduler Tasks - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/scheduler/__tests__
 */
import { connectionFixture } from '../../../__tests__/vonhalsky-test.helper';
import { buildVonHalskySchedulerTasks } from '../vonhalsky-scheduler-tasks';

describe('buildVonHalskySchedulerTasks', () => {
  const [task, events, readback, status, ...others] = buildVonHalskySchedulerTasks();

  it('should link offers of connections that have OfferManager on', () => {
    expect(others).toEqual([]);
    expect(task).toMatchObject({
      platformType: 'inpost-vonhalsky',
      requiredCapability: 'OfferManager',
      jobType: 'marketplace.offers.sync',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_OFFERS_SYNC_SCHEDULER_ENABLED',
    });
    expect(task.enabledDefault).toBeUndefined();
  });

  it('should start a new scan on every tick', () => {
    const payload = task.generatePayload(connectionFixture());
    expect(payload).toEqual({ schemaVersion: 1, limit: 30, cursor: null, feedType: 'offers' });
    expect(task.generateIdempotencyKey(connectionFixture(), '2026-12-29-10-30')).toBe(
      'marketplace:connection-1:offers:sync:2026-12-29-10-30',
    );
  });

  it('should read the offer events every five minutes from the saved cursor', () => {
    expect(events).toMatchObject({
      platformType: 'inpost-vonhalsky',
      requiredCapability: 'OfferManager',
      jobType: 'marketplace.offers.sync',
      cronExpression: '*/5 * * * *',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_OFFER_EVENTS_SCHEDULER_ENABLED',
    });
    expect(events.enabledDefault).toBeUndefined();
    expect(events.generatePayload(connectionFixture())).toEqual({
      schemaVersion: 1,
      limit: 30,
      cursor: null,
      cursorKey: 'inpost.offers.lastEventId',
      feedType: 'events',
    });
    expect(events.generateIdempotencyKey(connectionFixture(), '2026-12-29-10-30')).toBe(
      'marketplace:connection-1:offers:events:2026-12-29-10-30',
    );
  });

  it('should read pending stock writes back every two minutes', () => {
    expect(readback).toMatchObject({
      platformType: 'inpost-vonhalsky',
      requiredCapability: 'OfferManager',
      jobType: 'marketplace.offerQuantity.reconcile',
      cronExpression: '*/2 * * * *',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_STOCK_READBACK_SCHEDULER_ENABLED',
    });
    expect(readback.generatePayload(connectionFixture())).toEqual({ schemaVersion: 1, limit: 200 });
  });

  it('should refresh the offer status every hour with its own cursor', () => {
    expect(status).toMatchObject({
      platformType: 'inpost-vonhalsky',
      requiredCapability: 'OfferManager',
      jobType: 'marketplace.offer.statusSync',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_OFFER_STATUS_SYNC_SCHEDULER_ENABLED',
    });
    expect(status.generatePayload(connectionFixture())).toEqual({
      schemaVersion: 1,
      limit: 100,
      cursorKey: 'inpost-vonhalsky.offerStatus.scanOffset',
    });
  });

  it('should give each task its own job key', () => {
    const keys = buildVonHalskySchedulerTasks().map((each) =>
      each.generateIdempotencyKey(connectionFixture(), '2026-12-29-10-30'),
    );
    expect(new Set(keys).size).toBe(keys.length);
  });
});
