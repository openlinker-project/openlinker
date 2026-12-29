/**
 * shipping.courierPickup.statusPoll Handler - Unit Tests (#831)
 *
 * The handler owns three decisions: a malformed payload fails, a pickup that
 * no longer exists ends the ladder quietly, and any other error retries.
 *
 * @module apps/worker/src/sync/handlers
 */
import { SyncJobExecutionError } from '@openlinker/core/sync';
import type { SyncJob } from '@openlinker/core/sync';
import {
  CourierPickupNotFoundException,
  type CourierPickup,
  type ICourierPickupService,
} from '@openlinker/core/shipping';
import { ShippingCourierPickupStatusPollHandler } from './shipping-courier-pickup-status-poll.handler';

describe('ShippingCourierPickupStatusPollHandler (#831)', () => {
  let handler: ShippingCourierPickupStatusPollHandler;
  let pickups: jest.Mocked<Pick<ICourierPickupService, 'pollStatus'>>;

  function makeJob(payload: unknown = { schemaVersion: 1, courierPickupId: 'pk-1', attempt: 2 }): SyncJob {
    return {
      id: 'job-1',
      jobType: 'shipping.courierPickup.statusPoll',
      connectionId: 'conn-carrier',
      payload,
    } as unknown as SyncJob;
  }

  beforeEach(() => {
    pickups = { pollStatus: jest.fn().mockResolvedValue({ status: 'requested' } as CourierPickup) };
    handler = new ShippingCourierPickupStatusPollHandler(pickups as unknown as ICourierPickupService);
  });

  it('should read the pickup at the payload rung and succeed', async () => {
    await expect(handler.execute(makeJob())).resolves.toEqual({ outcome: 'ok' });

    expect(pickups.pollStatus).toHaveBeenCalledWith('pk-1', 2);
  });

  it.each([
    ['no payload', null],
    ['no pickup id', { schemaVersion: 1, attempt: 1 }],
    ['rung 0', { schemaVersion: 1, courierPickupId: 'pk-1', attempt: 0 }],
    ['a fractional rung', { schemaVersion: 1, courierPickupId: 'pk-1', attempt: 1.5 }],
    ['a rung as text', { schemaVersion: 1, courierPickupId: 'pk-1', attempt: '1' }],
  ])('should fail a job with %s, never reading the carrier', async (_label, payload) => {
    await expect(handler.execute(makeJob(payload))).rejects.toBeInstanceOf(SyncJobExecutionError);

    expect(pickups.pollStatus).not.toHaveBeenCalled();
  });

  it('should end the ladder when the pickup no longer exists, so a deleted one does not retry forever', async () => {
    pickups.pollStatus.mockRejectedValue(new CourierPickupNotFoundException('pk-1'));

    await expect(handler.execute(makeJob())).resolves.toEqual({ outcome: 'ok' });
  });

  it('should wrap any other error so the job retries', async () => {
    const cause = new Error('carrier down');
    pickups.pollStatus.mockRejectedValue(cause);

    const error = await handler.execute(makeJob()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SyncJobExecutionError);
    expect((error as Error).message).toContain('carrier down');
  });
});
