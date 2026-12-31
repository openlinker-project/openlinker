/**
 * Fakturownia Connection Types
 *
 * Non-secret config and credential shapes of a Fakturownia connection.
 *
 * @module libs/integrations/fakturownia/src/domain/types
 */
import type { ExemptionBasis } from '@openlinker/core/invoicing';

export interface FakturowniaCredentials {
  apiToken: string;
}

export const FakturowniaPaymentMethodValues = ['transfer', 'cash', 'card'] as const;
export type FakturowniaPaymentMethod = (typeof FakturowniaPaymentMethodValues)[number];

/** `np_tax_kind`: why a line is outside Polish VAT. Fakturownia's own two values. */
export const FakturowniaNpTaxKindValues = ['export_service', 'export_service_eu'] as const;
export type FakturowniaNpTaxKind = (typeof FakturowniaNpTaxKindValues)[number];

/** Snapshot of the picked account; the number is what goes on transfer invoices. */
export interface FakturowniaBankAccountSnapshot {
  id: string;
  accountNumber: string;
  bankName: string;
}

export interface FakturowniaConnectionConfig {
  subdomain?: string;
  /** Used when the order does not say how the buyer pays. Absent = transfer. */
  defaultPaymentMethod?: FakturowniaPaymentMethod | null;
  bankAccount?: FakturowniaBankAccountSnapshot | null;
  /** The seller's standing legal basis for `zw` lines; same shape as on a KSeF connection. */
  annotationsDefault?: { exemptionBasis?: ExemptionBasis | null } | null;
  npTaxKind?: FakturowniaNpTaxKind | null;
}
