/**
 * wFirma API Types
 *
 * The parts of the JSON wire shapes this plugin reads and writes, taken from
 * wFirma's API reference. wFirma quotes scalars inconsistently, so an id or an
 * amount can arrive as a string or a number.
 *
 * @module libs/integrations/wfirma/src/domain/types
 */
export type WfirmaScalar = string | number | null;

/** Lists arrive as `{"0": {...}, "1": {...}, "parameters": {...}}`. */
export type WfirmaCollection = Record<string, unknown>;

export interface WfirmaInvoiceContent {
  id?: WfirmaScalar;
  parent_id?: WfirmaScalar;
  parent?: { id?: WfirmaScalar } | null;
  name?: string | null;
  count?: WfirmaScalar;
  netto?: WfirmaScalar;
  brutto?: WfirmaScalar;
}

export interface WfirmaKsefFields {
  ksef_reference_number?: WfirmaScalar;
  ksef_status?: WfirmaScalar;
  ksef_registration_date?: WfirmaScalar;
}

export interface WfirmaInvoice extends WfirmaKsefFields {
  id?: WfirmaScalar;
  parent_id?: WfirmaScalar;
  parent?: { id?: WfirmaScalar } | null;
  type?: string | null;
  fullnumber?: string | null;
  id_external?: WfirmaScalar;
  date?: string | null;
  disposaldate?: string | null;
  total?: WfirmaScalar;
  /** How many corrections wFirma holds for this document. */
  corrections?: WfirmaScalar;
  invoicecontents?: WfirmaCollection | null;
}

export type WfirmaTaxIdType = 'nip' | 'vat' | 'custom' | 'none';

export interface WfirmaContractorRequest {
  name: string;
  street: string;
  zip: string;
  city: string;
  country: string;
  tax_id_type: WfirmaTaxIdType;
  nip: string;
}

export interface WfirmaLineRequest {
  name: string;
  unit?: string;
  count: string;
  price: string;
  vat?: string;
  /** On a correction: the line of the last document that this one changes. */
  parent_id?: string;
}

export interface WfirmaInvoiceRequest {
  type: 'normal' | 'correction';
  /** Prices are gross; wFirma computes net and tax. */
  price_type: 'brutto';
  id_external: string;
  parent_id?: string;
  /** On a correction: the reason. */
  description?: string;
  date: string;
  disposaldate?: string;
  paymentdate: string;
  paymentmethod: string;
  currency: string;
  company_account?: { id: string };
  contractor: WfirmaContractorRequest;
  lines: WfirmaLineRequest[];
}

export interface WfirmaCompanyAccount {
  id?: WfirmaScalar;
  name?: string | null;
  bank_name?: string | null;
  number?: string | null;
}

export function wfirmaText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

/** The records of a list answer, in order, without its `parameters` entry. */
export function wfirmaRecords<T>(collection: unknown, name: string): T[] {
  if (typeof collection !== 'object' || collection === null) return [];
  return Object.values(collection as Record<string, unknown>).flatMap((entry) => {
    const record =
      typeof entry === 'object' && entry !== null
        ? (entry as Record<string, unknown>)[name]
        : undefined;
    return typeof record === 'object' && record !== null ? [record as T] : [];
  });
}

/** The id of the document or line this one corrects; wFirma can nest it under `parent`. */
export function wfirmaParentId(node: Pick<WfirmaInvoice, 'parent_id' | 'parent'>): string {
  const id = wfirmaText(node.parent_id) || wfirmaText(node.parent?.id);
  return id === '0' ? '' : id;
}
