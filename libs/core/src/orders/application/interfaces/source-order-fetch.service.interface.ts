/**
 * Source Order Fetch Service Interface
 *
 * Operator-driven fetch of ONE order from an order source (#4458): a preview
 * of the order as the source reports it, and a request that queues a fresh
 * `marketplace.order.sync` job for it. The sync itself is the ordinary
 * update-or-create ingestion, so an order already in OpenLinker is updated,
 * never duplicated.
 *
 * @module libs/core/src/orders/application/interfaces
 */
import type { PaymentStatus } from '../../domain/types/payment-status.types';

/** How the pasted reference became the source's order id. */
export const SourceOrderReferenceKindValues = ['order-id', 'payment-reference'] as const;
export type SourceOrderReferenceKind = (typeof SourceOrderReferenceKindValues)[number];

export interface SourceOrderPreviewLine {
  name: string;
  quantity: number;
  /** Unit price as the source reports it (gross where the source gives gross). */
  unitPrice: number;
  imageUrl: string | null;
}

/**
 * The order as the source reports it right now. Read-only and never
 * persisted; a projection of `IncomingOrder` with no raw source payload.
 */
export interface SourceOrderPreview {
  connectionId: string;
  /** The value the operator pasted, trimmed. */
  reference: string;
  /** The source's own order id the reference resolved to. */
  externalOrderId: string;
  resolvedFrom: SourceOrderReferenceKind;
  /** Order number the source shows, when it has one apart from the id. */
  orderNumber: string | null;
  /** Status as the adapter mapped it (e.g. `processing`, `pending`, `cancelled`). */
  status: string;
  paymentStatus: PaymentStatus | null;
  placedAt: string | null;
  buyerName: string | null;
  deliveryMethod: string | null;
  lines: SourceOrderPreviewLine[];
  total: number;
  currency: string;
  /** Set when OpenLinker already has this order: the fetch will update it. */
  internalOrderId: string | null;
  /** A queued or running fetch of this order, when one exists. */
  activeJobId: string | null;
}

export interface SourceOrderSyncResult {
  externalOrderId: string;
  resolvedFrom: SourceOrderReferenceKind;
  /** Stream entry id; the job row is written later by the worker (#4516). */
  jobId: string;
  /** Resolves the job via `GET /sync/jobs/lookup?idempotencyKey=`. */
  idempotencyKey: string;
  /** Set when the order already exists in OpenLinker (the job updates it). */
  internalOrderId: string | null;
  /**
   * A fetch of this order was already queued in the same minute, so nothing new
   * was queued: the earlier job is the one `idempotencyKey` resolves.
   */
  alreadyQueued: boolean;
}

export interface ISourceOrderFetchService {
  /**
   * Ask the source about one order.
   *
   * @throws SourceOrderNotFoundException - the source knows no such order
   * @throws SourceOrderLookupFailedException - the source could not be asked
   */
  preview(connectionId: string, reference: string): Promise<SourceOrderPreview>;

  /**
   * Queue a fetch of one order under a new idempotency key, so an earlier job
   * for the same order (window import, feed event, old manual run) never
   * swallows it.
   *
   * @throws SourceOrderNotFoundException
   * @throws SourceOrderLookupFailedException
   * @throws SourceOrderSyncInProgressException - a fetch is already queued/running
   */
  requestSync(connectionId: string, reference: string): Promise<SourceOrderSyncResult>;
}
