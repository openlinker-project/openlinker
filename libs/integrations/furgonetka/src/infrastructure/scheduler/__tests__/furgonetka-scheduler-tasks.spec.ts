/**
 * Furgonetka scheduler tasks - the shipment status poll registration.
 */
import { buildFurgonetkaSchedulerTasks } from '../furgonetka-scheduler-tasks';

describe('buildFurgonetkaSchedulerTasks', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('should register the shipment status poll every 30 minutes for capable connections', () => {
    const [task] = buildFurgonetkaSchedulerTasks();
    expect(task).toMatchObject({
      taskId: 'furgonetka-shipment-status-sync',
      platformType: 'furgonetka',
      requiredCapability: 'ShippingProviderManager',
      jobType: 'marketplace.shipment.statusSync',
      cronExpression: '0 */30 * * * *',
      enabledEnvVar: 'OL_FURGONETKA_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED',
    });
    expect(task.generatePayload({ id: 'c1' } as never)).toEqual({
      schemaVersion: 1,
      limit: 50,
      cursorKey: 'furgonetka.shipmentStatus.scanOffset',
    });
    expect(task.generateIdempotencyKey({ id: 'c1' } as never, '2026-12-07-10-30')).toBe(
      'marketplace:c1:shipment:status:sync:2026-12-07-10-30',
    );
  });

  it('should honour the cron and page-limit overrides, and register nothing when switched off', () => {
    process.env.OL_FURGONETKA_SHIPMENT_STATUS_SYNC_INTERVAL_CRON = '0 */5 * * * *';
    process.env.OL_FURGONETKA_SHIPMENT_STATUS_SYNC_PAGE_LIMIT = '10';
    const [task] = buildFurgonetkaSchedulerTasks();
    expect(task.cronExpression).toBe('0 */5 * * * *');
    expect(task.generatePayload({ id: 'c1' } as never)).toMatchObject({ limit: 10 });

    process.env.OL_FURGONETKA_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED = 'false';
    expect(buildFurgonetkaSchedulerTasks()).toEqual([]);
  });
});
