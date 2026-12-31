/**
 * Marketplace Order Sync Handler (Generic)
 *
 * Thin delegate for jobs of type 'marketplace.order.sync'. Delegates hydration + routing
 * to core OrderIngestionService.
 *
 * @module apps/worker/src/sync/handlers
 */

import { Injectable, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  SyncJobHandler,
  SyncJobHandlerResult,
  SyncJob as SyncJobEntity,
  MarketplaceOrderSyncPayloadV1,
} from '@openlinker/core/sync';
import { ORDER_PLACED_BEFORE_SYNC_START_REASON, SyncJobExecutionError } from '@openlinker/core/sync';
import {
  IOrderIngestionService,
  OrderPlacedBeforeSyncStartError,
  ORDER_INGESTION_SERVICE_TOKEN,
  ORDER_REFUND_OBSERVATION_SERVICE_TOKEN,
  type IOrderRefundObservationService,
} from '@openlinker/core/orders';
import {
  RETURN_INGESTION_SERVICE_TOKEN,
  RETURN_REFUND_SERVICE_TOKEN,
  type IReturnIngestionService,
  type IReturnRefundService,
} from '@openlinker/core/returns';
import { Logger } from '@openlinker/shared/logging';
import { parseMaxDeferredTotalSeconds } from '../deferral-budget';

type SyncJob = SyncJobEntity;

@Injectable()
export class MarketplaceOrderSyncHandler implements SyncJobHandler {
  private readonly logger = new Logger(MarketplaceOrderSyncHandler.name);

  constructor(
    @Inject(ORDER_INGESTION_SERVICE_TOKEN)
    private readonly orderIngestion: IOrderIngestionService,
    @Inject(ORDER_REFUND_OBSERVATION_SERVICE_TOKEN)
    private readonly refundObservation: IOrderRefundObservationService,
    private readonly configService: ConfigService,
    @Inject(RETURN_INGESTION_SERVICE_TOKEN)
    private readonly returnIngestion: IReturnIngestionService,
    @Inject(RETURN_REFUND_SERVICE_TOKEN)
    private readonly returnRefunds: IReturnRefundService
  ) {}

  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    const payload = this.getPayload(job);

    this.logger.log(
      `Executing marketplace.order.sync job ${job.id} for connection ${job.connectionId} (externalOrderId=${payload.externalOrderId})`
    );

    try {
      await this.orderIngestion.syncOrderFromSource(
        job.connectionId,
        payload.externalOrderId,
        payload.sourceEventId,
        payload.eventType,
        // #3984: lets core rethrow a deferrable destination failure only while
        // the runner can still grant the wait, and settle it as `failed` after.
        {
          spentMs: job.deferredTotalMs ?? 0,
          maxMs:
            parseMaxDeferredTotalSeconds(
              this.configService.get<string>('OL_JOB_MAX_DEFERRED_WAIT_SECONDS')
            ).seconds * 1000,
        }
      );

      await this.observeSourceRefunds(job.connectionId, payload.externalOrderId);
      await this.discoverEmbeddedReturns(job.connectionId, payload.externalOrderId);

      return { outcome: 'ok' };
    } catch (error) {
      if (error instanceof OrderPlacedBeforeSyncStartError) {
        // #4776: a deliberate skip, not a failure. No refund or return is
        // observed either: the order is left to the system that handled it.
        this.logger.log(error.message);
        return { outcome: 'ok', outcomeReason: ORDER_PLACED_BEFORE_SYNC_START_REASON };
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new SyncJobExecutionError(
        `Marketplace order sync failed: ${message}`,
        job.id,
        job.jobType,
        job.connectionId,
        error instanceof Error ? error : undefined
      );
    }
  }

  /**
   * A refund made on the channel never reaches the order read, so it is observed
   * here, right after the order was ingested: the order sync job already runs
   * once per changed order, which bounds the extra channel call to orders that
   * moved. Best-effort - the order is already synced, and a failure here must
   * not retry the whole ingestion; the next event for the order observes again.
   */
  private async observeSourceRefunds(connectionId: string, externalOrderId: string): Promise<void> {
    try {
      const observed = await this.refundObservation.observeSourceRefunds(connectionId, externalOrderId);
      // #4624 E2: a refund the channel made on its own settles the return lines
      // it names, so OpenLinker never offers to refund them a second time.
      if (observed.internalOrderId !== undefined && (observed.refunds ?? []).length > 0) {
        await this.returnRefunds.settleChannelRefunds(observed.internalOrderId, observed.refunds ?? []);
      }
    } catch (error) {
      this.logger.warn(
        `Source refund observation failed for order ${externalOrderId} on connection ${connectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  /**
   * #4624: a source with no returns feed (Erli) reports returns only inside the
   * order, so the order sync is where they are found. Best-effort for the same
   * reason as the refund observation: the order is already synced.
   */
  private async discoverEmbeddedReturns(connectionId: string, externalOrderId: string): Promise<void> {
    try {
      await this.returnIngestion.discoverReturnsForOrder(connectionId, externalOrderId);
    } catch (error) {
      this.logger.warn(
        `Return discovery failed for order ${externalOrderId} on connection ${connectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  private getPayload(job: SyncJob): MarketplaceOrderSyncPayloadV1 {
    const payload = job.payload as unknown as Partial<MarketplaceOrderSyncPayloadV1>;
    if (!payload || typeof payload !== 'object') {
      throw new SyncJobExecutionError(
        `Missing payload for job: ${job.id}`,
        job.id,
        job.jobType,
        job.connectionId
      );
    }
    if (!payload.externalOrderId || typeof payload.externalOrderId !== 'string') {
      throw new SyncJobExecutionError(
        `Missing or invalid externalOrderId in payload: ${JSON.stringify(job.payload)}`,
        job.id,
        job.jobType,
        job.connectionId
      );
    }
    return {
      schemaVersion: 1,
      externalOrderId: payload.externalOrderId,
      sourceEventId: payload.sourceEventId ?? payload.eventKey,
      eventKey: payload.eventKey,
      occurredAt: payload.occurredAt,
      eventType: payload.eventType,
    };
  }
}
