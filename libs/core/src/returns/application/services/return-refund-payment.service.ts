/**
 * Return Refund Payment Service (#4695)
 *
 * The payment behind a refund that the source accepted and pays later: what
 * state it is in, and one more try after the source declined it.
 *
 * A retry moves money and the source may have no idempotency key. Two rules keep
 * it single:
 *
 *   - **A claim per decline.** The claim names the refund and the instant of the
 *     decline, and it is one conditional UPDATE before the call. Two clicks, two
 *     tabs or two servers cannot both win it. A new decline has a new instant,
 *     so it can be retried again.
 *   - **A pause after each retry.** The source can report the old decline for a
 *     while, and it can touch the refund before it pays. So nothing is sent
 *     again within `RETRY_PAUSE_MS`, whatever the source reports.
 *
 * The claim is given back only when the source certainly did nothing.
 *
 * @module libs/core/src/returns/application/services
 * @implements {IReturnRefundPaymentService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { INTEGRATIONS_SERVICE_TOKEN, IIntegrationsService } from '@openlinker/core/integrations';
import {
  isRefundPaymentReader,
  isRefundPaymentRetrier,
  RefundPaymentRetryRefusedError,
  type OrderSourcePort,
  type SourceRefundPayment,
  type SourceRefundPaymentQuery,
} from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';

import type { ReturnRecord } from '../../domain/entities/return-record.entity';
import { ReturnNotFoundError } from '../../domain/exceptions/return-not-found.error';
import { ReturnRefundPaymentRetryError } from '../../domain/exceptions/return-refund-payment-retry.error';
import { ReturnRepositoryPort } from '../../domain/ports/return-repository.port';
import type { ReturnRefundPaymentTrace } from '../../domain/types/return-refund-payment.types';
import { RETURN_REPOSITORY_TOKEN } from '../../returns.tokens';
import type {
  IReturnRefundPaymentService,
  ReturnRefundPaymentStatus,
  ReturnRefundPaymentView,
} from './return-refund-payment.service.interface';

/** Longer than any payment that was seen to settle. */
const RETRY_PAUSE_MS = 15 * 60_000;

@Injectable()
export class ReturnRefundPaymentService implements IReturnRefundPaymentService {
  private readonly logger = new Logger(ReturnRefundPaymentService.name);

  constructor(
    @Inject(RETURN_REPOSITORY_TOKEN)
    private readonly repository: ReturnRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService
  ) {}

  async getRefundPayment(returnId: string): Promise<ReturnRefundPaymentView> {
    const { record, trace } = await this.load(returnId);
    const adapter = await this.resolveSource(record);
    if (adapter === null || !isRefundPaymentReader(adapter) || !namesARefund(record, trace)) {
      return emptyView('unsupported');
    }
    let payment: SourceRefundPayment | null;
    try {
      payment = await adapter.readRefundPayment(toQuery(record, trace));
    } catch (error) {
      this.logger.warn(`Return ${returnId}: the refund payment cannot be read: ${messageOf(error)}`);
      return emptyView('unreadable');
    }
    if (payment === null) {
      return emptyView('none');
    }
    const canRetry = payment.retryable && isRefundPaymentRetrier(adapter);
    return toView(payment, canRetry, isRetryRunning(payment, trace, new Date()));
  }

  async retryRefundPayment(returnId: string, actorUserId: string): Promise<ReturnRefundPaymentView> {
    const { record, trace } = await this.load(returnId);
    const adapter = await this.resolveSource(record);
    if (
      adapter === null ||
      !isRefundPaymentReader(adapter) ||
      !isRefundPaymentRetrier(adapter) ||
      !namesARefund(record, trace)
    ) {
      throw new ReturnRefundPaymentRetryError(returnId, 'unsupported');
    }

    let payment: SourceRefundPayment | null;
    try {
      payment = await adapter.readRefundPayment(toQuery(record, trace));
    } catch (error) {
      this.logger.warn(`Return ${returnId}: the refund payment cannot be read: ${messageOf(error)}`);
      throw new ReturnRefundPaymentRetryError(returnId, 'unreadable');
    }
    if (payment === null || payment.state !== 'declined') {
      throw new ReturnRefundPaymentRetryError(returnId, 'not-declined');
    }
    if (!payment.retryable) {
      throw new ReturnRefundPaymentRetryError(returnId, 'unsupported');
    }

    const at = new Date();
    const declineRef = declineRefOf(payment);
    const claimed = await this.repository.claimRefundPaymentRetry(returnId, {
      declineRef,
      at,
      notSince: new Date(at.getTime() - RETRY_PAUSE_MS),
    });
    if (!claimed) {
      throw new ReturnRefundPaymentRetryError(returnId, 'already-sent');
    }

    try {
      await adapter.retryRefundPayment({ providerRefundId: payment.providerRefundId });
    } catch (error) {
      if (error instanceof RefundPaymentRetryRefusedError) {
        await this.repository.releaseRefundPaymentRetry(returnId, declineRef);
        throw new ReturnRefundPaymentRetryError(returnId, 'refused', error.providerMessage);
      }
      // The claim stays: the source may have paid.
      this.logger.error(
        `Return ${returnId}: the retry of refund payment ${payment.providerRefundId} by user ` +
          `${actorUserId} has no clear answer and is NOT sent again: ${messageOf(error)}`
      );
      throw new ReturnRefundPaymentRetryError(returnId, 'in-doubt');
    }
    this.logger.log(
      `Return ${returnId}: user ${actorUserId} retried refund payment ${payment.providerRefundId}`
    );
    return toView(payment, true, true);
  }

  private async load(
    returnId: string
  ): Promise<{ record: ReturnRecord; trace: ReturnRefundPaymentTrace }> {
    const [record, trace] = await Promise.all([
      this.repository.findById(returnId),
      this.repository.findRefundPaymentTrace(returnId),
    ]);
    if (record === null || trace === null) {
      throw new ReturnNotFoundError(returnId);
    }
    return { record, trace };
  }

  private async resolveSource(record: ReturnRecord): Promise<OrderSourcePort | null> {
    try {
      return await this.integrations.getCapabilityAdapter<OrderSourcePort>(
        record.sourceConnectionId,
        'OrderSource'
      );
    } catch (error) {
      this.logger.warn(`Return ${record.id}: its source cannot be asked: ${messageOf(error)}`);
      return null;
    }
  }
}

function toQuery(record: ReturnRecord, trace: ReturnRefundPaymentTrace): SourceRefundPaymentQuery {
  return {
    externalReturnId: record.externalReturnId,
    externalOrderId: record.externalOrderId,
    providerRefundId: trace.providerRefundId,
  };
}

/**
 * A return recorded in OpenLinker is unknown to the source, so only the refund id
 * can name its refund. Without it the source cannot be asked, and "no refund"
 * would be a false answer.
 */
function namesARefund(record: ReturnRecord, trace: ReturnRefundPaymentTrace): boolean {
  return record.externalReturnId !== null || trace.providerRefundId !== null;
}

/** One decline of one refund. Without an instant the refund can be retried once. */
function declineRefOf(payment: SourceRefundPayment): string {
  return `${payment.providerRefundId}:${payment.changedAt?.toISOString() ?? ''}`;
}

function isRetryRunning(
  payment: SourceRefundPayment,
  trace: ReturnRefundPaymentTrace,
  now: Date
): boolean {
  return (
    trace.retriedDeclineRef === declineRefOf(payment) ||
    (trace.retriedAt !== null && now.getTime() - trace.retriedAt.getTime() < RETRY_PAUSE_MS)
  );
}

function toView(
  payment: SourceRefundPayment,
  canRetry: boolean,
  retryRunning: boolean
): ReturnRefundPaymentView {
  const declined = payment.state === 'declined';
  return {
    status: payment.state,
    retry: declined && retryRunning ? 'sent' : declined && canRetry ? 'available' : 'unavailable',
    providerRefundId: payment.providerRefundId,
    changedAt: payment.changedAt,
    declineReason: declined ? payment.declineReason : null,
  };
}

function emptyView(status: ReturnRefundPaymentStatus): ReturnRefundPaymentView {
  return {
    status,
    retry: 'unavailable',
    providerRefundId: null,
    changedAt: null,
    declineReason: null,
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
