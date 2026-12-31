/**
 * Invoicing Bounded Context — Public Surface
 *
 * Exports domain types/entities/exceptions/ports, the repository token, and the
 * NestJS module. Country-agnostic by design (ADR-026) — no country/regulatory
 * concept crosses this barrel. ORM entities are infrastructure detail and are
 * deliberately NOT exported (no cross-context consumer needs them yet, #594).
 *
 * @module libs/core/src/invoicing
 */
export * from './domain/types/invoicing.types';
export * from './domain/types/stored-document-hash.types';
export * from './domain/domain-services/invoice-failure-classification.domain-service';
export { buildOriginalDocumentFromIssuedRecord } from './domain/domain-services/invoice-original-document.domain-service';
export * from './domain/types/invoice-numbering.types';
export * from './domain/types/numbering-audit.types';
export {
  renderInvoiceNumber,
  validateNumberingPattern,
  assertValidNumberingPattern,
  assertDocumentNumberWithinLength,
  computePeriodKey,
} from './domain/numbering/invoice-number-pattern';
export {
  InvoiceTriggerModelValues,
  parseTriggerModel,
  resolveTriggerModelForKind,
  describeInvalidTriggerModels,
  isInBatchRun,
  TriggerModelSourceValues,
} from './domain/types/invoice-trigger.types';
export type {
  AutoIssueBatchRunScope,
  AutoIssueOptions,
  InvoiceTriggerModel,
  ResolvedTriggerModel,
  TriggerModelSource,
} from './domain/types/invoice-trigger.types';
export { normalizeShippingLineName } from './domain/types/shipping-line-label.types';
// A missing per-line tax rate holds the document (#2248, ADR-063 § 6).
export {
  describeMissingTaxRate,
  findMissingTaxRate,
  findOrderTaxRateGap,
} from './domain/types/order-tax-rate-gate.types';
export type {
  MissingTaxRateFinding,
  TaxRateGateBasketLine,
  TaxRateGateLine,
} from './domain/types/order-tax-rate-gate.types';
export { MissingTaxRateException } from './domain/exceptions/missing-tax-rate.exception';
// Canonical percent-as-string tax-rate notation (#2247).
export {
  FractionalTaxRateNotationError,
  isFractionalTaxRateNotation,
  parseTaxRatePercent,
  taxRatePercentToFraction,
  assertPercentTaxRateNotation,
} from './domain/types/tax-rate-notation.types';
export * from './domain/entities/buyer-profile.entity';
export * from './domain/entities/invoice-record.entity';
export * from './domain/entities/invoice-numbering-series.entity';
export * from './domain/ports/invoicing.port';
// Re-exports both `DocumentNumberConsumer` and `isDocumentNumberConsumer` (#1575).
export * from './domain/ports/capabilities/document-number-consumer.capability';
export * from './domain/ports/capabilities/pending-document-resolver.capability';
export * from './domain/types/pending-document.types';
export * from './domain/ports/capabilities/buyer-identity-corrector.capability';
// Re-exports both `RegulatoryStatusReader` and `isRegulatoryStatusReader`.
export * from './domain/ports/capabilities/regulatory-status-reader.capability';
// Re-exports both `PaymentStatusReader` and `isPaymentStatusReader` (#1354).
export * from './domain/ports/capabilities/payment-status-reader.capability';
// Re-exports both `PaymentMarker` and `isPaymentMarker` (#1362).
export * from './domain/ports/capabilities/payment-marker.capability';
export * from './domain/ports/capabilities/regulatory-transmitter.capability';
export * from './domain/ports/capabilities/regulatory-resubmitter.capability';
// Re-exports both `OfflineResubmitter` and `isOfflineResubmitter` (#1700).
export * from './domain/ports/capabilities/offline-resubmitter.capability';
// Re-exports both `RegulatoryRecordLocator` and `isRegulatoryRecordLocator` (#1700).
export * from './domain/ports/capabilities/regulatory-record-locator.capability';
export * from './domain/ports/capabilities/correction-issuer.capability';
export * from './domain/ports/capabilities/regulatory-document-reader.capability';
export * from './domain/ports/capabilities/regulatory-verification-link-reader.capability';
export * from './domain/ports/capabilities/bank-accounts-reader.capability';
export * from './domain/ports/capabilities/bank-account-default-setter.capability';
export * from './domain/ports/capabilities/invoice-email-sender.capability';
export * from './domain/ports/invoice-record-repository.port';
export * from './domain/ports/invoice-numbering-series-repository.port';
export * from './domain/ports/invoice-number-gap-note-repository.port';
export * from './domain/exceptions/invoice-record-not-found.exception';
export * from './domain/exceptions/duplicate-invoice-record.exception';
export * from './domain/exceptions/order-already-invoiced.exception';
export * from './domain/exceptions/order-already-has-fiscal-receipt.exception';
export * from './domain/exceptions/invoice-issue-contended.exception';
export * from './domain/exceptions/missing-numbering-series.exception';
export * from './domain/exceptions/duplicate-document-number.exception';
export * from './domain/exceptions/document-number-too-long.exception';
export * from './domain/exceptions/invalid-numbering-pattern.exception';
export * from './domain/exceptions/invoice-numbering-series-not-found.exception';
export * from './domain/exceptions/numbering-gap-note-reason-required.exception';
export * from './domain/exceptions/source-document-immutable.error';
export { InvalidBuyerProfileError } from './application/mappers/errors/invalid-buyer-profile.error';
export { InvalidInvoiceLineError } from './application/mappers/errors/invalid-invoice-line.error';
export { UnsupportedPriceTreatmentError } from './application/mappers/errors/unsupported-price-treatment.error';
export * from './domain/exceptions/unsupported-regulatory-document-kind.error';
export * from './domain/exceptions/regulatory-document-not-ready.error';
export {
  toIssueInvoiceCommand,
  OrderToIssueInvoiceCommandInput,
} from './application/mappers/order-to-issue-invoice-command.mapper';
export { IInvoiceService, IssueInvoiceOptions } from './application/services/invoice.service.interface';
export { InvoiceService } from './application/services/invoice.service';
// Per-order issuance lock key + TTL (#2047), reused verbatim by
// FiscalRegistrationService (#2157) so both write paths serialize under the
// SAME lock key — see docs/architecture-overview.md § Invoicing.
export { invoiceIssueLockKey, INVOICE_ISSUE_LOCK_TTL_MS } from './application/services/invoice-issue-lock';
export type { IAutoIssueTriggerService } from './application/services/auto-issue-trigger.service.interface';
export {
  AutoIssueTriggerService,
  AUTO_ISSUE_RETRY_BUDGET,
} from './application/services/auto-issue-trigger.service';
export type {
  IRegulatoryStatusReconciliationService,
  RegulatoryStatusReconcileOptions,
  RegulatoryStatusReconcileResult,
} from './application/services/regulatory-status-reconciliation.service.interface';
export { RegulatoryStatusReconciliationService } from './application/services/regulatory-status-reconciliation.service';
export type {
  IOfflineResubmissionService,
  OfflineResubmissionOptions,
  OfflineResubmissionResult,
} from './application/services/offline-resubmission.service.interface';
export { OfflineResubmissionService } from './application/services/offline-resubmission.service';
export type { IInvoiceAttachmentService } from './application/services/invoice-attachment.service.interface';
export { InvoiceAttachmentService } from './application/services/invoice-attachment.service';
export * from './domain/types/invoice-attachment.types';
export type {
  IPendingRecoveryService,
  PendingRecoveryOptions,
  PendingRecoveryResult,
} from './application/services/pending-recovery.service.interface';
export { PendingRecoveryService } from './application/services/pending-recovery.service';
export type {
  IPaymentStatusRefreshService,
  PaymentStatusRefreshOutcome,
  PaymentStatusRefreshResult,
} from './application/services/payment-status-refresh.service.interface';
export { PaymentStatusRefreshOutcomeValues } from './application/services/payment-status-refresh.service.interface';
export { PaymentStatusRefreshService } from './application/services/payment-status-refresh.service';
export type { INumberingAuditService } from './application/services/numbering-audit.service.interface';
export { NumberingAuditService } from './application/services/numbering-audit.service';
export type { INumberingSeriesService } from './application/services/numbering-series.service.interface';
export { NumberingSeriesService } from './application/services/numbering-series.service';
export * from './invoicing.tokens';
export { InvoicingModule } from './invoicing.module';
// #3960 - one derivation of the invoice exactly-once key and its retry root.
export * from './domain/types/invoice-idempotency-key.types';
export { withAccountIssuers } from './domain/account-issuers';
export { keepDocumentWithinSalesSpace } from './domain/keep-document-within-sales-space';
