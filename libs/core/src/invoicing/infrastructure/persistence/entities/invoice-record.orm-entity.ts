/**
 * Invoice Record ORM Entity
 *
 * TypeORM entity for the `invoice_records` table. The `regulatoryStatus` /
 * `clearanceReference` columns are populated by the read-only
 * `RegulatoryStatusReader` reconciliation sub-capability, which reads
 * authoritative provider/CTC status (ADR-002 / ADR-026, #1121); a future
 * `RegulatoryTransmitter` is the separate submit side. The partial-unique index
 * on `(connectionId, idempotencyKey)` is the durable exactly-once issue guard;
 * `IDX_invoice_records_reconcile` is the partial composite index that backs the
 * reconciliation scan (issued + non-terminal, ordered `updatedAt ASC, id ASC`).
 *
 * @module libs/core/src/invoicing/infrastructure/persistence/entities
 * @see {@link InvoiceRecord} for the corresponding domain entity
 */
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import type {
  InvoiceFailureCode,
  InvoiceFailureMode,
  IssuedDocumentContent,
  IssuedLineSnapshot,
  StoredDocument,
  WarehouseReleaseOutcome,
} from '../../../domain/types/invoicing.types';
import { InvoiceStatus, PaymentStatus, RegulatoryStatus } from '../../../domain/types/invoicing.types';

@Entity('invoice_records')
@Index('IDX_invoice_records_order_connection', ['orderId', 'connectionId'])
@Index('IDX_invoice_records_connectionId', ['connectionId'])
@Index('IDX_invoice_records_status', ['status'])
// Lookup of an issued document by provider id (transmission/reconcile paths).
@Index('IDX_invoice_records_provider_invoice_id', ['providerInvoiceId'], {
  where: '"providerInvoiceId" IS NOT NULL',
})
// Fiscal-dedup guard — exactly-once issuance on retry (ADR-026). Partial so
// rows without a key (manual one-off issues) don't collide on NULL.
@Index('UQ_invoice_records_connection_idempotency', ['connectionId', 'idempotencyKey'], {
  unique: true,
  where: '"idempotencyKey" IS NOT NULL',
})
// One successor per refused attempt (#3960). Partial: a first attempt has none.
@Index('UQ_invoice_records_previous_attempt', ['previousAttemptId'], {
  unique: true,
  where: '"previousAttemptId" IS NOT NULL',
})
// Reconciliation scan (#1121): issued + non-terminal regulatory status, ordered
// `updatedAt ASC, id ASC`, connection-scoped. Partial so terminal/receipt rows
// (the bulk of the table over time) stay out of the index.
@Index('IDX_invoice_records_reconcile', ['connectionId', 'updatedAt', 'id'], {
  where:
    '"status" = \'issued\' AND "regulatoryStatus" NOT IN (\'accepted\', \'rejected\', \'not-applicable\')',
})
// Offline-resubmission sweep (#1702): degraded-mode documents awaiting
// retransmission, ordered `updatedAt ASC, id ASC`, connection-scoped. Partial so
// only the (small, transient) `pending-submission` frontier is indexed - the
// steady-state bulk of the table stays out. Mirrors the reconcile index shape.
@Index('IDX_invoice_records_pending_submission', ['connectionId', 'updatedAt', 'id'], {
  where: '"regulatoryStatus" = \'pending-submission\'',
})
// Last-line-of-defense numbering guards (#1575): a rendered document number is
// unique within its series AND within its connection. Partial so the (common)
// null-number rows a non-`DocumentNumberConsumer` provider produces never
// collide. Catches a nextSeq rollback / pattern edit re-rendering an issued
// number in OpenLinker instead of at the provider.
@Index('UQ_invoice_records_series_document_number', ['numberingSeriesId', 'documentNumber'], {
  unique: true,
  where: '"documentNumber" IS NOT NULL',
})
@Index('UQ_invoice_records_connection_document_number', ['connectionId', 'documentNumber'], {
  unique: true,
  where: '"documentNumber" IS NOT NULL',
})
export class InvoiceRecordOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  connectionId!: string;

  @Column({ type: 'text' })
  orderId!: string;

  @Column({ type: 'text' })
  providerType!: string;

  /** Neutral document type; well-known values in `DocumentTypeValues` (open-world). */
  @Column({ type: 'text' })
  documentType!: string;

  @Column({ type: 'text' })
  status!: InvoiceStatus;

  @Column({ type: 'text', nullable: true })
  providerInvoiceId!: string | null;

  @Column({ type: 'text', nullable: true })
  providerInvoiceNumber!: string | null;

  @Column({ type: 'text', default: 'not-applicable' })
  regulatoryStatus!: RegulatoryStatus;

  @Column({ type: 'text', nullable: true })
  clearanceReference!: string | null;

  /**
   * Opaque operator-facing clearance diagnostic (#1582) - the authority's
   * rejection description/details, captured by the reconciliation read so the
   * detail page can explain a `rejected` verdict. Neutral (ADR-026); `null`
   * until a read surfaces one.
   */
  @Column({ type: 'text', nullable: true })
  clearanceDetail!: string | null;

  /**
   * Neutral payment lifecycle (#1354) — refreshed from an authoritative
   * `PaymentStatusReader` read triggered by a provider payment webhook. Defaults
   * `unknown` (never asserts "unpaid" for a document OL has not polled).
   */
  @Column({ type: 'text', default: 'unknown' })
  paymentStatus!: PaymentStatus;

  @Column({ type: 'text', nullable: true })
  idempotencyKey!: string | null;

  @Column({ type: 'text', nullable: true })
  pdfUrl!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  issuedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  errorMessage!: string | null;

  /**
   * Neutral failure discriminator (#1200) — `null` unless `status = 'failed'`.
   * `rejected` (terminal, no document) is re-attemptable; `in-doubt` is not.
   */
  @Column({ type: 'text', nullable: true })
  failureMode!: InvoiceFailureMode | null;

  /**
   * Neutral machine-readable failure code (W1) — `null` unless `status =
   * 'failed'`. The closed {@link InvoiceFailureCode} taxonomy the FE switches on
   * (never the PII-tainted `errorMessage`).
   */
  @Column({ type: 'varchar', nullable: true })
  failureCode!: InvoiceFailureCode | null;

  /**
   * Short, PII-free failure summary (W1) — `null` unless `status = 'failed'`.
   * Safe to expose, unlike the INTERNAL-ONLY `errorMessage`.
   */
  @Column({ type: 'text', nullable: true })
  failureReason!: string | null;

  /**
   * Lease expiry for the `issuing` CAS claim (#1200) — `null` unless this row
   * currently holds the in-flight slot. Backs the atomic `claimForIssue` guard
   * that lets exactly one concurrent same-key retry cross the provider boundary.
   */
  @Column({ type: 'timestamptz', nullable: true })
  leaseExpiresAt!: Date | null;

  /**
   * Neutral denormalized flag: did the buyer carry a tax identifier at issue
   * time (#1202)? Backs the `taxId=with|without` list filter without joining to
   * the Order. Not "nip" — a presence boolean. Defaults `false` for legacy rows.
   */
  @Column({ type: 'boolean', default: false })
  hasBuyerTaxId!: boolean;

  /**
   * The buyer tax identity frozen at issue time (#3188). Three-state, encoded
   * exactly as `order_records.buyerTaxId`: `NULL` = not asserted, `''` =
   * asserted-none, otherwise the id. Decode with `decodeBuyerTaxIdColumn`; a
   * bare `IS NOT NULL` reads the middle state wrong.
   *
   * Deliberately NOT indexed: the `taxId=with|without` filter is served by the
   * `hasBuyerTaxId` boolean beside it, and nothing filters or sorts on the
   * value itself.
   */
  @Column({ type: 'text', nullable: true })
  buyerTaxId!: string | null;

  /**
   * How many of this document's lines the provider could not link to its own
   * catalogue and issued as free text — see
   * `IssueInvoiceResult.unlinkedCatalogueLines`.
   *
   * `NULL` means the provider does not report linkage (most do not), which is
   * a different statement from `0`, "every line was linked". Not indexed: it is
   * read through the invoice projection the order surfaces already load, and
   * nothing filters or sorts on it — promoting it to a queryable order-level
   * axis is the answer if operators ever need a worklist.
   */
  @Column({ type: 'integer', nullable: true })
  unlinkedCatalogueLines!: number | null;

  /**
   * Whether the goods this document billed for left the warehouse in the
   * provider's own books (#3365 audit). Four states, and a surface must branch
   * on THIS rather than on the number's nullability - the number is
   * legitimately absent on three of them. See {@link WarehouseRelease}.
   *
   * `NULL` = this provider does not report a release at all.
   */
  @Column({ type: 'varchar', length: 20, nullable: true })
  warehouseReleaseOutcome!: WarehouseReleaseOutcome | null;

  /** The release document's own number, verbatim. Set only when released. */
  @Column({ type: 'text', nullable: true })
  warehouseReleaseNumber!: string | null;

  /**
   * Neutral issued-document content snapshot (§7.3), captured at issue time.
   * `null` until a document is issued (or when the adapter surfaces no content).
   */
  @Column({ type: 'jsonb', nullable: true })
  documentContent!: IssuedDocumentContent | null;

  /**
   * Neutral persisted source document (PL/KSeF: the FA(3) XML) — provider MIME +
   * base64 bytes — captured at issue time so `GET .../document?kind=source`
   * re-serves it without a provider round-trip. `null` until issued (or when the
   * adapter surfaces no source document).
   */
  @Column({ type: 'jsonb', nullable: true })
  sourceDocument!: StoredDocument | null;

  /**
   * Base64URL SHA-256 of the `sourceDocument` bytes (#3620), written with it at
   * issue time. `null` for rows issued before the column existed.
   */
  @Column({ type: 'text', nullable: true })
  sourceDocumentHash!: string | null;

  /** 0-based attempt at this (connection, order) invoice (#3960). */
  @Column({ type: 'int', default: 0 })
  attempt!: number;

  /**
   * The refused attempt this one follows (#3960). Unique when set, so a refused
   * invoice has at most one successor.
   */
  @Column({ type: 'uuid', nullable: true })
  previousAttemptId!: string | null;

  /** Provider task reference of an in-doubt asynchronous attempt (#4624). */
  @Column({ type: 'text', nullable: true })
  providerTaskRef!: string | null;

  /**
   * Neutral issuance-time line snapshot (#1297) — `{ buyer, currency, lines }`
   * as issued, so a later correction diffs its deltas against the issued lines
   * rather than the order's current state. `null` for pre-migration rows.
   */
  @Column({ type: 'jsonb', nullable: true })
  issuedLineSnapshot!: IssuedLineSnapshot | null;

  /**
   * The numbering series this document's `documentNumber` was allocated from
   * (#1575) — `null` for a provider that numbers documents itself (not a
   * `DocumentNumberConsumer`). No FK: a detached series never orphans records.
   */
  @Column({ type: 'uuid', nullable: true })
  numberingSeriesId!: string | null;

  /**
   * The OpenLinker-allocated legal document number (#1575). `null` for a
   * non-`DocumentNumberConsumer` provider (the provider's own number lives on
   * `providerInvoiceNumber` instead). Persisted atomically with the series
   * advance; immutable once assigned.
   */
  @Column({ type: 'text', nullable: true })
  documentNumber!: string | null;

  /**
   * The sequence integer allocated from {@link numberingSeriesId} for this
   * document's {@link documentNumber} (#8, gap-audit). Persisted atomically with
   * the series advance so gaps are detectable BY INTEGER (a consumed seq whose
   * record ended terminal-non-issued, or a skipped integer) rather than by
   * parsing the rendered number. `null` for a provider that numbers documents
   * itself (no OL allocation). Immutable once assigned.
   */
  @Column({ type: 'integer', nullable: true })
  allocatedSeq!: number | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
