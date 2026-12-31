/**
 * InPost Von Halsky Return Scheduler Tasks - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/scheduler/__tests__
 */
import { resolveCursorCatalogueEntry } from '@openlinker/core/sync';

import { connectionFixture } from '../../../__tests__/vonhalsky-test.helper';
import {
  buildVonHalskyReturnSchedulerTasks,
  VONHALSKY_REFUND_CURSOR_KEY,
  VONHALSKY_RETURN_CURSOR_KEY,
  VONHALSKY_RETURN_SCAN_CURSOR_KEY,
} from '../vonhalsky-return-scheduler-tasks';

describe('buildVonHalskyReturnSchedulerTasks', () => {
  const tasks = buildVonHalskyReturnSchedulerTasks();

  // Accepting a return and retrying a payment move money, so no task may lead to them.
  it('should only plan jobs that read', () => {
    expect(tasks.map((task) => task.jobType)).toEqual([
      'marketplace.returns.poll',
      'marketplace.returns.statusSync',
      'marketplace.refunds.poll',
    ]);
  });

  it('should be on by default for connections that have OrderSource on', () => {
    for (const task of tasks) {
      expect(task).toMatchObject({
        platformType: 'inpost-vonhalsky',
        requiredCapability: 'OrderSource',
      });
      expect(task.enabledDefault).toBeUndefined();
    }
  });

  it('should give each task its own position', () => {
    const keys = tasks.map(
      (task) => (task.generatePayload(connectionFixture()) as { cursorKey: string }).cursorKey,
    );
    expect(keys).toEqual([
      VONHALSKY_RETURN_CURSOR_KEY,
      VONHALSKY_RETURN_SCAN_CURSOR_KEY,
      VONHALSKY_REFUND_CURSOR_KEY,
    ]);
  });

  it('should read the return events every 2 minutes, 30 orders at a time', () => {
    expect(tasks[0].cronExpression).toBe('1-59/2 * * * *');
    expect(tasks[0].generatePayload(connectionFixture())).toMatchObject({ limit: 30 });
  });

  it('should use cursor keys that the sync progress page can explain', () => {
    expect(resolveCursorCatalogueEntry(VONHALSKY_RETURN_CURSOR_KEY)?.writerJobType).toBe(
      'marketplace.returns.poll',
    );
    expect(resolveCursorCatalogueEntry(VONHALSKY_RETURN_SCAN_CURSOR_KEY)?.writerJobType).toBe(
      'marketplace.returns.statusSync',
    );
    expect(resolveCursorCatalogueEntry(VONHALSKY_REFUND_CURSOR_KEY)?.writerJobType).toBe(
      'marketplace.refunds.poll',
    );
  });
});
