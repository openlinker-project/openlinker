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
import { FakturowniaApiError } from '../../../domain/exceptions/fakturownia-api.error';
import type { FakturowniaConnectionConfig } from '../../../domain/types/fakturownia-connection.types';
import { FakeFakturowniaHttpClient } from '../../../testing/fake-fakturownia-http-client';
import { FakturowniaInvoicingAdapter, toOid } from '../fakturownia-invoicing.adapter';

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
  { name: 'Wysyłka', quantity: 1, unitPriceGross: 15.99, taxRate: '23' },
];
const CREATED = {
  id: 77,
  number: '23/12/2026',
  kind: 'vat',
  oid: toOid('key-1'),
  issue_date: '2026-12-29',
  sell_date: '2026-12-28',
  gov_status: 'processing',
  seller_name: 'Seller',
  seller_tax_no: '5252445767',
  positions: [
    { price_net: '40.0', total_price_net: '80.0', total_price_tax: '18.4', total_price_gross: '98.4' },
  ],
};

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
    lines: [{ originalLineNumber: 1, newQuantity: 1 }],
    idempotencyKey: 'corr-1',
    issuedAt: new Date('2026-12-29T10:00:00Z'),
    originalDocument: {
      buyer: COMPANY,
      currency: 'EUR',
      documentType: 'invoice',
      lines: LINES,
      clearanceReference: null,
      documentNumber: '23/12/2026',
      issueDate: '2026-12-29',
      saleDate: '2026-12-28',
    },
    ...overrides,
  };
}

function setup(config: FakturowniaConnectionConfig = {}): {
  http: FakeFakturowniaHttpClient;
  adapter: FakturowniaInvoicingAdapter;
  sent: () => Record<string, unknown>;
} {
  const http = new FakeFakturowniaHttpClient();
  return {
    http,
    adapter: new FakturowniaInvoicingAdapter('c1', http, logger, config),
    sent: () =>
      (http.calls.find((call) => call.method === 'POST')?.body as { invoice: Record<string, unknown> })
        .invoice,
  };
}

async function refusal(promise: Promise<unknown>): Promise<ReturnType<typeof classifyInvoiceFailure>> {
  const error: unknown = await promise.then(
    () => new Error('expected a rejection'),
    (e: unknown) => e
  );
  return classifyInvoiceFailure(error);
}

const record = (providerInvoiceId: string | null = '77'): InvoiceRecord =>
  ({ providerInvoiceId }) as InvoiceRecord;

describe('FakturowniaInvoicingAdapter', () => {
  describe('issueInvoice', () => {
    it('should create the document with its key, buyer, lines and account, and send it to KSeF', async () => {
      const { http, adapter, sent } = setup({
        bankAccount: { id: '1', accountNumber: 'PL61', bankName: 'S' },
      });
      http.on('POST', '/invoices.json', CREATED);
      const result = await adapter.issueInvoice(command({ paymentMethod: 'bank_transfer' }));

      expect(http.calls[0].body).toMatchObject({ gov_save_and_send: true });
      expect(sent()).toEqual({
        kind: 'vat',
        oid: toOid('key-1'),
        oid_unique: 'yes',
        // 23:30 UTC is already the next day in Poland.
        issue_date: '2026-12-30',
        sell_date: '2026-12-30',
        currency: 'PLN',
        payment_type: 'transfer',
        bank_accounts: [{ bank_account_number: 'PL61' }],
        buyer_company: true,
        buyer_name: 'Klient Sp. z o.o.',
        buyer_tax_no: '1234563218',
        buyer_tax_no_kind: '',
        buyer_street: 'ul. Kupiecka 5',
        buyer_post_code: '30-001',
        buyer_city: 'Kraków',
        buyer_country: 'PL',
        positions: [
          { name: 'Kubek', quantity: 2, quantity_unit: 'szt.', total_price_gross: 98.4, tax: '23' },
          { name: 'Wysyłka', quantity: 1, quantity_unit: 'szt.', total_price_gross: 15.99, tax: '23' },
        ],
      });
      expect(result.record).toMatchObject({
        providerInvoiceId: '77',
        providerInvoiceNumber: '23/12/2026',
        regulatoryStatus: 'submitted',
        documentType: 'invoice',
      });
      expect(result.documentLines).toEqual([
        { lineNumber: 1, unitNet: 40, net: 80, tax: 18.4, gross: 98.4 },
      ]);
      expect(result.documentDates).toEqual({ issueDate: '2026-12-29', saleDate: '2026-12-28' });
    });

    it('should never send client_id, on an invoice or a correction', async () => {
      const { http, adapter } = setup();
      http.on('POST', '/invoices.json', CREATED);
      http.on('POST', '/invoices.json', { ...CREATED, kind: 'correction' });
      await adapter.issueInvoice(command());
      await adapter.issueCorrection(correction());
      expect(http.calls).toHaveLength(2);
      expect(JSON.stringify(http.calls)).not.toContain('client_id');
    });

    it('should leave the account out of anything but a transfer', async () => {
      const { http, adapter, sent } = setup({
        bankAccount: { id: '1', accountNumber: 'PL61', bankName: 'S' },
      });
      http.on('POST', '/invoices.json', CREATED);
      await adapter.issueInvoice(command({ paymentMethod: 'cash_on_delivery' }));
      expect(sent().payment_type).toBe('cash_on_delivery');
      expect(sent()).not.toHaveProperty('bank_accounts');
    });

    it.each([
      ['a duplicate key', new FakturowniaApiError('x', 422, { responseBody: { message: { oid: ['-'] } } })],
      ['a timeout', new FakturowniaApiError('x', null)],
      ['a server error', new FakturowniaApiError('x', 503)],
    ])('should return the existing document after %s', async (_name, error) => {
      const { http, adapter } = setup();
      http.on('POST', '/invoices.json', error).on('GET', '/invoices.json', [CREATED]);
      const result = await adapter.issueInvoice(command());
      expect(result.record.providerInvoiceId).toBe('77');
      expect(http.calls[1].query).toMatchObject({ oid: toOid('key-1'), period: 'all' });
      expect(http.calls.filter((call) => call.method === 'POST')).toHaveLength(1);
    });

    it.each([
      ['nothing', []],
      ['another key', [{ ...CREATED, oid: 'other' }]],
      ['another kind', [{ ...CREATED, kind: 'correction' }]],
      ['a failed lookup', new FakturowniaApiError('x', 500)],
    ])('should stay in doubt when the lookup finds %s', async (_name, answer) => {
      const { http, adapter } = setup();
      http
        .on('POST', '/invoices.json', new FakturowniaApiError('x', null))
        .on('GET', '/invoices.json', answer);
      await expect(adapter.issueInvoice(command())).rejects.toMatchObject({
        failureMode: 'in-doubt',
        providerTaskRef: toOid('key-1'),
      });
    });

    it("should fit core's longest key into the 40 characters Fakturownia allows", () => {
      const key = `invoice:${'a'.repeat(36)}:ol_order_${'b'.repeat(32)}`;
      expect(toOid(key).length).toBeLessThanOrEqual(40);
      expect(toOid(key)).toBe(toOid(key));
      expect(toOid(`${key}:r1`)).not.toBe(toOid(key));
    });

    it('should never tie two requests without a key to the same document', async () => {
      const { http, adapter } = setup();
      http.on('POST', '/invoices.json', CREATED).on('POST', '/invoices.json', CREATED);
      await adapter.issueInvoice(command({ idempotencyKey: undefined }));
      await adapter.issueInvoice(command({ idempotencyKey: undefined }));
      const oids = http.calls.map((call) => (call.body as { invoice: { oid: string } }).invoice.oid);
      expect(new Set(oids).size).toBe(2);
      expect(oids[0].length).toBeLessThanOrEqual(40);
    });

    it('should look up the lost answer of a request without a key by the oid it sent', async () => {
      const { http, adapter, sent } = setup();
      http
        .on('POST', '/invoices.json', new FakturowniaApiError('x', null))
        .on('GET', '/invoices.json', []);
      const error = await adapter.issueInvoice(command({ idempotencyKey: undefined })).catch((e: unknown) => e);
      expect(error).toMatchObject({ failureMode: 'in-doubt', providerTaskRef: sent().oid });
      expect(http.calls[1].query).toMatchObject({ oid: sent().oid });
    });

    it('should recognise a taken key behind any number of other refused fields', async () => {
      const { http, adapter } = setup();
      const message = { a: [], b: [], c: [], d: [], e: [], oid: ['-'] };
      http
        .on('POST', '/invoices.json', new FakturowniaApiError('x', 422, { responseBody: { message } }))
        .on('GET', '/invoices.json', [CREATED]);
      expect((await adapter.issueInvoice(command())).record.providerInvoiceId).toBe('77');
    });

    it.each([
      ['a duplicate key', 422, 'provider-answer-inconclusive'],
      ['a server error', 503, 'provider-answer-inconclusive'],
      ['no answer', null, 'transport-timeout'],
    ])('should report an unsettled %s as what it was', async (_name, status, failureCode) => {
      const { http, adapter } = setup();
      const cause = new FakturowniaApiError('x', status, { responseBody: { message: { oid: ['-'] } } });
      http.on('POST', '/invoices.json', cause).on('GET', '/invoices.json', []);
      expect(await refusal(adapter.issueInvoice(command()))).toMatchObject({
        failureMode: 'in-doubt',
        failureCode,
      });
    });

    it('should not look anything up after an ordinary refusal', async () => {
      const { http, adapter } = setup();
      http.on('POST', '/invoices.json', new FakturowniaApiError('x', 422));
      expect((await refusal(adapter.issueInvoice(command()))).failureMode).toBe('rejected');
      expect(http.calls).toHaveLength(1);
    });
  });

  describe('checks before the request', () => {
    const line = (taxRate: string, name = 'X'): IssueInvoiceCommand['lines'] => [{ name, quantity: 1, unitPriceGross: 1, taxRate }];

    it.each([
      ['an unknown rate', { lines: line('17') }, 'provider-rejected', /VAT rate/],
      ['a fractional rate', { lines: line('0.23') }, 'provider-rejected', /VAT rate/],
      ['a rate with a decimal comma', { lines: line('8,5') }, 'provider-rejected', /VAT rate/],
      ['no rate', { lines: line('') }, 'provider-rejected', /no VAT rate/],
      ['a currency that does not exist', { currency: 'XYZ' }, 'invalid-currency', /ISO 4217/],
      ['zw without a basis', { lines: line('zw') }, 'connection-setup-incomplete', /Legal basis/],
      ['np without a reason', { lines: line('np') }, 'connection-setup-incomplete', /np rate/],
      ['a name over 256 characters', { lines: line('23', 'x'.repeat(257)) }, 'provider-rejected', /256/],
      ['a document type out of scope', { documentType: 'proforma' }, 'provider-rejected', /only VAT/],
    ])('should refuse %s', async (_name, overrides, code, reason) => {
      const { http, adapter } = setup();
      const failure = await refusal(adapter.issueInvoice(command(overrides)));
      expect(failure).toMatchObject({ failureMode: 'rejected', failureCode: code });
      expect(failure.failureReason).toMatch(reason);
      expect(failure.failureReason.length).toBeLessThanOrEqual(200);
      expect(http.calls).toHaveLength(0);
    });

    it('should accept every supported rate and send its basis', async () => {
      const { http, adapter, sent } = setup({
        annotationsDefault: { exemptionBasis: { kind: 'statute', text: 'art. 43' } },
        npTaxKind: 'export_service',
      });
      http.on('POST', '/invoices.json', CREATED);
      const rates = ['23.00', '8', '5', '0', 'zw', 'np', 'oo'];
      await adapter.issueInvoice(command({ lines: rates.flatMap((rate) => line(rate)) }));
      expect((sent().positions as { tax: string }[]).map((p) => p.tax)).toEqual([
        '23', '8', '5', '0', 'zw', 'np', 'oo',
      ]);
      expect(sent()).toMatchObject({ exempt_tax_kind: 'art. 43', np_tax_kind: 'export_service' });
      // Mixed rates: the flag would overwrite them all.
      expect(sent()).not.toHaveProperty('reverse_charge');
    });

    it('should prefer the basis given for this invoice', async () => {
      const { http, adapter, sent } = setup({
        annotationsDefault: { exemptionBasis: { kind: 'statute', text: 'art. 43' } },
      });
      http.on('POST', '/invoices.json', CREATED);
      await adapter.issueInvoice(
        command({
          lines: line('zw'),
          annotations: { exemptionBasis: { kind: 'statute', text: 'art. 113' } },
        })
      );
      expect(sent().exempt_tax_kind).toBe('art. 113');
    });

    it('should mark a document that is reverse charge throughout', async () => {
      const { http, adapter, sent } = setup();
      http.on('POST', '/invoices.json', CREATED);
      await adapter.issueInvoice(command({ lines: line('oo') }));
      expect(sent().reverse_charge).toBe(true);
    });
  });

  describe('buyer', () => {
    it.each([
      ['Polish NIP with a prefix', 'PL', { value: 'PL 1234563218' }, '1234563218', ''],
      ['EU number', 'DE', { value: 'DE123456789' }, 'DE123456789', 'nip_ue'],
      ['Greek number', 'GR', { value: 'EL123456789' }, 'EL123456789', 'nip_ue'],
      ['EU buyer without the prefix', 'DE', { value: '123456789' }, '123456789', 'other'],
      ['number from outside the EU', 'US', { value: '12-3456789' }, '123456789', 'other'],
      ['tagged EU number', 'US', { scheme: 'eu-vat', value: 'DE1' }, 'DE1', 'nip_ue'],
      ['no number', 'PL', null, '', 'empty'],
    ])('should map a %s', async (_name, countryIso2, taxId, number, kind) => {
      const { http, adapter, sent } = setup();
      http.on('POST', '/invoices.json', CREATED);
      const buyer = new BuyerProfile('Acme', taxId, { ...ADDRESS, countryIso2 }, 'company');
      await adapter.issueInvoice(command({ buyer }));
      expect(sent()).toMatchObject({ buyer_tax_no: number, buyer_tax_no_kind: kind });
    });

    it('should split the name of a private person', async () => {
      const { http, adapter, sent } = setup();
      http.on('POST', '/invoices.json', CREATED);
      const buyer = new BuyerProfile('Anna Maria Nowak', null, ADDRESS, 'private', 'a@b.pl');
      await adapter.issueInvoice(command({ buyer }));
      expect(sent()).toMatchObject({
        buyer_company: false,
        buyer_name: 'Anna Maria Nowak',
        buyer_first_name: 'Anna',
        buyer_last_name: 'Maria Nowak',
        buyer_email: 'a@b.pl',
      });
    });
  });

  describe('issueCorrection', () => {
    it('should send the original buyer and the line before and after', async () => {
      const { http, adapter, sent } = setup();
      http.on('POST', '/invoices.json', { ...CREATED, id: 78, kind: 'correction', oid: toOid('corr-1') });
      const result = await adapter.issueCorrection(correction());
      const line = { name: 'Kubek', quantity_unit: 'szt.', tax: '23' };
      expect(sent()).toMatchObject({
        kind: 'correction',
        invoice_id: '77',
        from_invoice_id: '77',
        correction_reason: 'Zwrot',
        oid: toOid('corr-1'),
        oid_unique: 'yes',
        currency: 'EUR',
        sell_date: '2026-12-28',
        buyer_name: 'Klient Sp. z o.o.',
        buyer_tax_no: '1234563218',
      });
      expect(sent().positions).toEqual([
        {
          ...line,
          quantity: -1,
          total_price_gross: -49.2,
          kind: 'correction',
          correction_before_attributes: { ...line, quantity: 2, total_price_gross: 98.4, kind: 'correction_before' },
          correction_after_attributes: { ...line, quantity: 1, total_price_gross: 49.2, kind: 'correction_after' },
        },
      ]);
      expect(result.record).toMatchObject({ providerInvoiceId: '78', documentType: 'corrected' });
      expect(result.documentLines).toBeUndefined();
    });

    it('should honour a new price of zero', async () => {
      const { http, adapter, sent } = setup();
      http.on('POST', '/invoices.json', { ...CREATED, kind: 'correction' });
      await adapter.issueCorrection(
        correction({ lines: [{ originalLineNumber: 2, newUnitPriceGross: 0 }] })
      );
      expect(sent().positions).toMatchObject([{ quantity: 0, total_price_gross: -15.99 }]);
    });

    it('should repeat the basis the original was issued with', async () => {
      const { http, adapter, sent } = setup();
      http.on('POST', '/invoices.json', { ...CREATED, kind: 'correction' });
      const base = correction();
      await adapter.issueCorrection({
        ...base,
        originalDocument: {
          ...base.originalDocument!,
          lines: [{ ...LINES[0], taxRate: 'zw' }],
          annotations: { exemptionBasis: { kind: 'statute', text: 'art. 43' } },
        },
      });
      expect(sent().exempt_tax_kind).toBe('art. 43');
    });

    it.each([
      ['a line that does not exist', { lines: [{ originalLineNumber: 9, newQuantity: 1 }] }],
      [
        'the same line twice',
        {
          lines: [
            { originalLineNumber: 1, newQuantity: 1 },
            { originalLineNumber: 1, newQuantity: 0 },
          ],
        },
      ],
      ['no change', { lines: [{ originalLineNumber: 1, newQuantity: 2 }] }],
      ['a reason over 256 characters', { reason: 'x'.repeat(257) }],
      ['no original document', { originalDocument: undefined }],
    ])('should refuse %s before any request', async (_name, overrides) => {
      const { http, adapter } = setup();
      const failure = await refusal(adapter.issueCorrection(correction(overrides)));
      expect(failure.failureMode).toBe('rejected');
      expect(http.calls).toHaveLength(0);
    });

    it('should return the existing correction when it is requested again', async () => {
      const { http, adapter } = setup();
      http
        .on('POST', '/invoices.json', new FakturowniaApiError('x', 422, { responseBody: { message: { oid: ['-'] } } }))
        .on('GET', '/invoices.json', [{ ...CREATED, id: 78, kind: 'correction', oid: toOid('corr-1') }]);
      const result = await adapter.issueCorrection(correction());
      expect(result.record.providerInvoiceId).toBe('78');
    });
  });

  describe('KSeF', () => {
    const STATUSES: [string | null, string][] = [
      ['ok', 'accepted'],
      ['processing', 'submitted'],
      ['offline', 'submitted'],
      ['server_error', 'submitted'],
      ['status_check_error', 'submitted'],
      ['send_error', 'rejected'],
      ['offline_error', 'rejected'],
      ['duplicate_error', 'rejected'],
      ['blocked_403_error', 'rejected'],
      ['not_applicable', 'not-applicable'],
      ['not_connected', 'not-applicable'],
    ];

    it.each([
      ...STATUSES,
      ...STATUSES.map(([status, expected]): [string, string] => [`demo_${status}`, expected]),
      [null, 'not-applicable'] as [null, string],
      ['something_new', 'submitted'] as [string, string],
    ])('should map gov_status %s to %s', async (gov_status, expected) => {
      const { http, adapter } = setup();
      http.on('GET', '/invoices/77.json', { gov_status, gov_id: null });
      expect((await adapter.getClearanceStatus(record())).regulatoryStatus).toBe(expected);
    });

    it('should report the KSeF number, and the errors of a refusal', async () => {
      const { http, adapter } = setup();
      http
        .on('GET', '/invoices/77.json', { gov_status: 'ok', gov_id: '525-1' })
        .on('GET', '/invoices/77.json', { gov_status: 'send_error', gov_error_messages: ['a', 'b'] })
        .on('GET', '/invoices/77.json', { gov_status: 'server_error' });
      expect((await adapter.getClearanceStatus(record())).clearanceReference).toBe('525-1');
      expect((await adapter.getClearanceStatus(record())).clearanceDetail).toBe('a; b');
      // Fakturownia does not retry this one, so the operator has to be told.
      expect((await adapter.getClearanceStatus(record())).clearanceDetail).toMatch(/send it to KSeF again/);
    });

    it('should read each document kind from its own address', async () => {
      const { http, adapter } = setup();
      const file = { data: new Uint8Array([1]), contentType: 'text/xml' };
      http
        .on('BINARY', '/invoices/77/attachment', file)
        .on('BINARY', '/invoices/77.pdf', file);
      await adapter.getRegulatoryDocument(record());
      await adapter.getRegulatoryDocument(record(), 'rendered');
      expect(http.calls.map((call) => call.query?.kind)).toEqual(['gov_upo', undefined]);
    });

    it('should not claim to serve the source XML', async () => {
      await expect(setup().adapter.getRegulatoryDocument(record(), 'source')).rejects.toBeInstanceOf(
        UnsupportedRegulatoryDocumentKindError
      );
    });

    it('should say a missing UPO is not ready yet', async () => {
      const { http, adapter } = setup();
      http.on('BINARY', '/invoices/77/attachment', null);
      await expect(adapter.getRegulatoryDocument(record())).rejects.toBeInstanceOf(
        RegulatoryDocumentNotReadyError
      );
    });
  });

  describe('recovery', () => {
    it('should locate a document by its key', async () => {
      const { http, adapter } = setup();
      http.on('GET', '/invoices.json', [CREATED]).on('GET', '/invoices.json', []);
      expect(await adapter.locateByQuery({ idempotencyKey: 'key-1' })).toEqual({
        providerInvoiceId: '77',
        regulatoryStatus: 'submitted',
        clearanceReference: null,
      });
      expect(await adapter.locateByQuery({ idempotencyKey: 'key-1' })).toBeNull();
      expect(await adapter.locateByQuery({})).toBeNull();
    });

    it('should resolve a correction left in doubt', async () => {
      const { http, adapter } = setup();
      http
        .on('GET', '/invoices.json', [{ ...CREATED, kind: 'correction', oid: toOid('corr-1') }])
        .on('GET', '/invoices.json', []);
      expect(await adapter.resolvePendingDocument(toOid('corr-1'))).toMatchObject({
        state: 'created',
        providerInvoiceId: '77',
        providerInvoiceNumber: '23/12/2026',
      });
      expect((await adapter.resolvePendingDocument(toOid('corr-1'))).state).toBe('refused');
    });

    it('should return null for a document that does not exist', async () => {
      const { http, adapter } = setup();
      http.on('GET', '/invoices/9.json', new FakturowniaApiError('x', 404));
      expect(await adapter.getInvoice({ providerInvoiceId: '9' })).toBeNull();
      expect(await adapter.getInvoice({ orderId: 'o1' })).toBeNull();
    });
  });

  describe('bank accounts', () => {
    const ACCOUNTS = [
      {
        id: 1,
        bank_name: 'Santander',
        bank_account_number: 'PL61',
        bank_account_version_departments: [{ department_id: 5, main_on_department: true }],
      },
      { id: 2, bank_name: null, bank_account_number: 'PL62', bank_account_version_departments: [{ department_id: 5 }] },
      { id: 3, bank_name: 'Empty', bank_account_number: '' },
    ];

    it('should list the accounts that have a number', async () => {
      const { http, adapter } = setup();
      http.on('GET', '/bank_accounts.json', ACCOUNTS);
      expect(await adapter.listBankAccounts()).toEqual([
        { id: '1', accountNumber: 'PL61', bankName: 'Santander', isDefault: true },
        { id: '2', accountNumber: 'PL62', bankName: 'Bank', isDefault: false },
      ]);
    });
  });
});
