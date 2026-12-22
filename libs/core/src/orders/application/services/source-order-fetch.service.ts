/**
 * Source Order Fetch Service
 *
 * Fetch ONE order from an order source on an operator's request (#4458).
 *
 * The pasted reference is resolved first. A source that declares
 * `OrderReferenceResolver` answers "which order is this?" itself (Allegro maps
 * a payment id to its checkout form) and can say "none"; for any other source
 * the reference is taken as the order id, and a failed load is reported as
 * "could not check", never as "no such order", because core cannot tell the
 * two apart from an adapter error.
 *
 * The request does not take a lock: the job it queues is the ordinary
 * idempotent update-or-create ingestion, so a second job racing the active-job
 * check repeats work and corrupts nothing.
 *
 * @module libs/core/src/orders/application/services
 * @implements {ISourceOrderFetchService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import { INTEGRATIONS_SERVICE_TOKEN, type IIntegrationsService } from '@openlinker/core/integrations';
import {
  JOB_ENQUEUE_TOKEN,
  SYNC_JOBS_SERVICE_TOKEN,
  type ISyncJobsService,
  type JobEnqueuePort,
} from '@openlinker/core/sync';
import type { OrderSourcePort } from '../../domain/ports/order-source.port';
import { isOrderReferenceResolver } from '../../domain/ports/capabilities/order-reference-resolver.capability';
import type { IncomingOrder } from '../../domain/types/incoming-order.types';
import { SourceOrderNotFoundException } from '../../domain/exceptions/source-order-not-found.exception';
import { SourceOrderLookupFailedException } from '../../domain/exceptions/source-order-lookup-failed.exception';
import { SourceOrderSyncInProgressException } from '../../domain/exceptions/source-order-sync-in-progress.exception';
import type {
  ISourceOrderFetchService,
  SourceOrderPreview,
  SourceOrderReferenceKind,
  SourceOrderSyncResult,
} from '../interfaces/source-order-fetch.service.interface';

const ORDER_SYNC_JOB_TYPE = 'marketplace.order.sync';
const MANUAL_FETCH_DEDUPE_WINDOW_MS = 60_000;

interface ResolvedReference {
  adapter: OrderSourcePort;
  reference: string;
  externalOrderId: string;
  resolvedFrom: SourceOrderReferenceKind;
}

@Injectable()
export class SourceOrderFetchService implements ISourceOrderFetchService {
  private readonly logger = new Logger(SourceOrderFetchService.name);

  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(SYNC_JOBS_SERVICE_TOKEN)
    private readonly syncJobs: ISyncJobsService,
    @Inject(JOB_ENQUEUE_TOKEN)
    private readonly jobEnqueue: JobEnqueuePort
  ) {}

  async preview(connectionId: string, reference: string): Promise<SourceOrderPreview> {
    const resolved = await this.resolve(connectionId, reference);
    let incoming: IncomingOrder;
    try {
      incoming = await resolved.adapter.getOrder({ externalOrderId: resolved.externalOrderId });
    } catch (error) {
      throw new SourceOrderLookupFailedException(connectionId, resolved.reference, messageOf(error));
    }

    const [internalOrderId, activeJob] = await Promise.all([
      this.findInternalOrderId(connectionId, resolved.externalOrderId),
      this.findActiveJob(connectionId, resolved.externalOrderId),
    ]);

    return {
      connectionId,
      reference: resolved.reference,
      externalOrderId: resolved.externalOrderId,
      resolvedFrom: resolved.resolvedFrom,
      orderNumber: incoming.orderNumber ?? null,
      status: incoming.status,
      paymentStatus: incoming.paymentStatus ?? null,
      placedAt: incoming.placedAt ?? null,
      buyerName: buyerNameOf(incoming),
      deliveryMethod: incoming.shipping?.methodName ?? null,
      lines: incoming.items.map((item) => ({
        name: item.name ?? item.sku ?? item.productRef.externalId,
        quantity: item.quantity,
        unitPrice: item.unitPriceGross ?? item.price,
        imageUrl: item.imageUrl ?? null,
      })),
      total: incoming.totals.total,
      currency: incoming.totals.currency,
      internalOrderId,
      activeJobId: activeJob,
    };
  }

  async requestSync(connectionId: string, reference: string): Promise<SourceOrderSyncResult> {
    const resolved = await this.resolve(connectionId, reference);
    const activeJobId = await this.findActiveJob(connectionId, resolved.externalOrderId);
    if (activeJobId) {
      throw new SourceOrderSyncInProgressException(connectionId, resolved.externalOrderId, activeJobId);
    }

    // The window import and the feed key a job by the order (or its event) with
    // no TTL, so this key carries its own minute bucket: a double submit or a
    // client retry after a lost response dedupes, while a fetch a minute later
    // is not swallowed by a job that ran long ago.
    const bucket = Math.floor(Date.now() / MANUAL_FETCH_DEDUPE_WINDOW_MS);
    const idempotencyKey = `manual:${connectionId}:order:${resolved.externalOrderId}:${bucket}`;
    const { jobId, isExisting } = await this.jobEnqueue.enqueueJob({
      jobType: ORDER_SYNC_JOB_TYPE,
      connectionId,
      payload: { schemaVersion: 1, externalOrderId: resolved.externalOrderId },
      idempotencyKey,
    });
    const internalOrderId = await this.findInternalOrderId(connectionId, resolved.externalOrderId);

    this.logger.log(
      `Operator fetch queued: connection=${connectionId} externalOrderId=${resolved.externalOrderId} ` +
        `resolvedFrom=${resolved.resolvedFrom} existing=${internalOrderId !== null} job=${jobId} ` +
        `alreadyQueued=${isExisting}`
    );
    return {
      externalOrderId: resolved.externalOrderId,
      resolvedFrom: resolved.resolvedFrom,
      jobId,
      idempotencyKey,
      internalOrderId,
      alreadyQueued: isExisting,
    };
  }

  private async resolve(connectionId: string, rawReference: string): Promise<ResolvedReference> {
    const reference = rawReference.trim();
    const adapter = await this.integrations.getCapabilityAdapter<OrderSourcePort>(
      connectionId,
      'OrderSource'
    );
    if (!isOrderReferenceResolver(adapter)) {
      return { adapter, reference, externalOrderId: reference, resolvedFrom: 'order-id' };
    }

    let externalOrderId: string | null;
    try {
      externalOrderId = await adapter.resolveExternalOrderId(reference);
    } catch (error) {
      throw new SourceOrderLookupFailedException(connectionId, reference, messageOf(error));
    }
    if (externalOrderId === null) {
      throw new SourceOrderNotFoundException(connectionId, reference);
    }
    return {
      adapter,
      reference,
      externalOrderId,
      resolvedFrom: externalOrderId === reference ? 'order-id' : 'payment-reference',
    };
  }

  private findInternalOrderId(connectionId: string, externalOrderId: string): Promise<string | null> {
    return this.identifierMapping.getInternalId(CORE_ENTITY_TYPE.Order, externalOrderId, connectionId);
  }

  private async findActiveJob(connectionId: string, externalOrderId: string): Promise<string | null> {
    const job = await this.syncJobs.findActiveJobByPayloadValue(
      connectionId,
      ORDER_SYNC_JOB_TYPE,
      'externalOrderId',
      externalOrderId
    );
    return job?.id ?? null;
  }
}

function buyerNameOf(order: IncomingOrder): string | null {
  const address = order.shippingAddress ?? order.billingAddress;
  if (!address) return null;
  const name = [address.firstName, address.lastName].filter(Boolean).join(' ').trim();
  return name || address.company || null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
