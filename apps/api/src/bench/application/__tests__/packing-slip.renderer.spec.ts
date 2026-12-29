import PDFDocument from 'pdfkit';

import {
  renderPackingSlipPdf,
  type PackingSlipInput,
} from '../packing-slip/packing-slip.renderer';

const input: PackingSlipInput = {
  orderReference: '123456789',
  parcel: { index: 1, total: 2 },
  recipientLines: ['Zażółć Gęślą', 'Polna 1', '00-001 Warszawa', 'PL'],
  lines: [
    { name: 'Słuchawki XYZ', sku: 'SLUCH-XYZ-BLK', quantity: 2 },
    { name: 'Ładowarka', sku: null, quantity: 1 },
  ],
  buyerNote: 'Wszystkiego najlepszego!',
};

describe('renderPackingSlipPdf (#4369)', () => {
  let printed: string[];

  beforeEach(() => {
    printed = [];
    const proto = PDFDocument.prototype as unknown as { text: (...args: unknown[]) => unknown };
    const original = proto.text;
    jest.spyOn(proto, 'text').mockImplementation(function (this: unknown, ...args: unknown[]) {
      if (typeof args[0] === 'string') printed.push(args[0]);
      return original.apply(this, args);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should produce a PDF document', async () => {
    const pdf = await renderPackingSlipPdf(input);

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('should print no price, total or currency anywhere', async () => {
    await renderPackingSlipPdf(input);

    const everything = printed.join('\n');
    expect(everything).not.toMatch(/\d+[.,]\d{2}/);
    expect(everything).not.toMatch(/\b(PLN|EUR|USD|zł|cena|razem|suma|total|price)\b/i);
  });

  it('should print the buyer message only when there is one', async () => {
    await renderPackingSlipPdf(input);
    expect(printed.join('\n')).toContain('Wszystkiego najlepszego!');

    printed.length = 0;
    await renderPackingSlipPdf({ ...input, buyerNote: null });
    expect(printed.join('\n')).not.toContain('WIADOMOŚĆ');
  });

  it('should carry the recipient and the lines of this box', async () => {
    await renderPackingSlipPdf(input);

    const everything = printed.join('\n');
    expect(everything).toContain('Zażółć Gęślą');
    expect(everything).toContain('Słuchawki XYZ');
    expect(everything).toContain('paczka 1 z 2');
  });
});
