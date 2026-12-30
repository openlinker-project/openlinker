/**
 * Fakturownia API Types
 *
 * The parts of the REST wire shapes this plugin reads and writes. Responses
 * carry money as decimal strings. The write type has no `client_id` on purpose:
 * with it Fakturownia ignores the buyer sent and prints the old client card.
 *
 * @module libs/integrations/fakturownia/src/domain/types
 */
export interface FakturowniaPosition {
  name?: string | null;
  tax?: string | null;
  quantity?: string | null;
  price_net?: string | null;
  total_price_net?: string | null;
  total_price_tax?: string | null;
  total_price_gross?: string | null;
}

export interface FakturowniaGovFields {
  gov_status?: string | null;
  gov_id?: string | null;
  gov_error_messages?: string[] | string | null;
}

export interface FakturowniaInvoice extends FakturowniaGovFields {
  id: number;
  number?: string | null;
  kind?: string | null;
  oid?: string | null;
  issue_date?: string | null;
  sell_date?: string | null;
  created_at?: string | null;
  seller_name?: string | null;
  seller_tax_no?: string | null;
  seller_street?: string | null;
  seller_post_code?: string | null;
  seller_city?: string | null;
  seller_country?: string | null;
  positions?: FakturowniaPosition[] | null;
}

export interface FakturowniaPositionRequest {
  name: string;
  quantity: number;
  quantity_unit: string;
  total_price_gross: number;
  tax: string;
}

export interface FakturowniaCorrectionPositionRequest extends FakturowniaPositionRequest {
  kind: 'correction';
  correction_before_attributes: FakturowniaPositionRequest & { kind: 'correction_before' };
  correction_after_attributes: FakturowniaPositionRequest & { kind: 'correction_after' };
}

/** Fakturownia's `buyer_tax_no_kind`; the empty string is a Polish NIP. */
export type FakturowniaTaxNoKind = '' | 'nip_ue' | 'other' | 'empty';

export interface FakturowniaBuyerFields {
  buyer_company: boolean;
  buyer_name: string;
  buyer_first_name?: string;
  buyer_last_name?: string;
  buyer_tax_no: string;
  buyer_tax_no_kind: FakturowniaTaxNoKind;
  buyer_street: string;
  buyer_post_code: string;
  buyer_city: string;
  buyer_country: string;
  buyer_email?: string;
}

export interface FakturowniaInvoiceRequest extends FakturowniaBuyerFields {
  kind: 'vat' | 'correction';
  oid?: string;
  oid_unique?: 'yes';
  issue_date: string;
  sell_date?: string;
  currency: string;
  payment_type?: string;
  bank_accounts?: { bank_account_number: string }[];
  exempt_tax_kind?: string;
  np_tax_kind?: string;
  reverse_charge?: boolean;
  invoice_id?: string;
  from_invoice_id?: string;
  correction_reason?: string;
  positions: FakturowniaPositionRequest[] | FakturowniaCorrectionPositionRequest[];
}

export interface FakturowniaBankAccount {
  id: number;
  bank_name?: string | null;
  bank_account_number?: string | null;
  bank_account_version_departments?:
    | { department_id: number; show_on_invoice?: boolean; main_on_department?: boolean }[]
    | null;
}
