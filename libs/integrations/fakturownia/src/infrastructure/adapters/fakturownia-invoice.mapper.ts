/**
 * Fakturownia Invoice Mapper
 *
 * Pure mapping between the neutral invoicing commands and Fakturownia's wire
 * shapes, plus the checks made before any request. Fakturownia accepts an
 * unknown VAT rate and an unknown currency (live check 2026-12-11), so a bad
 * value has to be refused here or it ends up on a tax document.
 *
 * Refusal reasons are shown to the operator, so they name a line by position,
 * never by its text, and carry no buyer data.
 *
 * @module libs/integrations/fakturownia/src/infrastructure/adapters
 */
import {
  isFractionalTaxRateNotation,
  parseTaxRatePercent,
  type BuyerProfile,
  type CorrectionLine,
  type InvoiceAnnotations,
  type InvoiceLine,
  type IssuedDocumentLineAmounts,
  type IssuedDocumentSeller,
  type RegulatoryClearanceResult,
} from '@openlinker/core/invoicing';
import { FakturowniaRefusedError } from '../../domain/exceptions/fakturownia-refused.error';
import type {
  FakturowniaBuyerFields,
  FakturowniaCorrectionPositionRequest,
  FakturowniaGovFields,
  FakturowniaInvoice,
  FakturowniaPosition,
  FakturowniaPositionRequest,
  FakturowniaTaxNoKind,
} from '../../domain/types/fakturownia-api.types';
import type { FakturowniaConnectionConfig } from '../../domain/types/fakturownia-connection.types';

const SUPPORTED_TAX_RATES: readonly string[] = ['23', '8', '5', '0', 'zw', 'np', 'oo'];
/** KSeF's own limits; Fakturownia accepts longer values and KSeF then refuses them. */
const MAX_ITEM_NAME_LENGTH = 256;
export const MAX_CORRECTION_REASON_LENGTH = 256;
const DEFAULT_UNIT = 'szt.';

const EU_COUNTRIES: ReadonlySet<string> = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU',
  'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PT', 'RO', 'SE', 'SI', 'SK',
]);

function round2(value: number): number {
  return Math.round((value + Number.EPSILON * Math.sign(value)) * 100) / 100;
}

function charCount(value: string): number {
  return [...value].length;
}

// --- checks -----------------------------------------------------------------

export function resolveCurrency(currency: string | null | undefined): string {
  const code = (currency ?? '').trim().toUpperCase();
  if (!Intl.supportedValuesOf('currency').includes(code)) {
    throw new FakturowniaRefusedError(
      'Unsupported currency: the document needs a valid ISO 4217 currency code, such as PLN or EUR.'
    );
  }
  return code;
}

export function resolveTaxRate(taxRate: string, lineNumber: number): string {
  const trimmed = taxRate.trim().toLowerCase();
  // '23.00' is the same rate as '23'. Anything else stays as written and is refused
  // below: core's parser would throw on '0.23' and read '8,5' as 8.
  const isPercent = /^\d+(\.\d+)?$/.test(trimmed) && !isFractionalTaxRateNotation(trimmed);
  const code = isPercent ? String(parseTaxRatePercent(trimmed)) : trimmed;
  if (!SUPPORTED_TAX_RATES.includes(code)) {
    throw new FakturowniaRefusedError(
      code === ''
        ? `Line ${lineNumber} has no VAT rate. Set it on the product in the shop, then issue again.`
        : `Line ${lineNumber} has a VAT rate Fakturownia invoices cannot use here. Allowed: ${SUPPORTED_TAX_RATES.join(', ')}.`
    );
  }
  return code;
}

function toPosition(line: InvoiceLine, lineNumber: number): FakturowniaPositionRequest {
  if (charCount(line.name) > MAX_ITEM_NAME_LENGTH) {
    throw new FakturowniaRefusedError(
      `The name of line ${lineNumber} is longer than ${MAX_ITEM_NAME_LENGTH} characters, the KSeF limit. Shorten it and issue again.`
    );
  }
  return {
    name: line.name,
    quantity: line.quantity,
    quantity_unit: line.unit?.trim() || DEFAULT_UNIT,
    total_price_gross: round2(line.quantity * line.unitPriceGross),
    tax: resolveTaxRate(line.taxRate, lineNumber),
  };
}

export function toPositions(lines: readonly InvoiceLine[]): FakturowniaPositionRequest[] {
  return lines.map((line, index) => toPosition(line, index + 1));
}

/**
 * One position per CHANGED line: the difference, with the line before and after.
 * A line that changes nothing is dropped, and a correction left with none is
 * refused: Fakturownia would issue a real correction for 0,00.
 */
export function toCorrectionPositions(
  original: readonly InvoiceLine[],
  corrections: readonly CorrectionLine[]
): FakturowniaCorrectionPositionRequest[] {
  const seen = new Set<number>();
  const positions: FakturowniaCorrectionPositionRequest[] = [];
  for (const { originalLineNumber, newQuantity, newUnitPriceGross } of corrections) {
    const line = original[originalLineNumber - 1];
    if (line === undefined) {
      throw new FakturowniaRefusedError(
        `Line ${originalLineNumber} does not exist on the corrected document.`
      );
    }
    if (seen.has(originalLineNumber)) {
      throw new FakturowniaRefusedError(`Line ${originalLineNumber} is corrected more than once.`);
    }
    seen.add(originalLineNumber);

    const before = toPosition(line, originalLineNumber);
    const after = toPosition(
      {
        ...line,
        quantity: newQuantity ?? line.quantity,
        unitPriceGross: newUnitPriceGross ?? line.unitPriceGross,
      },
      originalLineNumber
    );
    if (
      before.quantity === after.quantity &&
      before.total_price_gross === after.total_price_gross
    ) {
      continue;
    }
    positions.push({
      ...before,
      quantity: Number((after.quantity - before.quantity).toFixed(6)),
      total_price_gross: round2(after.total_price_gross - before.total_price_gross),
      kind: 'correction',
      correction_before_attributes: { ...before, kind: 'correction_before' },
      correction_after_attributes: { ...after, kind: 'correction_after' },
    });
  }
  if (positions.length === 0) {
    throw new FakturowniaRefusedError('The correction does not change any line.');
  }
  return positions;
}

/** The document-level fields `zw`, `np` and `oo` lines need, or a refusal naming the setting. */
export function toTaxBasisFields(
  positions: readonly FakturowniaPositionRequest[],
  buyerCountry: string,
  annotations: InvoiceAnnotations | undefined,
  config: FakturowniaConnectionConfig
): { exempt_tax_kind?: string; np_tax_kind?: string; reverse_charge?: boolean } {
  const rates = new Set(positions.map((position) => position.tax));
  const fields: { exempt_tax_kind?: string; np_tax_kind?: string; reverse_charge?: boolean } = {};

  if (rates.has('zw')) {
    const basis = [
      annotations?.exemptionBasis?.text,
      annotations?.exemptionLegalBasis,
      config.annotationsDefault?.exemptionBasis?.text,
    ]
      .map((text) => text?.trim())
      .find((text) => text);
    if (!basis) {
      throw new FakturowniaRefusedError(
        'A line is VAT exempt (zw), which needs a legal basis. Set "Legal basis for VAT exemption" on the Fakturownia connection, then issue again.',
        'connection-setup'
      );
    }
    fields.exempt_tax_kind = basis;
  }

  if (rates.has('np')) {
    if (!config.npTaxKind) {
      throw new FakturowniaRefusedError(
        'A line is outside Polish VAT (np), which needs a reason. Set "Reason for the np rate" on the Fakturownia connection, then issue again.',
        'connection-setup'
      );
    }
    fields.np_tax_kind = config.npTaxKind;
  }

  // Fakturownia forces ONE rate on every line of a reverse-charge document
  // (`oo` for a Polish buyer, `np` otherwise), so the flag is sent only when
  // every line already has that rate and nothing can be overwritten.
  const only = rates.size === 1 ? [...rates][0] : undefined;
  if (
    (only === 'oo' && buyerCountry === 'PL') ||
    (only === 'np' && buyerCountry !== 'PL' && config.npTaxKind === 'export_service_eu')
  ) {
    fields.reverse_charge = true;
  }
  return fields;
}

// --- buyer ------------------------------------------------------------------

function toTaxNumber(
  buyer: BuyerProfile,
  country: string
): Pick<FakturowniaBuyerFields, 'buyer_tax_no' | 'buyer_tax_no_kind'> {
  const raw = buyer.taxId?.value.replace(/[\s-]/g, '').toUpperCase() ?? '';
  if (raw === '') return { buyer_tax_no: '', buyer_tax_no_kind: 'empty' };

  const nip = raw.replace(/^PL/, '');
  const scheme = buyer.taxId?.scheme?.trim().toLowerCase();
  let kind: FakturowniaTaxNoKind;
  if (scheme === 'pl-nip') kind = '';
  else if (scheme === 'eu-vat' || scheme === 'eu-vat-id') kind = 'nip_ue';
  else if (scheme) kind = 'other';
  // Untagged (ADR-073: the adapter supplies the tag). A ten-digit number is a
  // Polish NIP; an EU buyer's number that starts with their own country's VAT
  // prefix is an EU VAT number; nothing else proves either, so it is `other`.
  else if (country === 'PL' || /^\d{10}$/.test(nip)) kind = '';
  else if (EU_COUNTRIES.has(country) && raw.startsWith(country === 'GR' ? 'EL' : country)) kind = 'nip_ue';
  else kind = 'other';
  return { buyer_tax_no: kind === '' ? nip : raw, buyer_tax_no_kind: kind };
}

export function toBuyerFields(buyer: BuyerProfile): FakturowniaBuyerFields {
  const country = buyer.address.countryIso2.trim().toUpperCase();
  const [firstName, ...rest] = buyer.name.trim().split(/\s+/);
  const isPerson = !buyer.isCompany;
  return {
    buyer_company: !isPerson,
    buyer_name: buyer.name,
    // KSeF wants a private person's name in two parts.
    ...(isPerson && rest.length > 0
      ? { buyer_first_name: firstName, buyer_last_name: rest.join(' ') }
      : {}),
    ...toTaxNumber(buyer, country),
    buyer_street: [buyer.address.line1, buyer.address.line2].filter(Boolean).join(', '),
    buyer_post_code: buyer.address.postalCode,
    buyer_city: buyer.address.city,
    buyer_country: country,
    ...(buyer.email ? { buyer_email: buyer.email } : {}),
  };
}

// --- reads ------------------------------------------------------------------

const SERVER_ERROR_DETAIL =
  'KSeF returned a server error and Fakturownia does not retry by itself. Open the document in Fakturownia and send it to KSeF again.';
const MAX_CLEARANCE_DETAIL_LENGTH = 1000;

function toErrorDetail(messages: FakturowniaGovFields['gov_error_messages']): string | null {
  const text = (Array.isArray(messages) ? messages.join('; ') : (messages ?? '')).trim();
  return text === '' ? null : text.slice(0, MAX_CLEARANCE_DETAIL_LENGTH);
}

/**
 * Every documented `gov_status`, with or without the test-mode `demo_` prefix.
 * `null` means the document never went to KSeF, so it is `not-applicable` and
 * must never read as sent. A status this build does not know keeps being polled.
 */
export function toClearance(fields: FakturowniaGovFields): RegulatoryClearanceResult {
  const status = fields.gov_status?.replace(/^demo_/, '') ?? null;
  const detail = toErrorDetail(fields.gov_error_messages);
  switch (status) {
    case 'ok':
      return { regulatoryStatus: 'accepted', clearanceReference: fields.gov_id ?? null };
    case null:
    case '':
    case 'not_applicable':
    case 'not_connected':
      return { regulatoryStatus: 'not-applicable', clearanceReference: null };
    case 'send_error':
    case 'offline_error':
    case 'duplicate_error':
      return { regulatoryStatus: 'rejected', clearanceReference: null, clearanceDetail: detail };
    case 'blocked_403_error':
      return {
        regulatoryStatus: 'rejected',
        clearanceReference: null,
        clearanceDetail:
          detail ?? 'Fakturownia has no permission to send documents to KSeF for this company.',
      };
    case 'server_error':
      return {
        regulatoryStatus: 'submitted',
        clearanceReference: null,
        clearanceDetail: SERVER_ERROR_DETAIL,
      };
    default:
      return { regulatoryStatus: 'submitted', clearanceReference: fields.gov_id ?? null };
  }
}

function amount(value: string | null | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Fakturownia computes net and tax, so its own figures are what the record keeps. */
export function toDocumentLines(
  positions: readonly FakturowniaPosition[] | null | undefined
): IssuedDocumentLineAmounts[] | undefined {
  if (!positions?.length) return undefined;
  return positions.map((position, index) => ({
    lineNumber: index + 1,
    unitNet: amount(position.price_net),
    net: amount(position.total_price_net),
    tax: amount(position.total_price_tax),
    gross: amount(position.total_price_gross),
  }));
}

export function toSeller(invoice: FakturowniaInvoice): IssuedDocumentSeller | undefined {
  if (!invoice.seller_name || !invoice.seller_tax_no) return undefined;
  return {
    name: invoice.seller_name,
    taxId: { scheme: 'pl-nip', value: invoice.seller_tax_no },
    address: {
      line1: invoice.seller_street ?? '',
      line2: null,
      city: invoice.seller_city ?? '',
      postalCode: invoice.seller_post_code ?? '',
      countryIso2: invoice.seller_country || 'PL',
    },
  };
}
