/**
 * wFirma Connection Types
 *
 * Non-secret config and credential shapes of a wFirma connection.
 *
 * @module libs/integrations/wfirma/src/domain/types
 */
export interface WfirmaCredentials {
  accessKey: string;
  secretKey: string;
  /** Issued by wFirma support to the application, not created in the panel. */
  appKey: string;
}

/** wFirma's own `paymentmethod` values that make sense as a default. */
export const WfirmaPaymentMethodValues = ['transfer', 'cash', 'payment_card'] as const;
export type WfirmaPaymentMethod = (typeof WfirmaPaymentMethodValues)[number];

/** Snapshot of the picked account; the id is what goes on transfer invoices. */
export interface WfirmaBankAccountSnapshot {
  id: string;
  accountNumber: string;
  bankName: string;
}

export interface WfirmaConnectionConfig {
  /** One wFirma user can have many companies, so every call names the company. */
  companyId?: string;
  /** Used when the order does not say how the buyer pays. Absent = transfer. */
  defaultPaymentMethod?: WfirmaPaymentMethod | null;
  bankAccount?: WfirmaBankAccountSnapshot | null;
}

/** The company id as wFirma writes it, or `null`. */
export function parseWfirmaCompanyId(value: unknown): string | null {
  const id = typeof value === 'string' ? value.trim() : '';
  return /^[1-9]\d{0,18}$/.test(id) ? id : null;
}
