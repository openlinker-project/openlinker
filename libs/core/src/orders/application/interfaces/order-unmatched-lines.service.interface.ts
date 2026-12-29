/**
 * Order Unmatched Lines Service Interface (#4461)
 *
 * The two ways out of an `awaiting_mapping` order whose line references an
 * offer with no catalogue product:
 *
 * - **match**: save the offer -> variant identifier mapping, then re-drive every
 *   order still waiting on that offer;
 * - **accept**: process this order's line WITHOUT a product, reusing the
 *   orders-only path (#4280): the line becomes an unmatched one, documents
 *   use the channel's name and price, stock is untouched and a destination that
 *   lacks the product skips (#4455). Undo is allowed until a sales document
 *   exists.
 *
 * Both writes are followed by a source-side re-sync of the order (the
 * `IOrderProvisioningResumeService.resume` seam), because ingestion is the only
 * writer of an order's line resolution. The re-sync outcome is REPORTED, never
 * thrown: the decision is already saved when it runs.
 *
 * @module libs/core/src/orders/application/interfaces
 */
import type { OrderProvisioningResumeResult } from './order-provisioning-resume.service.interface';
import type {
  UnmatchedLineAcceptance,
  UnmatchedOrderLine,
} from '../../domain/types/unmatched-line-acceptance.types';

export interface MatchUnmatchedOfferInput {
  readonly internalOrderId: string;
  readonly lineId: string;
  readonly variantId: string;
}

export interface MatchUnmatchedOfferResult {
  /** The re-sync of THIS order. */
  readonly resume: OrderProvisioningResumeResult;
  /** Other waiting orders from the same offer that were re-driven. */
  readonly otherOrdersEnqueued: number;
}

export interface AcceptUnmatchedLinesInput {
  readonly internalOrderId: string;
  /** Lines to accept. `taxRate` is required when the channel reported no rate. */
  readonly lines: readonly { lineId: string; taxRate?: string | null }[];
  readonly actorUserId: string | null;
}

export interface UnmatchedLinesResumeResult {
  readonly resume: OrderProvisioningResumeResult;
}

export interface IOrderUnmatchedLinesService {
  /**
   * The order's lines that resolve to no catalogue product. Empty for an order
   * that is not `awaiting_mapping`. Never throws: a line whose resolution cannot
   * be read is left out.
   */
  listUnmatchedLines(internalOrderId: string): Promise<UnmatchedOrderLine[]>;

  /** The operator's accept decisions recorded for the order. */
  listAcceptances(internalOrderId: string): Promise<UnmatchedLineAcceptance[]>;

  /** Throws `UnmatchedLineWriteRefusedError` for a refused write. */
  matchOffer(input: MatchUnmatchedOfferInput): Promise<MatchUnmatchedOfferResult>;

  /** Throws `UnmatchedLineWriteRefusedError` for a refused write. */
  acceptLines(input: AcceptUnmatchedLinesInput): Promise<UnmatchedLinesResumeResult>;

  /**
   * Undo every accept decision of the order. Refused (`document-exists`) once a
   * sales document exists or is being issued for it.
   */
  undoAcceptance(internalOrderId: string): Promise<UnmatchedLinesResumeResult>;
}
