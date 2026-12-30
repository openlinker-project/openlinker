/**
 * wFirma Invoice Mapper
 *
 * Pure mapping between the neutral invoicing commands and wFirma's wire shapes,
 * plus the checks made before any request.
 *
 * Refusal reasons are shown to the operator, so they name a line by position,
 * never by its text, and carry no buyer data.
 *
 * @module libs/integrations/wfirma/src/infrastructure/adapters
 */
import {
  isFractionalTaxRateNotation,
  parseTaxRatePercent,
  type BuyerProfile,
  type CorrectionLine,
  type InvoiceLine,
  type IssuedDocumentLineAmounts,
  type RegulatoryClearanceResult,
} from '@openlinker/core/invoicing';
import { WfirmaRefusedError } from '../../domain/exceptions/wfirma-refused.error';
import {
  wfirmaRecords,
  wfirmaText,
  type WfirmaContractorRequest,
  type WfirmaInvoice,
  type WfirmaInvoiceContent,
  type WfirmaKsefFields,
  type WfirmaLineRequest,
  type WfirmaTaxIdType,
} from '../../domain/types/wfirma-api.types';

/** OpenLinker's rate code -> wFirma's. `oo` is left out: its wFirma code is not documented. */
const TAX_CODES: Readonly<Record<string, string>> = { '23': '23', '8': '8', '5': '5', '0': '0', np: 'NP' };
/** KSeF's own limits. */
const MAX_ITEM_NAME_LENGTH = 256;
export const MAX_CORRECTION_REASON_LENGTH = 256;
const DEFAULT_UNIT = 'szt.';

/**
 * How long "no KSeF data" still means "waiting". wFirma sends in batches a few
 * minutes after issuing, and core never asks again about `not-applicable`.
 */
const KSEF_WAIT_MS = 3 * 24 * 60 * 60 * 1000;

const EU_COUNTRIES: ReadonlySet<string> = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU',
  'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PT', 'RO', 'SE', 'SI', 'SK',
]);

// --- checks -----------------------------------------------------------------

export function resolveCurrency(currency: string | null | undefined): string {
  const code = (currency ?? '').trim().toUpperCase();
  if (!Intl.supportedValuesOf('currency').includes(code)) {
    throw new WfirmaRefusedError(
      'Unsupported currency: the document needs a valid ISO 4217 currency code, such as PLN or EUR.'
    );
  }
  return code;
}

export function resolveTaxCode(taxRate: string, lineNumber: number): string {
  const trimmed = taxRate.trim().toLowerCase();
  // '23.00' is the same rate as '23'. Anything else stays as written and is refused
  // below: core's parser would throw on '0.23' and read '8,5' as 8.
  const isPercent = /^\d+(\.\d+)?$/.test(trimmed) && !isFractionalTaxRateNotation(trimmed);
  const rate = isPercent ? String(parseTaxRatePercent(trimmed)) : trimmed;
  if (Object.hasOwn(TAX_CODES, rate)) return TAX_CODES[rate];
  if (rate === '') {
    throw new WfirmaRefusedError(
      `Line ${lineNumber} has no VAT rate. Set it on the product in the shop, then issue again.`
    );
  }
  if (rate === 'zw') {
    throw new WfirmaRefusedError(
      `Line ${lineNumber} is VAT exempt (zw). OpenLinker cannot pass the legal basis to wFirma yet, so issue this invoice in wFirma.`
    );
  }
  throw new WfirmaRefusedError(
    `Line ${lineNumber} has a VAT rate OpenLinker cannot use in wFirma. Allowed: ${Object.keys(TAX_CODES).join(', ')}.`
  );
}

function toCount(value: number): string {
  return value.toFixed(4);
}

/** Two decimals when that is exact, four when it is not, so quantity x price still adds up. */
function toPrice(value: number): string {
  return Math.abs(Number(value.toFixed(2)) - value) < 1e-9 ? value.toFixed(2) : value.toFixed(4);
}

export function toLines(lines: readonly InvoiceLine[]): WfirmaLineRequest[] {
  return lines.map((line, index) => {
    const lineNumber = index + 1;
    const name = line.name.trim();
    if (name === '') {
      throw new WfirmaRefusedError(
        `Line ${lineNumber} has no name. Set the product name, then issue again.`
      );
    }
    if ([...name].length > MAX_ITEM_NAME_LENGTH) {
      throw new WfirmaRefusedError(
        `The name of line ${lineNumber} is longer than ${MAX_ITEM_NAME_LENGTH} characters, the KSeF limit. Shorten it and issue again.`
      );
    }
    return {
      name,
      unit: line.unit?.trim() || DEFAULT_UNIT,
      count: toCount(line.quantity),
      price: toPrice(line.unitPriceGross),
      vat: resolveTaxCode(line.taxRate, lineNumber),
    };
  });
}

export interface ChangedLine {
  /** 0-based position on the corrected document. */
  index: number;
  request: Omit<WfirmaLineRequest, 'parent_id'>;
}

/**
 * The lines a correction changes, as they stand AFTER it. wFirma leaves a line
 * that is not sent unchanged. A correction that changes nothing is refused.
 */
export function toChangedLines(
  original: readonly InvoiceLine[],
  corrections: readonly CorrectionLine[]
): ChangedLine[] {
  const seen = new Set<number>();
  const changed: ChangedLine[] = [];
  for (const { originalLineNumber, newQuantity, newUnitPriceGross } of corrections) {
    const line = original[originalLineNumber - 1];
    if (line === undefined) {
      throw new WfirmaRefusedError(
        `Line ${originalLineNumber} does not exist on the corrected document.`
      );
    }
    if (seen.has(originalLineNumber)) {
      throw new WfirmaRefusedError(`Line ${originalLineNumber} is corrected more than once.`);
    }
    seen.add(originalLineNumber);

    const before = { count: toCount(line.quantity), price: toPrice(line.unitPriceGross) };
    const after = {
      count: toCount(newQuantity ?? line.quantity),
      price: toPrice(newUnitPriceGross ?? line.unitPriceGross),
    };
    if (before.count === after.count && before.price === after.price) continue;
    changed.push({ index: originalLineNumber - 1, request: { name: line.name.trim(), ...after } });
  }
  if (changed.length === 0) {
    throw new WfirmaRefusedError('The correction does not change any line.');
  }
  return changed;
}

// --- buyer ------------------------------------------------------------------

function toTaxId(
  buyer: BuyerProfile,
  country: string
): Pick<WfirmaContractorRequest, 'tax_id_type' | 'nip'> {
  const raw = buyer.taxId?.value.replace(/[\s-]/g, '').toUpperCase() ?? '';
  if (raw === '') return { tax_id_type: 'none', nip: '' };

  const nip = raw.replace(/^PL/, '');
  const scheme = buyer.taxId?.scheme?.trim().toLowerCase();
  let type: WfirmaTaxIdType;
  if (scheme === 'pl-nip') type = 'nip';
  else if (scheme === 'eu-vat' || scheme === 'eu-vat-id') type = 'vat';
  else if (scheme) type = 'custom';
  // Untagged (ADR-073: the adapter supplies the tag). A ten-digit number is a
  // Polish NIP; an EU buyer's number that starts with their own country's VAT
  // prefix is an EU VAT number; nothing else proves either, so it is `custom`.
  else if (country === 'PL' || /^\d{10}$/.test(nip)) type = 'nip';
  else if (EU_COUNTRIES.has(country) && raw.startsWith(country === 'GR' ? 'EL' : country)) type = 'vat';
  else type = 'custom';
  return { tax_id_type: type, nip: type === 'nip' ? nip : raw };
}

export function toContractor(buyer: BuyerProfile): WfirmaContractorRequest {
  const country = buyer.address.countryIso2.trim().toUpperCase();
  return {
    name: buyer.name.trim(),
    street: [buyer.address.line1, buyer.address.line2].filter(Boolean).join(', '),
    zip: buyer.address.postalCode,
    city: buyer.address.city,
    country,
    ...toTaxId(buyer, country),
  };
}

// --- reads ------------------------------------------------------------------

/**
 * Accepted only with a KSeF number. The API reference documents no status code
 * but "sent" (200), so any other state stays `submitted` and is asked about again.
 */
export function toClearance(
  fields: WfirmaKsefFields,
  issuedAt: Date,
  now: Date = new Date()
): RegulatoryClearanceResult {
  const number = wfirmaText(fields.ksef_reference_number);
  if (number) return { regulatoryStatus: 'accepted', clearanceReference: number };
  const status = wfirmaText(fields.ksef_status);
  const reported =
    (status !== '' && status !== '0') || wfirmaText(fields.ksef_registration_date) !== '';
  const waiting = now.getTime() - issuedAt.getTime() < KSEF_WAIT_MS;
  return {
    regulatoryStatus: reported || waiting ? 'submitted' : 'not-applicable',
    clearanceReference: null,
  };
}

function amount(value: unknown): number | null {
  const text = wfirmaText(value);
  const parsed = Number(text);
  return text !== '' && Number.isFinite(parsed) ? parsed : null;
}

/** wFirma computes net and tax, so its own figures are kept; `undefined` when any is missing. */
export function toDocumentLines(invoice: WfirmaInvoice): IssuedDocumentLineAmounts[] | undefined {
  const lines: IssuedDocumentLineAmounts[] = [];
  for (const line of wfirmaRecords<WfirmaInvoiceContent>(invoice.invoicecontents, 'invoicecontent')) {
    const [count, net, gross] = [amount(line.count), amount(line.netto), amount(line.brutto)];
    if (!count || net === null || gross === null) return undefined;
    lines.push({
      lineNumber: lines.length + 1,
      unitNet: Number((net / count).toFixed(4)),
      net,
      tax: Number((gross - net).toFixed(2)),
      gross,
    });
  }
  return lines.length > 0 ? lines : undefined;
}

/** True when wFirma's total is known and differs from the sum of the lines sent. */
export function totalDiffers(invoice: WfirmaInvoice, lines: readonly InvoiceLine[]): boolean {
  const total = amount(invoice.total);
  const sent = lines.reduce(
    (sum, line) => sum + Number((line.quantity * line.unitPriceGross).toFixed(2)),
    0
  );
  return total !== null && Math.abs(total - sent) >= 0.005;
}
