/**
 * InPost Von Halsky Parcel Scheduler Tasks - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/scheduler/__tests__
 */
import { resolveCursorCatalogueEntry } from '@openlinker/core/sync';

import { connectionFixture } from '../../../__tests__/vonhalsky-test.helper';
import { buildVonHalskyParcelSchedulerTasks } from '../vonhalsky-parcel-scheduler-tasks';

describe('buildVonHalskyParcelSchedulerTasks', () => {
  const [task, ...others] = buildVonHalskyParcelSchedulerTasks();

  it('should read orders back for connections that have OrderSource on', () => {
    expect(others).toEqual([]);
    expect(task).toMatchObject({
      platformType: 'inpost-vonhalsky',
      requiredCapability: 'OrderSource',
      jobType: 'marketplace.sourceFulfillment.statusSync',
      cronExpression: '*/15 * * * *',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_PARCEL_CHECK_SCHEDULER_ENABLED',
    });
    expect(task.enabledDefault).toBeUndefined();
  });

  it('should use a cursor key that the sync progress page can explain', () => {
    const { cursorKey } = task.generatePayload(connectionFixture()) as { cursorKey: string };
    expect(resolveCursorCatalogueEntry(cursorKey)?.writerJobType).toBe(task.jobType);
  });
});
