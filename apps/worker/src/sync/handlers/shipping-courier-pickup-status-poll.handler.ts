/**
 * shipping.courierPickup.statusPoll Handler (#831)
 *
 * One rung of the status ladder for a courier pickup the carrier has not
 * answered yet. The service re-reads it and schedules the next rung itself,
 * so a retried job never adds a rung. A pickup already answered is a no-op.
 *
 * @module apps/worker/src/sync/handlers
 */
import { Inject, Injectable } from '@nestjs/common';
import type {
  ShippingCourierPickupStatusPollPayloadV1,
  SyncJobHandler,
  SyncJobHandlerResult,
  SyncJob,
} from '@openlinker/core/sync';
import { SyncJobExecutionError } from '@openlinker/core/sync';
import {
  COURIER_PICKUP_SERVICE_TOKEN,
  CourierPickupNotFoundException,
  type ICourierPickupService,
} from '@openlinker/core/shipping';
import { Logger } from '@openlinker/shared/logging';

@Injectable()
export class ShippingCourierPickupStatusPollHandler implements SyncJobHandler {
  private readonly logger = new Logger(ShippingCourierPickupStatusPollHandler.name);

  constructor(
    @Inject(COURIER_PICKUP_SERVICE_TOKEN)
    private readonly pickups: ICourierPickupService,
  ) {}

  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    const { courierPickupId, attempt } = this.getPayload(job);
    try {
      const pickup = await this.pickups.pollStatus(courierPickupId, attempt);
      this.logger.log(`courier pickup ${courierPickupId} rung ${attempt}: status=${pickup.status}`);
      return { outcome: 'ok' };
    } catch (error) {
      if (error instanceof CourierPickupNotFoundException) {
        return { outcome: 'ok' };
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new SyncJobExecutionError(
        `Courier pickup status read failed: ${message}`,
        job.id,
        job.jobType,
        job.connectionId,
        error instanceof Error ? error : undefined,
      );
    }
  }

  private getPayload(job: SyncJob): ShippingCourierPickupStatusPollPayloadV1 {
    const payload = job.payload as unknown as Partial<ShippingCourierPickupStatusPollPayloadV1>;
    if (
      !payload ||
      typeof payload.courierPickupId !== 'string' ||
      typeof payload.attempt !== 'number' ||
      !Number.isInteger(payload.attempt) ||
      payload.attempt < 1
    ) {
      throw new SyncJobExecutionError(
        `Missing or invalid payload (courierPickupId, attempt) for job: ${job.id}`,
        job.id,
        job.jobType,
        job.connectionId,
      );
    }
    return { schemaVersion: 1, courierPickupId: payload.courierPickupId, attempt: payload.attempt };
  }
}
