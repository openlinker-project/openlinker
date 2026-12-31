/**
 * Answering a complaint (#4624 E4): whether the item comes back, then the
 * decision. For a channel complaint the answer goes to the channel first and
 * is recorded only once the channel accepted it; an operator complaint is
 * recorded in OpenLinker alone.
 *
 * @module libs/core/src/returns/application/services
 */
import type { ComplaintRejectReason } from '@openlinker/core/orders';
import type { ReturnRecord } from '../../domain/entities/return-record.entity';
import type {
  ComplaintDecision,
  ComplaintItemReturn,
} from '../../domain/types/return-complaint.types';

export interface AnswerComplaintItemReturnInput {
  returnId: string;
  itemReturn: ComplaintItemReturn;
  message: string;
}

export interface DecideComplaintInput {
  returnId: string;
  decision: ComplaintDecision;
  message: string;
  partialRefund?: { amount: string; currency: string };
  rejectReason?: string;
  /** Who decided. No column holds it yet, so the service writes it to the log. */
  actorUserId?: string;
}

export interface IReturnComplaintService {
  answerItemReturn(input: AnswerComplaintItemReturnInput): Promise<ReturnRecord>;
  decide(input: DecideComplaintInput): Promise<ReturnRecord>;
  /** The channel's reject reasons for this complaint; empty when it takes none. */
  rejectReasons(returnId: string): Promise<readonly string[]>;
  /**
   * The reasons that the operator must pick from, with the channel's labels
   * (#4695). Empty when the channel needs no choice, and when it cannot be read:
   * the decision then says what is wrong.
   */
  rejectReasonChoices(returnId: string): Promise<readonly ComplaintRejectReason[]>;
}
