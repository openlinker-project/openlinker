/**
 * Invoice Record Response DTO (#1119, #1224)
 *
 * Outbound projection of an `InvoiceRecord`. Fields are enumerated explicitly
 * (never spread from the entity) so the response surface is intentional. Two
 * entity fields are DELIBERATELY EXCLUDED:
 *   - `idempotencyKey` — caller dedup secret, not part of the read contract.
 *   - `errorMessage`   — INTERNAL-ONLY, PII-tainted diagnostic (may echo
 *                        provider buyer data). Never returned to API callers;
 *                        operators read it via the authenticated GET path only.
 *
 * Neutral (#1224, ADR-026) full-record view returned by `GET /invoices/:invoiceId`,
 * backing the FE invoice detail page. Mirrors the `InvoiceRecord` projection minus
 * infrastructure-only fields: `errorMessage`/`idempotencyKey` stay OMITTED, and
 * the rich issued-document content lives behind `GET /invoices/:invoiceId/content`.
 * No regime/provider vocabulary crosses here — `regulatoryStatus` is the neutral
 * CTC clearance lifecycle, `clearanceReference` an opaque authority reference.
 *
 * @module apps/api/src/invoicing/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  InvoiceFailureCode,
  InvoiceFailureMode,

  InvoiceRecord,
  WarehouseReleaseOutcome} from '@openlinker/core/invoicing';
import {
  InvoiceFailureCodeValues,
  InvoiceFailureModeValues,
  InvoiceStatus,
  InvoiceStatusValues,
  RegulatoryStatus,
  RegulatoryStatusValues,
  WarehouseReleaseOutcomeValues,
} from '@openlinker/core/invoicing';
import type { OrderSummary } from '@openlinker/core/orders';
import { decodeBuyerTaxIdColumn , BuyerTaxId} from '@openlinker/core/orders';
import { OrderSummaryProjectionDto } from '../../../orders/http/dto/order-summary-projection.dto';

export class InvoiceRecordResponseDto {
  @ApiProperty({ description: 'Internal invoice record id' })
  id!: string;

  @ApiProperty({ description: 'Invoicing connection id' })
  connectionId!: string;

  @ApiProperty({ description: 'Internal order id this document was issued for' })
  orderId!: string;

  @ApiProperty({ description: 'Provider identifier (open string, e.g. subiekt)' })
  providerType!: string;

  @ApiProperty({ description: 'Neutral document type (open-world)' })
  documentType!: string;

  // Reference the live const (not a hardcoded array) so the published enum can
  // never drift from InvoiceStatus — `issuing` (#1200) is a serializable value.
  @ApiProperty({ description: 'Issuance lifecycle status', enum: InvoiceStatusValues })
  status!: InvoiceStatus;

  @ApiProperty({ description: 'Provider-assigned document id', nullable: true })
  providerInvoiceId!: string | null;

  @ApiProperty({ description: 'Provider-assigned document number', nullable: true })
  providerInvoiceNumber!: string | null;

  @ApiProperty({
    enum: WarehouseReleaseOutcomeValues,
    nullable: true,
    description:
      'Whether the goods this document billed for left the warehouse in the provider own books. Only `not-released` is a claim that something is wrong: `released` is the ordinary success and its number is below, `not-applicable` means there was nothing to release, and null means this provider has no warehouse and never reports. Read the OUTCOME, never the number nullability - the number is legitimately absent on three of the four.',
  })
  warehouseReleaseOutcome!: WarehouseReleaseOutcome | null;

  @ApiProperty({
    description:
      'The release document number the provider created or detected (Subiekt: the WZ). Null unless the outcome is `released`.',
    nullable: true,
  })
  warehouseReleaseNumber!: string | null;

  @ApiProperty({
    enum: RegulatoryStatusValues,
    description: 'Neutral CTC clearance lifecycle status',
  })
  regulatoryStatus!: RegulatoryStatus;

  @ApiProperty({ description: 'Authority-assigned clearance reference', nullable: true })
  clearanceReference!: string | null;

  @ApiProperty({
    description:
      'Operator-facing clearance diagnostic (e.g. the authority rejection reason); ' +
      'null unless a rejection detail was captured (#1582)',
    nullable: true,
  })
  clearanceDetail!: string | null;

  @ApiProperty({ description: 'URL of the rendered document PDF', nullable: true })
  pdfUrl!: string | null;

  // W1 failure semantics — let the FE tell a re-attemptable `rejected` failure
  // (safe to retry) from an unsafe `in-doubt` one, and surface a cause-specific,
  // PII-free reason. `errorMessage` stays OMITTED (internal-only, PII-tainted).
  @ApiProperty({
    description: 'Neutral failure discriminator; null unless status is failed',
    enum: InvoiceFailureModeValues,
    nullable: true,
  })
  failureMode!: InvoiceFailureMode | null;

  @ApiProperty({
    description: 'Neutral machine-readable failure code; null unless status is failed',
    enum: InvoiceFailureCodeValues,
    nullable: true,
  })
  failureCode!: InvoiceFailureCode | null;

  @ApiProperty({
    description: 'Short, PII-free failure summary; null unless status is failed',
    nullable: true,
  })
  failureReason!: string | null;

  @ApiProperty({ description: 'When the document was issued (ISO 8601)', nullable: true })
  issuedAt!: string | null;

  @ApiProperty({ description: 'Record creation time (ISO 8601)' })
  createdAt!: string;

  @ApiProperty({ description: 'Record last-update time (ISO 8601)' })
  updatedAt!: string;

  @ApiProperty({
    nullable: true,
    type: OrderSummaryProjectionDto,
    description:
      "Order-identity projection (#1995) for the unified Order cell — null when no order record resolves for `orderId`, or its snapshot has no parseable items. Only populated on the list endpoint (`GET /invoices`); single-invoice reads pass null (not fetched there).",
  })
  orderSummary!: OrderSummaryProjectionDto | null;

  @ApiPropertyOptional({
    type: [String],
    description:
      'OTHER invoicing connections that also hold a record for this order (#2047). Populated ' +
      'only by `GET /orders/:orderId/invoice` called WITHOUT `connectionId`, and only when the ' +
      'list is non-empty — so its presence means one sale carries documents on more than one ' +
      'provider. The one-invoice-per-order guard makes that unreachable for newly issued ' +
      'documents, but rows that predate it still exist, and a read that returns only the latest ' +
      'record would otherwise hide exactly the duplicates worth looking at.',
  })
  otherInvoicingConnectionIds?: string[];

  @ApiPropertyOptional({
    description:
      'Whether the issued document can be printed (the provider renders it and the clearance is accepted). ' +
      'Present only on the order-scoped read (`GET /orders/:orderId/invoice`) and only for an issued record; ' +
      'absent elsewhere, where it was not asked. The bench documents read answers the same question with the same function.',
  })
  printable?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'A public link the authority gives the document when it cannot be rendered, so a person can print from it. ' +
      'Neutral URL, format is the adapter. Same presence rule as `printable`.',
  })
  verificationUrl?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Buyer tax id as it stood when this document was ISSUED (#3188) - THREE states, ' +
      'not two, matching the order detail exactly (#2599/#3180): the key is ABSENT when ' +
      'nothing was asserted, `null` when the source positively asserted the buyer has ' +
      'none, and a non-empty string, verbatim and unformatted, when the document carries ' +
      'one. FROZEN at issue rather than joined from the order, because an invoice is an ' +
      'immutable fiscal document while the order`s own column is rewritten by every ' +
      're-ingestion - a joined read could later show a number the issued document does ' +
      'not carry. It never claims more than the document does: an assertion carrying an ' +
      'id the document does not carry reads as not-asserted. `null` on every row issued ' +
      'before the column existed, since there is nothing to backfill it from. This is the ' +
      'value the `taxId=with|without` filter was already asking about and could not show.',
  })
  buyerTaxId?: BuyerTaxId;

  /**
   * @param orderSummary Batched order-identity projection (#1995), or `null`
   *   when not resolved for this call site. Required (not defaulted) so a
   *   future read path can't silently omit it.
   */
  static fromDomain(
    record: InvoiceRecord,
    orderSummary: OrderSummary | null,
  ): InvoiceRecordResponseDto {
    const dto = new InvoiceRecordResponseDto();
    dto.id = record.id;
    dto.connectionId = record.connectionId;
    dto.orderId = record.orderId;
    dto.providerType = record.providerType;
    dto.documentType = record.documentType;
    dto.status = record.status;
    dto.providerInvoiceId = record.providerInvoiceId;
    dto.providerInvoiceNumber = record.providerInvoiceNumber;
    dto.warehouseReleaseOutcome = record.warehouseReleaseOutcome;
    dto.warehouseReleaseNumber = record.warehouseReleaseNumber;
    dto.regulatoryStatus = record.regulatoryStatus;
    dto.clearanceReference = record.clearanceReference;
    dto.clearanceDetail = record.clearanceDetail;
    dto.pdfUrl = record.pdfUrl;
    dto.failureMode = record.failureMode;
    dto.failureCode = record.failureCode;
    dto.failureReason = record.failureReason;
    dto.issuedAt = record.issuedAt ? record.issuedAt.toISOString() : null;
    dto.createdAt = record.createdAt.toISOString();
    dto.updatedAt = record.updatedAt.toISOString();
    dto.orderSummary = orderSummary ? OrderSummaryProjectionDto.fromSummary(orderSummary) : null;
    // Decoded, never passed raw: `''` is the asserted-none state and a consumer
    // reading the column directly would misread it as an empty id.
    dto.buyerTaxId = decodeBuyerTaxIdColumn(record.buyerTaxId);
    return dto;
  }
}
