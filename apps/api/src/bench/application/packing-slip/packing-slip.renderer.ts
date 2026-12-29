/**
 * Packing slip renderer (#4369)
 *
 * The A4 sheet that goes in a gift box INSTEAD of the invoice: who it is for, what
 * is inside, and the buyer's message when they left one.
 *
 * ## It has no price anywhere, by TYPE and not by care
 *
 * {@link PackingSlipInput} carries no price, total, currency or tax field at all,
 * so a caller cannot hand one over and the renderer cannot print one. That is the
 * whole point of the sheet: a present's recipient must not learn what it cost.
 * `packing-slip.renderer.spec.ts` additionally asserts that no price-shaped string
 * appears in the output.
 *
 * ## The address is the one the label already carries, nothing more
 *
 * Name, street, postcode, city and country - no phone, no email, no tax id.
 *
 * ## Fonts
 *
 * DejaVu (the Bitstream Vera licence travels beside the files in `fonts/`), because
 * the built-in PDF fonts cannot draw Polish diacritics - a recipient's name is the
 * one string that must not be mangled. Embedded subsets keep the file small.
 *
 * @module apps/api/src/bench/application/packing-slip
 */
import { join } from 'node:path';

import PDFDocument from 'pdfkit';

export interface PackingSlipLine {
  readonly name: string;
  readonly sku: string | null;
  readonly quantity: number;
}

export interface PackingSlipInput {
  readonly orderReference: string;
  /** Parcel position when the order ships in several boxes; `null` for one box. */
  readonly parcel: { readonly index: number; readonly total: number } | null;
  /** Already-formatted recipient lines (name, street, postcode and city, country). */
  readonly recipientLines: readonly string[];
  readonly lines: readonly PackingSlipLine[];
  /** The buyer's message, printed at the bottom; `null` when there is none. */
  readonly buyerNote: string | null;
}

const FONT_DIR = join(__dirname, 'fonts');
const REGULAR_FONT = join(FONT_DIR, 'DejaVuSans.ttf');
const BOLD_FONT = join(FONT_DIR, 'DejaVuSans-Bold.ttf');
const MARGIN = 48;

export async function renderPackingSlipPdf(input: PackingSlipInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: MARGIN, compress: false });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', reject);
  });

  const width = doc.page.width - MARGIN * 2;

  doc.font(BOLD_FONT).fontSize(20).text('List przewozowy', MARGIN, MARGIN, { width });
  doc.moveDown(0.3);
  const parcel =
    input.parcel === null ? '' : `  ·  paczka ${String(input.parcel.index)} z ${String(input.parcel.total)}`;
  doc
    .font(REGULAR_FONT)
    .fontSize(11)
    .fillColor('#555555')
    .text(`Zamówienie ${input.orderReference}${parcel}`, { width });
  doc.fillColor('#000000');

  doc.moveDown(1.2);
  doc.font(BOLD_FONT).fontSize(9).fillColor('#777777').text('ODBIORCA', { width });
  doc.moveDown(0.2);
  doc.font(REGULAR_FONT).fontSize(13).fillColor('#000000');
  for (const line of input.recipientLines) doc.text(line, { width });

  doc.moveDown(1.4);
  doc.font(BOLD_FONT).fontSize(9).fillColor('#777777').text('W PACZCE', { width });
  doc.moveDown(0.4);
  doc.fillColor('#000000');

  for (const line of input.lines) {
    const y = doc.y;
    doc.font(BOLD_FONT).fontSize(12).text(`${String(line.quantity)} ×`, MARGIN, y, { width: 40 });
    doc.font(REGULAR_FONT).fontSize(12).text(line.name, MARGIN + 44, y, { width: width - 44 });
    if (line.sku !== null) {
      doc.font(REGULAR_FONT).fontSize(9).fillColor('#777777').text(line.sku, MARGIN + 44, doc.y, {
        width: width - 44,
      });
      doc.fillColor('#000000');
    }
    doc.moveDown(0.6);
  }

  if (input.buyerNote !== null && input.buyerNote.trim().length > 0) {
    doc.moveDown(1);
    doc.font(BOLD_FONT).fontSize(9).fillColor('#777777').text('WIADOMOŚĆ OD KUPUJĄCEGO', MARGIN, doc.y, {
      width,
    });
    doc.moveDown(0.3);
    doc.font(REGULAR_FONT).fontSize(12).fillColor('#000000').text(input.buyerNote.trim(), { width });
  }

  doc.end();
  return done;
}
