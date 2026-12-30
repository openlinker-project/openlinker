import {
  BuyerProfile,
  RegulatoryDocumentNotReadyError,
  UnsupportedRegulatoryDocumentKindError,
  classifyInvoiceFailure,
  type InvoiceRecord,
  type IssueCorrectionCommand,
  type IssueInvoiceCommand,
} from '@openlinker/core/invoicing';
import type { LoggerPort } from '@openlinker/shared/logging';
import { WfirmaApiError } from '../../../domain/exceptions/wfirma-api.error';
import type { WfirmaConnectionConfig } from '../../../domain/types/wfirma-connection.types';
import { FakeWfirmaHttpClient } from '../../../testing/fake-wfirma-http-client';
import { WfirmaInvoicingAdapter, toExternalId } from '../wfirma-invoicing.adapter';

const logger = {
  log: jest.fn(),
  debug: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
} as unknown as LoggerPort;

const ADDRESS = {
  line1: 'ul. Kupiecka 5',
  line2: null,
  city: 'Kraków',
  postalCode: '30-001',
  countryIso2: 'PL',
};
const COMPANY = new BuyerProfile('Klient Sp. z o.o.', { value: '123-456-32-18' }, ADDRESS, 'company');
const LINES = [
  { name: 'Kubek', quantity: 2, unitPriceGross: 49.2, taxRate: '23' },
  { name: 'Wysyłka', quantity: 1, unitPriceGross: 15.99, taxRate: '23.00' },
];
const EXT = toExternalId('key-1');
const NO_ANSWER = new WfirmaApiError('timed out', null);

function contents(...lines: Record<string, unknown>[]): Record<string, unknown> {
  return Object.fromEntries(lines.map((line, i) => [String(i), { invoicecontent: line }]));
}

const CREATED = {
  id: '77',
  type: 'normal',
  fullnumber: 'FV 23/12/2026',
  id_external: EXT,
  date: '2026-12-30',
  disposaldate: '2026-12-28',
  total: '114.39',
  corrections: '0',
  invoicecontents: contents(
    { id: '1', name: 'Kubek', count: '2.0000', netto: '80.00', brutto: '98.40' },
    { id: '2', name: 'Wysyłka', count: '1.0000', netto: '13.00', brutto: '15.99' }
  ),
};

/** wFirma's list shape, with the `parameters` entry it always adds. */
function list(...invoices: Record<string, unknown>[]): Record<string, unknown> {
  return {
    status: { code: 'OK' },
    invoices: {
      ...Object.fromEntries(invoices.map((invoice, i) => [String(i), { invoice }])),
      parameters: { limit: '20', total: String(invoices.length) },
    },
  };
}

function command(overrides: Partial<IssueInvoiceCommand> = {}): IssueInvoiceCommand {
  return {
    connectionId: 'c1',
    orderId: 'o1',
    buyer: COMPANY,
    currency: 'PLN',
    lines: LINES,
    idempotencyKey: 'key-1',
    issuedAt: new Date('2026-12-29T23:30:00Z'),
    ...overrides,
  };
}

function correction(overrides: Partial<IssueCorrectionCommand> = {}): IssueCorrectionCommand {
  return {
    connectionId: 'c1',
    orderId: 'o1',
    originalProviderInvoiceId: '77',
    reason: 'Zwrot',
    lines: [{ originalLineNumber: 2, newQuantity: 0 }],
    idempotencyKey: 'corr-1',
    issuedAt: new Date('2026-12-30T10:00:00Z'),
    originalDocument: {
      buyer: COMPANY,
      currency: 'PLN',
      documentType: 'invoice',
      lines: LINES,
      clearanceReference: null,
      documentNumber: 'FV 23/12/2026',
      issueDate: '2026-12-30',
      saleDate: '2026-12-28',
    },
    ...overrides,
  };
}

function setup(config: WfirmaConnectionConfig = {}): {
  http: FakeWfirmaHttpClient;
  adapter: WfirmaInvoicingAdapter;
} {
  const http = new FakeWfirmaHttpClient();
  return { http, adapter: new WfirmaInvoicingAdapter('c1', http, logger, config) };
}

function sent(http: FakeWfirmaHttpClient): Record<string, unknown> {
  const adds = http.calls.filter(({ path }) => path === 'invoices/add');
  expect(adds).toHaveLength(1);
  return (adds[0].body as { invoices: { 0: { invoice: Record<string, unknown> } } }).invoices[0]
    .invoice;
}

async function failureOf(promise: Promise<unknown>): Promise<Error & Record<string, unknown>> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: Error & Record<string, unknown>) => e
  );
}

function record(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  return { providerInvoiceId: '77', issuedAt: new Date(), ...overrides } as InvoiceRecord;
}

const DAY = 24 * 60 * 60 * 1000;

describe('WfirmaInvoicingAdapter', () => {
  describe('issueInvoice', () => {
    it('should send gross prices, the buyer and the hashed key, and keep wFirma figures', async () => {
      const { http, adapter } = setup({
        bankAccount: { id: '9', accountNumber: 'PL61', bankName: 'mBank' },
      });
      http.on('invoices/find', list()).on('invoices/add', list(CREATED));
      const result = await adapter.issueInvoice(
        command({ saleInstant: new Date('2026-12-28T10:00:00Z') })
      );

      expect(sent(http)).toEqual({
        type: 'normal',
        price_type: 'brutto',
        id_external: EXT,
        // 23:30 UTC is the next day in Poland.
        date: '2026-12-30',
        disposaldate: '2026-12-28',
        paymentdate: '2026-12-30',
        currency: 'PLN',
        paymentmethod: 'transfer',
        company_account: { id: '9' },
        contractor: {
          name: 'Klient Sp. z o.o.',
          street: 'ul. Kupiecka 5',
          zip: '30-001',
          city: 'Kraków',
          country: 'PL',
          tax_id_type: 'nip',
          nip: '1234563218',
        },
        invoicecontents: contents(
          { name: 'Kubek', unit: 'szt.', count: '2.0000', price: '49.20', vat: '23' },
          { name: 'Wysyłka', unit: 'szt.', count: '1.0000', price: '15.99', vat: '23' }
        ),
      });
      expect(result.record).toMatchObject({
        status: 'issued',
        providerInvoiceId: '77',
        providerInvoiceNumber: 'FV 23/12/2026',
        // wFirma sends minutes later; a final status here would never be asked about again.
        regulatoryStatus: 'submitted',
        clearanceReference: null,
      });
      expect(result.documentLines?.[0]).toEqual({
        lineNumber: 1,
        unitNet: 40,
        net: 80,
        tax: 18.4,
        gross: 98.4,
      });
    });

    it('should use the document that already exists for this key', async () => {
      const { http, adapter } = setup();
      http.on('invoices/find', list(CREATED));
      const { record: issued } = await adapter.issueInvoice(command());
      expect(issued.providerInvoiceId).toBe('77');
      expect(http.calls.map(({ path }) => path)).toEqual(['invoices/find']);
    });

    it('should not take another document when wFirma ignores the filter', async () => {
      const { http, adapter } = setup();
      http
        .on('invoices/find', list({ ...CREATED, id: '1', id_external: 'other' }))
        .on('invoices/add', list(CREATED));
      expect((await adapter.issueInvoice(command())).record.providerInvoiceId).toBe('77');
    });

    it('should find the document again when the answer to the create is lost', async () => {
      const { http, adapter } = setup();
      http
        .on('invoices/find', list())
        .on('invoices/add', NO_ANSWER)
        .on('invoices/find', list(CREATED));
      expect((await adapter.issueInvoice(command())).record.providerInvoiceId).toBe('77');
    });

    it.each([
      ['not found', list()],
      ['a failed lookup', NO_ANSWER],
    ])('should stay in doubt, with the reference, after %s', async (_name, second) => {
      const { http, adapter } = setup();
      http.on('invoices/find', list()).on('invoices/add', NO_ANSWER).on('invoices/find', second);
      const error = await failureOf(adapter.issueInvoice(command()));
      expect(classifyInvoiceFailure(error).failureMode).toBe('in-doubt');
      expect(error.providerTaskRef).toBe(EXT);
      expect(http.calls.filter(({ path }) => path === 'invoices/add')).toHaveLength(1);
    });

    it('should stay in doubt when wFirma says OK without a document', async () => {
      const { http, adapter } = setup();
      http.on('invoices/find', list()).on('invoices/add', list()).on('invoices/find', list());
      expect((await failureOf(adapter.issueInvoice(command()))).failureMode).toBe('in-doubt');
    });

    it('should send nothing when the lookup before the create fails', async () => {
      const { http, adapter } = setup();
      http.on('invoices/find', NO_ANSWER);
      const error = await failureOf(adapter.issueInvoice(command()));
      expect(error.failureMode).toBe('rejected');
      expect(error.reason).toContain('was not sent');
      expect(http.calls).toHaveLength(1);
    });

    it.each([
      ['no rate', { lines: [{ ...LINES[0], taxRate: '' }] }, /no VAT rate/],
      ['an unknown rate', { lines: [{ ...LINES[0], taxRate: '17' }] }, /Allowed: /],
      ['oo', { lines: [{ ...LINES[0], taxRate: 'oo' }] }, /Allowed: /],
      ['zw', { lines: [{ ...LINES[0], taxRate: 'zw' }] }, /legal basis/],
      ['no name', { lines: [{ ...LINES[0], name: ' ' }] }, /no name/],
      ['a long name', { lines: [{ ...LINES[0], name: 'x'.repeat(257) }] }, /longer than 256/],
      ['a bad currency', { currency: 'XYZ' }, /currency/],
      ['a receipt', { documentType: 'receipt' }, /only VAT invoices/],
    ])('should refuse %s before any request', async (_name, overrides, reason) => {
      const { http, adapter } = setup();
      const error = await failureOf(adapter.issueInvoice(command(overrides)));
      expect(error.reason).toMatch(reason);
      expect(classifyInvoiceFailure(error).failureMode).toBe('rejected');
      expect(http.calls).toHaveLength(0);
    });

    it.each([
      ['a private person', null, 'PL', { tax_id_type: 'none', nip: '' }],
      ['an EU company', { value: 'DE111111111' }, 'DE', { tax_id_type: 'vat', nip: 'DE111111111' }],
      ['an EU number without a prefix', { value: '111111111' }, 'DE', { tax_id_type: 'custom' }],
      ['a Polish NIP abroad', { value: 'PL1234563218' }, 'DE', { tax_id_type: 'nip', nip: '1234563218' }],
    ])('should mark the tax id of %s', async (_name, taxId, countryIso2, expected) => {
      const { http, adapter } = setup();
      http.on('invoices/find', list()).on('invoices/add', list(CREATED));
      await adapter.issueInvoice(
        command({ buyer: new BuyerProfile('K', taxId, { ...ADDRESS, countryIso2 }, 'company') })
      );
      expect(sent(http).contractor).toMatchObject(expected);
    });

    it('should name cash on delivery and add no bank account to it', async () => {
      const { http, adapter } = setup({
        bankAccount: { id: '9', accountNumber: 'PL61', bankName: 'mBank' },
      });
      http.on('invoices/find', list()).on('invoices/add', list(CREATED));
      await adapter.issueInvoice(command({ paymentMethod: 'cash_on_delivery' }));
      expect(sent(http).paymentmethod).toBe('cod');
      expect(sent(http)).not.toHaveProperty('company_account');
    });
  });

  describe('issueCorrection', () => {
    const CORRECTION = { ...CREATED, id: '78', type: 'correction', fullnumber: 'KOR 1' };

    it('should point the changed line at the original line and leave the rest out', async () => {
      const { http, adapter } = setup();
      http
        .on('invoices/find', list())
        .on('invoices/get/77', list(CREATED))
        .on('invoices/add', list(CORRECTION));
      const { record: issued, documentLines } = await adapter.issueCorrection(correction());
      expect(sent(http)).toMatchObject({
        type: 'correction',
        parent_id: '77',
        description: 'Zwrot',
        disposaldate: '2026-12-28',
        contractor: { nip: '1234563218' },
        invoicecontents: contents({ parent_id: '2', name: 'Wysyłka', count: '0.0000', price: '15.99' }),
      });
      expect(issued).toMatchObject({ providerInvoiceId: '78', documentType: 'corrected' });
      expect(documentLines).toBeUndefined();
    });

    it.each([
      ['parent_id', (id: string): object => ({ parent_id: id })],
      ['a nested parent', (id: string): object => ({ parent: { id } })],
    ])('should use the line ids of the last correction, read from %s', async (_name, parent) => {
      const { http, adapter } = setup();
      http
        .on('invoices/find', list())
        // The earlier correction holds only the line it changed.
        .on(
          'invoices/get/78',
          list({
            ...CORRECTION,
            ...parent('77'),
            invoicecontents: contents({ id: '12', name: 'Wysyłka', ...parent('2') }),
          })
        )
        .on('invoices/get/77', list({ ...CREATED, corrections: '1' }))
        .on('invoices/add', list({ ...CORRECTION, id: '79' }));
      await adapter.issueCorrection(
        correction({
          originalProviderInvoiceId: '78',
          lines: [
            { originalLineNumber: 1, newQuantity: 1 },
            { originalLineNumber: 2, newUnitPriceGross: 10 },
          ],
        })
      );
      expect(sent(http).invoicecontents).toMatchObject({
        0: { invoicecontent: { parent_id: '1' } },
        1: { invoicecontent: { parent_id: '12' } },
      });
    });

    it.each([
      ['has other lines', { invoicecontents: contents({ id: '1', name: 'Kubek' }) }],
      ['has a renamed line', { invoicecontents: contents({ id: '1', name: 'X' }, { id: '2', name: 'Wysyłka' }) }],
      ['was corrected in wFirma', { corrections: '1' }],
    ])('should refuse when the document in wFirma %s', async (_name, difference) => {
      const { http, adapter } = setup();
      http.on('invoices/find', list()).on('invoices/get/77', list({ ...CREATED, ...difference }));
      const error = await failureOf(adapter.issueCorrection(correction()));
      expect(error.reason).toContain('differs from the copy');
      expect(http.calls.some(({ path }) => path === 'invoices/add')).toBe(false);
    });

    it.each([
      ['no copy of the original', { originalDocument: undefined }, /no copy/],
      ['no change', { lines: [{ originalLineNumber: 1, newQuantity: 2 }] }, /does not change/],
      ['an unknown line', { lines: [{ originalLineNumber: 5, newQuantity: 1 }] }, /does not exist/],
      ['a long reason', { reason: 'x'.repeat(257) }, /longer than 256/],
    ])('should refuse %s before any request', async (_name, overrides, reason) => {
      const { http, adapter } = setup();
      const error = await failureOf(adapter.issueCorrection(correction(overrides)));
      expect(error.reason).toMatch(reason);
      expect(http.calls).toHaveLength(0);
    });
  });

  describe('a document with an unknown outcome', () => {
    it('should be reported created once wFirma finds it', async () => {
      const { http, adapter } = setup();
      http.on('invoices/find', list(CREATED));
      expect(await adapter.resolvePendingDocument(EXT)).toMatchObject({
        state: 'created',
        providerInvoiceId: '77',
        providerInvoiceNumber: 'FV 23/12/2026',
      });
    });

    it('should never be reported refused', async () => {
      const { http, adapter } = setup();
      http.on('invoices/find', list());
      expect(await adapter.resolvePendingDocument(EXT)).toEqual({ state: 'processing' });
    });

    it('should be located by its key, or not at all', async () => {
      const { http, adapter } = setup();
      http.on('invoices/find', list(CREATED)).on('invoices/find', list());
      expect(await adapter.locateByQuery({ idempotencyKey: 'key-1' })).toMatchObject({
        providerInvoiceId: '77',
      });
      expect(await adapter.locateByQuery({ idempotencyKey: 'key-1' })).toBeNull();
      expect(await adapter.locateByQuery({ documentNumber: 'FV 1' })).toBeNull();
    });
  });

  describe('KSeF status', () => {
    const OLD = new Date(Date.now() - 4 * DAY);

    it.each([
      ['a number', { ksef_reference_number: 'KSEF-1', ksef_status: 200 }, OLD, 'accepted'],
      ['200 without a number', { ksef_status: '200' }, OLD, 'submitted'],
      ['an unknown code', { ksef_status: '440' }, OLD, 'submitted'],
      ['only a date', { ksef_registration_date: '2026-12-30' }, OLD, 'submitted'],
      ['nothing yet', {}, new Date(), 'submitted'],
      ['empty fields after 3 days', { ksef_reference_number: '', ksef_status: '0' }, OLD, 'not-applicable'],
    ])('should read %s', async (_name, fields, issuedAt, expected) => {
      const { http, adapter } = setup();
      http.on('invoices/get/77', list({ ...CREATED, ...fields }));
      const clearance = await adapter.getClearanceStatus(record({ issuedAt }));
      expect(clearance.regulatoryStatus).toBe(expected);
    });
  });

  describe('documents', () => {
    it('should serve the PDF once KSeF gave the number', async () => {
      const { http, adapter } = setup();
      const pdf = new Uint8Array([1]);
      http
        .on('invoices/get/77', list({ ...CREATED, ksef_reference_number: 'KSEF-1' }))
        .on('invoices/download/77', pdf);
      expect(await adapter.getRegulatoryDocument(record(), 'rendered')).toEqual({
        content: pdf,
        contentType: 'application/pdf',
      });
    });

    it('should not serve the confirmation wFirma returns while KSeF is pending', async () => {
      const { http, adapter } = setup();
      http.on('invoices/get/77', list(CREATED));
      await expect(adapter.getRegulatoryDocument(record(), 'rendered')).rejects.toBeInstanceOf(
        RegulatoryDocumentNotReadyError
      );
    });

    it('should not offer a UPO', async () => {
      const { adapter } = setup();
      expect(adapter.supportedRegulatoryDocumentKinds()).toEqual(['rendered']);
      await expect(adapter.getRegulatoryDocument(record())).rejects.toBeInstanceOf(
        UnsupportedRegulatoryDocumentKindError
      );
    });
  });

  it('should list bank accounts that have a number', async () => {
    const { http, adapter } = setup();
    http.on('company_accounts/find', {
      company_accounts: {
        0: { company_account: { id: 9, name: 'Główny', bank_name: '', number: 'PL61' } },
        1: { company_account: { id: 10, name: 'Kasa', number: '' } },
        parameters: { limit: 20 },
      },
    });
    expect(await adapter.listBankAccounts()).toEqual([
      { id: '9', accountNumber: 'PL61', bankName: 'Główny', isDefault: false },
    ]);
  });

  it('should answer null for a document wFirma does not have', async () => {
    const { http, adapter } = setup();
    http.on('invoices/get/77', new WfirmaApiError('x', 'NOT FOUND'));
    expect(await adapter.getInvoice({ providerInvoiceId: '77' })).toBeNull();
  });
});
