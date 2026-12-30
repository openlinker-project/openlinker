/**
 * Return Complaint Service (#4624 E4)
 *
 * @module libs/core/src/returns/application/services
 * @implements {IReturnComplaintService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import {
  isComplaintResponder,
  type ComplaintRejectReason,
  type ComplaintResponder,
  type OrderSourcePort,
} from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';
import type { ReturnRecord } from '../../domain/entities/return-record.entity';
import {
  ComplaintRefusedByChannelError,
  ComplaintRefusedError,
} from '../../domain/exceptions/complaint-refused.error';
import { ReturnNotFoundError } from '../../domain/exceptions/return-not-found.error';
import { ReturnRepositoryPort } from '../../domain/ports/return-repository.port';
import { RETURN_REPOSITORY_TOKEN } from '../../returns.tokens';
import type {
  AnswerComplaintItemReturnInput,
  DecideComplaintInput,
  IReturnComplaintService,
} from './return-complaint.service.interface';

@Injectable()
export class ReturnComplaintService implements IReturnComplaintService {
  private readonly logger = new Logger(ReturnComplaintService.name);

  constructor(
    @Inject(RETURN_REPOSITORY_TOKEN)
    private readonly repository: ReturnRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService
  ) {}

  async answerItemReturn(input: AnswerComplaintItemReturnInput): Promise<ReturnRecord> {
    const record = await this.loadComplaint(input.returnId);
    if (record.complaint?.decision) throw new ComplaintRefusedError(record.id, 'already-decided');
    const responder = await this.channelResponder(record);
    if (responder !== null && record.externalReturnId !== null) {
      await this.callChannel(record.id, () =>
        responder.answerComplaintItemReturn({
          externalReturnId: record.externalReturnId as string,
          itemReturn: input.itemReturn,
          message: input.message,
        })
      );
    }
    await this.repository.recordComplaintItemReturn(record.id, input.itemReturn, new Date());
    return this.reload(record.id);
  }

  async decide(input: DecideComplaintInput): Promise<ReturnRecord> {
    const record = await this.loadComplaint(input.returnId);
    if (input.decision === 'partial_refund' && !input.partialRefund) {
      throw new ComplaintRefusedError(record.id, 'partial-refund-amount-required');
    }
    const at = new Date();
    const claimed = await this.repository.claimComplaintDecision(record.id, {
      decision: input.decision,
      message: input.message,
      at,
    });
    if (!claimed) throw new ComplaintRefusedError(record.id, 'already-decided');
    try {
      const responder = await this.channelResponder(record);
      if (responder !== null && record.externalReturnId !== null) {
        await this.callChannel(record.id, () =>
          responder.decideComplaint({
            externalReturnId: record.externalReturnId as string,
            decision: input.decision,
            message: input.message,
            ...(input.partialRefund ? { partialRefund: input.partialRefund } : {}),
            ...(input.rejectReason ? { rejectReason: input.rejectReason } : {}),
          })
        );
      }
    } catch (error) {
      if (error instanceof ComplaintRefusedError) {
        // A definite no (the channel refused, or was never asked): the decision is not made, so it is not kept.
        await this.repository.releaseComplaintDecision(record.id, input.decision, at);
        throw error;
      }
      // A timeout or a dropped connection may still have delivered the decision.
      // Releasing would let a retry send it a second time, so the claim stays.
      this.logger.error(
        `Complaint ${record.id}: decision '${input.decision}' by user ${input.actorUserId ?? 'unknown'} may have reached the channel - ${error instanceof Error ? error.message : String(error)}`
      );
      throw new ComplaintRefusedError(record.id, 'channel-in-doubt');
    }
    this.logger.log(
      `Complaint ${record.id}: decision '${input.decision}' made by user ${input.actorUserId ?? 'unknown'}`
    );
    return this.reload(record.id);
  }

  async rejectReasons(returnId: string): Promise<readonly string[]> {
    const record = await this.loadComplaint(returnId);
    return (await this.channelResponder(record))?.complaintRejectReasons ?? [];
  }

  async rejectReasonChoices(returnId: string): Promise<readonly ComplaintRejectReason[]> {
    const responder = await this.channelResponder(await this.loadComplaint(returnId));
    try {
      return (await responder?.listComplaintRejectReasons?.()) ?? [];
    } catch (error) {
      this.logger.warn(
        `Complaint ${returnId}: the reject reasons cannot be read - ${error instanceof Error ? error.message : String(error)}`
      );
      return [];
    }
  }

  private async loadComplaint(returnId: string): Promise<ReturnRecord> {
    const record = await this.repository.findById(returnId);
    if (record === null) throw new ReturnNotFoundError(returnId);
    if (record.kind !== 'complaint') throw new ComplaintRefusedError(returnId, 'not-a-complaint');
    if (record.internalOrderId === null)
      throw new ComplaintRefusedError(returnId, 'not-attributed');
    return record;
  }

  /** The channel answers a source complaint; an operator complaint has nobody to tell. */
  private async channelResponder(record: ReturnRecord): Promise<ComplaintResponder | null> {
    if (record.origin !== 'source_ingested') return null;
    let adapter: OrderSourcePort;
    try {
      adapter = await this.integrationsService.getCapabilityAdapter<OrderSourcePort>(
        record.sourceConnectionId,
        'OrderSource'
      );
    } catch (error) {
      this.logger.warn(
        `Complaint ${record.id}: no OrderSource adapter - ${error instanceof Error ? error.message : String(error)}`
      );
      throw new ComplaintRefusedError(record.id, 'channel-unsupported');
    }
    if (!isComplaintResponder(adapter))
      throw new ComplaintRefusedError(record.id, 'channel-unsupported');
    return adapter;
  }

  private async callChannel(returnId: string, call: () => Promise<void>): Promise<void> {
    try {
      await call();
    } catch (error) {
      if (error instanceof ComplaintRefusedByChannelError) {
        throw new ComplaintRefusedError(returnId, 'channel-refused', error.channelMessage);
      }
      throw error;
    }
  }

  private async reload(id: string): Promise<ReturnRecord> {
    const record = await this.repository.findById(id);
    if (record === null) throw new ReturnNotFoundError(id);
    return record;
  }
}
