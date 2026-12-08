/**
 * DHL Scheduler Tasks - unit tests
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/scheduler/__tests__
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import { buildDhlSchedulerTasks } from '../dhl-scheduler-tasks';

const CONN = { id: 'conn-dhl', platformType: 'dhl' } as unknown as Connection;
const ENV_KEYS = [
  'OL_DHL_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED',
  'OL_DHL_SHIPMENT_STATUS_SYNC_INTERVAL_CRON',
  'OL_DHL_SHIPMENT_STATUS_SYNC_PAGE_LIMIT',
];

describe('buildDhlSchedulerTasks', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = saved[key];
      }
    }
  });

  it('should register a capability-gated tracking poll for DHL connections by default', () => {
    const [task] = buildDhlSchedulerTasks();

    expect(task).toMatchObject({
      taskId: 'dhl-shipment-status-sync',
      platformType: 'dhl',
      requiredCapability: 'ShippingProviderManager',
      jobType: 'marketplace.shipment.statusSync',
      cronExpression: '0 */30 * * * *',
    });
    expect(task.generatePayload(CONN)).toEqual({
      schemaVersion: 1,
      limit: 50,
      cursorKey: 'dhl.shipmentStatus.scanOffset',
    });
  });

  it('should register nothing when disabled', () => {
    process.env.OL_DHL_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED = 'false';
    expect(buildDhlSchedulerTasks()).toEqual([]);
  });

  it('should honour the cron and page-limit overrides', () => {
    process.env.OL_DHL_SHIPMENT_STATUS_SYNC_INTERVAL_CRON = '0 */5 * * * *';
    process.env.OL_DHL_SHIPMENT_STATUS_SYNC_PAGE_LIMIT = '10';
    const [task] = buildDhlSchedulerTasks();
    expect(task.cronExpression).toBe('0 */5 * * * *');
    expect(task.generatePayload(CONN)).toMatchObject({ limit: 10 });
  });
});
