/**
 * InPost Von Halsky Order Scheduler Tasks - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/scheduler/__tests__
 */
import { resolveCursorCatalogueEntry } from '@openlinker/core/sync';

import { connectionFixture } from '../../../__tests__/vonhalsky-test.helper';
import { VONHALSKY_PLATFORM_TYPE } from '../../../vonhalsky.constants';
import {
  buildVonHalskyOrderSchedulerTasks,
  VONHALSKY_ORDER_CURSOR_KEY,
} from '../vonhalsky-order-scheduler-tasks';

describe('buildVonHalskyOrderSchedulerTasks', () => {
  const [task, ...others] = buildVonHalskyOrderSchedulerTasks();

  it('should poll the orders of connections that have OrderSource on', () => {
    expect(others).toEqual([]);
    expect(task).toMatchObject({
      platformType: 'inpost-vonhalsky',
      requiredCapability: 'OrderSource',
      jobType: 'marketplace.orders.poll',
      cronExpression: '*/5 * * * *',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_ORDERS_POLL_SCHEDULER_ENABLED',
    });
    expect(task.enabledDefault).toBeUndefined();
    expect(task.generatePayload(connectionFixture())).toEqual({
      schemaVersion: 1,
      limit: 90,
      cursorKey: VONHALSKY_ORDER_CURSOR_KEY,
    });
  });

  it('should use a cursor key that the sync progress page can explain', () => {
    expect(resolveCursorCatalogueEntry(VONHALSKY_ORDER_CURSOR_KEY)?.writerJobType).toBe(
      'marketplace.orders.poll',
    );
    expect(VONHALSKY_ORDER_CURSOR_KEY.split('.')[0]).toBe(VONHALSKY_PLATFORM_TYPE.split('-')[0]);
  });
});
