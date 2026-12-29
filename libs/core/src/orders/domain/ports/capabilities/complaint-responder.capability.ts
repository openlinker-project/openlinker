/**
 * ComplaintResponder (#4624 E4) - the source answers a buyer's defect claim
 * in the channel: whether the item has to come back, then the decision.
 *
 * Advertised-without-dispatch, like `ReturnDecliner`: narrow the dispatched
 * `OrderSource` adapter with {@link isComplaintResponder}. A refusal from the
 * channel is thrown as `ComplaintRefusedByChannelError` carrying the channel's
 * own words.
 *
 * @module libs/core/src/orders/domain/ports/capabilities
 */
import type { ComplaintDecision, ComplaintItemReturn } from '@openlinker/core/returns';

export interface ComplaintItemReturnCommand {
  externalReturnId: string;
  itemReturn: ComplaintItemReturn;
  /** Sent to the buyer with the answer. */
  message: string;
}

export interface ComplaintDecisionCommand {
  externalReturnId: string;
  decision: ComplaintDecision;
  /** Required by the channel with every decision. */
  message: string;
  /** For `partial_refund`: the amount to refund, decimal string. */
  partialRefund?: { amount: string; currency: string };
  /** For `reject`: one of `complaintRejectReasons`, else the channel's generic reason. */
  rejectReason?: string;
}

export interface ComplaintResponder {
  /** The channel's own reject reasons, opaque to core; an operator picks one. */
  readonly complaintRejectReasons: readonly string[];
  answerComplaintItemReturn(command: ComplaintItemReturnCommand): Promise<void>;
  decideComplaint(command: ComplaintDecisionCommand): Promise<void>;
}

export function isComplaintResponder<T extends object>(adapter: T): adapter is T & ComplaintResponder {
  const a = adapter as Partial<ComplaintResponder>;
  return typeof a.answerComplaintItemReturn === 'function' && typeof a.decideComplaint === 'function';
}
