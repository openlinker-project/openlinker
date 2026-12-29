/**
 * Issued document content (§7.3)
 *
 * The one projection of what an issued document says, shared by every path that
 * marks a record issued: the synchronous issue and correction paths in
 * `InvoiceService` and the late resolution of an in-doubt asynchronous attempt
 * (`pending-document-resolution`, #4624). One definition, so a record issued
 * by either path renders the same in View and Preview.
 *
 * @module libs/core/src/invoicing/application/services
 */
import { taxRatePercentToFraction } from '../../domain/types/tax-rate-notation.types';
import type {
  InvoiceLine,
  IssuedDocumentContent,
  IssuedDocumentLine,
  IssuedDocumentLineAmounts,
  IssuedDocumentSeller,
  IssuedSnapshotBuyer,
  TaxBreakdownEntry,
} from '../../domain/types/invoicing.types';

/** What the content is built from: the lines, buyer and currency the document carries. */
export interface IssuedDocumentContentSource {
  lines: readonly InvoiceLine[];
  buyer: Pick<IssuedSnapshotBuyer, 'name' | 'taxId' | 'address'>;
  currency: string;
}

/** Money is kept to 2 decimal places (the minor-unit precision of ISO-4217 currencies used here). */
function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Resolve a neutral `taxRate` string code to a fractional rate. Numeric codes
 * (`'23'`, `'8'`, `'0'`) are read as a percentage; non-numeric exemption codes
 * (`zw`/`np`/…) carry no tax (0). The adapter owns the authoritative regime
 * mapping; this is only for the non-authoritative content projection.
 *
 * Notation is settled once, in `taxRatePercentToFraction` (#2247) - fractional
 * input throws there rather than being read as a hundredth of itself here.
 */
function rateFraction(taxRate: string): number {
  return taxRatePercentToFraction(taxRate) ?? 0;
}

/**
 * Snapshot the issued-document content (§7.3) from the command + the adapter's
 * neutral result. Per-line `net`/`tax`/`gross` are derived from the command's
 * gross unit price + neutral tax-rate code; the tax breakdown buckets lines by
 * rate and the totals sum across lines. `seller` is `null` when the adapter did
 * not surface one (graceful degradation - see {@link IssuedDocumentContent}).
 *
 * AUTHORITATIVE WHERE THE ADAPTER REPORTS IT (#2251). `documentLines` carries
 * the amounts the issued document actually states, matched by 1-based line
 * number, and those win. Core computes no net and rounds nothing, so a copy
 * is the only way a stored figure can agree with the paper to the grosz.
 *
 * A line with no reported amounts falls back to the pre-#2251 recomputation
 * from the neutral `taxRate` code, which is a display projection and can
 * diverge under rounding or regime-specific rules. The fallback is per LINE
 * rather than per document, so a provider that reports some lines and not
 * others still contributes what it has.
 */
export function buildIssuedDocumentContent(
  cmd: IssuedDocumentContentSource,
  issuedAt: Date | null,
  seller: IssuedDocumentSeller | null,
  documentLines?: IssuedDocumentLineAmounts[],
  dates: { saleDate: string | null } = { saleDate: null }
): IssuedDocumentContent {
  const reported = new Map<number, IssuedDocumentLineAmounts>(
    (documentLines ?? []).map((entry) => [entry.lineNumber, entry])
  );

  const lines = cmd.lines.map((line, index): IssuedDocumentLine => {
    // 1-based, matching the document's own numbering. Shipping lines are part
    // of it - they are real document lines - so they never shift the mapping.
    const stated = reported.get(index + 1);
    if (stated) {
      return {
        name: line.name,
        quantity: line.quantity,
        unitNet: stated.unitNet,
        taxRate: line.taxRate,
        net: stated.net,
        tax: stated.tax,
        gross: stated.gross,
      };
    }
    const fraction = rateFraction(line.taxRate);
    const gross = round2(line.quantity * line.unitPriceGross);
    const net = round2(gross / (1 + fraction));
    const tax = round2(gross - net);
    const unitNet = round2(line.unitPriceGross / (1 + fraction));
    return {
      name: line.name,
      quantity: line.quantity,
      unitNet,
      taxRate: line.taxRate,
      net,
      tax,
      gross,
    };
  });

  const taxBreakdown = buildTaxBreakdown(lines);
  const totals = {
    net: round2(lines.reduce((sum, l) => sum + l.net, 0)),
    tax: round2(lines.reduce((sum, l) => sum + l.tax, 0)),
    gross: round2(lines.reduce((sum, l) => sum + l.gross, 0)),
  };

  return {
    seller,
    buyer: {
      name: cmd.buyer.name,
      taxId: cmd.buyer.taxId,
      address: cmd.buyer.address,
    },
    lines,
    taxBreakdown,
    totals,
    currency: cmd.currency,
    issueDate: issuedAt ? issuedAt.toISOString() : null,
    saleDate: dates.saleDate,
    payment: null,
  };
}

/** Group lines by their neutral `taxRate` code, summing net/tax/gross per bucket. */
function buildTaxBreakdown(lines: IssuedDocumentLine[]): TaxBreakdownEntry[] {
  const byRate = new Map<string, TaxBreakdownEntry>();
  for (const line of lines) {
    const bucket = byRate.get(line.taxRate) ?? {
      rate: line.taxRate,
      net: 0,
      tax: 0,
      gross: 0,
    };
    bucket.net = round2(bucket.net + line.net);
    bucket.tax = round2(bucket.tax + line.tax);
    bucket.gross = round2(bucket.gross + line.gross);
    byRate.set(line.taxRate, bucket);
  }
  return [...byRate.values()];
}
