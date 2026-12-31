/**
 * Invoice marketplace upload types (#3549)
 *
 * The persisted state of attaching an issued sales document to the marketplace
 * order it was issued for. One row per `(invoice record, target connection)`:
 * that pair is the at-most-once claim, and the row is what the operator-facing
 * status chip and the order timeline read.
 *
 * Country-agnostic (ADR-026) and platform-agnostic: it names neither a regime
 * nor a marketplace, only whether the document reached the order.
 *
 * @module libs/core/src/orders/domain/types
 */

/**
 * - `pending`     - an attempt is claimed or queued and has not settled.
 * - `uploaded`    - the marketplace holds the document. Terminal.
 * - `failed`      - the last attempt did not land; retryable.
 * - `unsupported` - the marketplace cannot take a billing document. Terminal:
 *                   a platform that cannot show a state declines it, which is
 *                   never an error and never retried.
 * - `no-file`     - the document has no file to upload (only a link, or nothing
 *                   attachable). Not terminal: a document awaiting the
 *                   authority's clearance may gain a PDF once it clears, so a
 *                   retry may find one.
 *
 * A channel that cannot hold the document may get it by email to the buyer
 * instead (#4768, `document-email-to-buyer.types.ts`). That path has its own
 * states, so the order says how the document reached the buyer:
 *
 * - `emailing`       - the email is being sent. Set BEFORE the send and never
 *                      claimable, so a crash during the send can never cause a
 *                      second email. A row that stays here is resolved by the
 *                      order's document email record.
 * - `emailed`        - the buyer was emailed the document. Terminal.
 * - `email-failed`   - the send was tried and failed; it may still have reached
 *                      the buyer, so it is never retried by itself. Terminal:
 *                      the operator sends it by hand from the order.
 * - `email-not-sent` - the email was refused before any send (no address, no
 *                      mailbox, no mailer). Nothing reached the buyer, so a
 *                      retry may send it once the cause is fixed.
 */
export const InvoiceMarketplaceUploadStatusValues = [
  'pending',
  'uploaded',
  'failed',
  'unsupported',
  'no-file',
  'emailing',
  'emailed',
  'email-failed',
  'email-not-sent',
] as const;
export type InvoiceMarketplaceUploadStatus = (typeof InvoiceMarketplaceUploadStatusValues)[number];

/**
 * Why an attempt failed, as a stable CODE. Never a provider message: a
 * marketplace error body can carry order data, so the message is logged and
 * only the code is persisted and shown.
 */
export const InvoiceMarketplaceUploadFailureCodeValues = [
  'rejected',
  'transient',
  'adapter-unresolved',
  'order-unmapped',
] as const;
export type InvoiceMarketplaceUploadFailureCode =
  (typeof InvoiceMarketplaceUploadFailureCodeValues)[number];

export interface InvoiceMarketplaceUpload {
  id: string;
  invoiceRecordId: string;
  /** The order-source connection whose marketplace the document goes to. */
  targetConnectionId: string;
  status: InvoiceMarketplaceUploadStatus;
  /** Claimed attempts so far, including the one in flight. */
  attempts: number;
  lastFailureCode: InvoiceMarketplaceUploadFailureCode | null;
  /** When the document reached the buyer: on the marketplace order, or by email. */
  uploadedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RecordInvoiceMarketplaceUploadOutcome {
  status: Exclude<InvoiceMarketplaceUploadStatus, 'pending'>;
  lastFailureCode?: InvoiceMarketplaceUploadFailureCode | null;
}

/** How an email attempt that reached the `emailing` state ended. */
export type InvoiceEmailToBuyerOutcome = 'emailed' | 'email-failed' | 'email-not-sent';

/** States in which the document has reached the buyer or never can: nothing more to do. */
export const SETTLED_UPLOAD_STATUSES: readonly InvoiceMarketplaceUploadStatus[] = [
  'uploaded',
  'unsupported',
  'emailing',
  'emailed',
  'email-failed',
];

/**
 * States from which a new attempt may be claimed outright. `pending` is NOT one
 * of them: a pending row is an attempt in flight, and a second claim on it would
 * send the same document twice. It is taken over only once its lease
 * ({@link UPLOAD_CLAIM_LEASE_MS}) has run out, which is how a crashed attempt is
 * recovered.
 */
export const CLAIMABLE_UPLOAD_STATUSES: readonly InvoiceMarketplaceUploadStatus[] = [
  'failed',
  'no-file',
  'email-not-sent',
];

/**
 * How long a claimed attempt owns its row. Comfortably above one attempt's worst
 * case (resolving the document plus the marketplace calls, each bounded by its
 * HTTP client's own timeout and retries), so a live attempt is never taken over;
 * short enough that a crashed one is retried on the next job run.
 */
export const UPLOAD_CLAIM_LEASE_MS = 15 * 60 * 1000;
