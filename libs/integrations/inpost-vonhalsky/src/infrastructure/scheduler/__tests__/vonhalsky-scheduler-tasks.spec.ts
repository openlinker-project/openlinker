/**
 * InPost Von Halsky Scheduler Tasks - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/scheduler/__tests__
 */
import { connectionFixture } from '../../../__tests__/vonhalsky-test.helper';
import { buildVonHalskySchedulerTasks } from '../vonhalsky-scheduler-tasks';

describe('buildVonHalskySchedulerTasks', () => {
  const [task, ...others] = buildVonHalskySchedulerTasks();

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
});
