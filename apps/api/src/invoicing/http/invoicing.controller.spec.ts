/**
 * InvoicingController unit tests (#1119, #1224)
 *
 * Covers all endpoints: the issue/retry/list endpoints (orders + invoice service
 * seams mocked — NO repository ports); and the UPO download endpoint (repository
 * + integrations service mocked).
 *
 * @module apps/api/src/invoicing/http
 */
import { SALES_SPACE_SCOPE_SERVICE_TOKEN } from '@openlinker/core/sales-spaces';
import { singleSalesSpaceScopeService } from '@openlinker/core/sales-spaces/testing';
import { Test } from '@nestjs/testing';
import {
  ConflictException,
  NotFoundException,
  NotImplementedException,
  BadRequestException,
  BadGatewayException,
  UnprocessableEntityException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ORDER_BUNDLE_DOCUMENT_SERVICE_TOKEN,
  ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN,
} from '@openlinker/core/orders';
import {
  DOCUMENT_EMAIL_DELIVERY_SERVICE_TOKEN,
  SALES_DOCUMENT_SETTINGS_SERVICE_TOKEN,
} from '@openlinker/core/sales-documents';
import {
  INVOICE_SERVICE_TOKEN,
  INVOICE_ATTACHMENT_SERVICE_TOKEN,
  type IInvoiceAttachmentService,
  InvoiceRecord as InvoiceRecordClass,
  InvoiceRecordNotFoundException,
  RegulatoryDocumentNotReadyError,
  UnsupportedRegulatoryDocumentKindError,
  DuplicateInvoiceRecordException,
  OrderAlreadyInvoicedException,
  BuyerProfile,
  PAYMENT_STATUS_REFRESH_SERVICE_TOKEN,
} from '@openlinker/core/invoicing';
import type {
  IInvoiceService,
  InvoiceRecord,
  InvoicingPort,
  IssuedDocumentContent,
  IPaymentStatusRefreshService,
  RegulatoryDocument,
  StoredDocument,
} from '@openlinker/core/invoicing';
import type { IOrderRecordService } from '@openlinker/core/orders';
import {
  ORDER_RECORD_SERVICE_TOKEN,
  ORDER_REFUND_SERVICE_TOKEN,
  INVOICE_MARKETPLACE_UPLOAD_SERVICE_TOKEN,
  OrderRecord,
  OrderSnapshotUnavailableError,
} from '@openlinker/core/orders';
import {
  AdapterNotFoundException,
  CapabilityNotSupportedException,
  INTEGRATIONS_SERVICE_TOKEN,
} from '@openlinker/core/integrations';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import { CONNECTION_PORT_TOKEN } from '@openlinker/core/identifier-mapping';
import type { Connection, ConnectionPort } from '@openlinker/core/identifier-mapping';
import { Logger } from '@openlinker/shared/logging';
import 'reflect-metadata';
import type { AuthenticatedUser } from '../../auth/auth.types';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { InvoicingController } from './invoicing.controller';

const NOW = new Date('2026-06-23T10:00:00.000Z');

// W2: SAMPLE_CONTENT and helpers used in content snapshot tests.
// clearedRecord() is defined in the UPO describe block below; forward-declared here
// for use by pendingRecord/recordWithContent at the top-level.
const SAMPLE_CONTENT: IssuedDocumentContent = {
  seller: {
    name: 'Acme Sp. z o.o.',
    taxId: { scheme: 'pl-nip', value: '1234567890' },
    address: { line1: 'ul. Testowa 1', line2: null, city: 'Warszawa', postalCode: '00-001', countryIso2: 'PL' },
  },
  buyer: {
    name: 'Jan Kowalski',
    taxId: null,
    address: { line1: 'ul. Kupna 2', line2: null, city: 'Kraków', postalCode: '30-001', countryIso2: 'PL' },
  },
  lines: [{ name: 'Widget', quantity: 1, unitNet: 100, taxRate: '23', net: 100, tax: 23, gross: 123 }],
  taxBreakdown: [{ rate: '23', net: 100, tax: 23, gross: 123 }],
  totals: { net: 100, tax: 23, gross: 123 },
  currency: 'PLN',
  issueDate: '2026-04-01T12:00:00.000Z',
  saleDate: null,
  payment: null,
};

function makeInvoiceRecord(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  const base = {
    id: 'inv_1',
    connectionId: 'conn_1',
    orderId: 'ol_order_1',
    providerType: 'subiekt-gt',
    documentType: 'invoice',
    status: 'issued',
    providerInvoiceId: 'FV/2026/1',
    providerInvoiceNumber: 'FV/2026/1',
    regulatoryStatus: 'not-applicable',
    clearanceReference: null,
    idempotencyKey: 'secret-key',
    pdfUrl: null,
    issuedAt: NOW,
    errorMessage: 'internal diagnostic',
    failureMode: null,
    failureCode: null,
    failureReason: null,
    leaseExpiresAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    isIssued: true,
    ...overrides,
  };
  // Mirror the real entity derivations (#1200) so the controller's gates can call
  // them: a live `issuing` lease is "in progress" (AC-5); `isReattemptableFailure`
  // is the batch-retry eligibility gate (#1245).
  return {
    ...base,
    isLeaseLive(now: Date): boolean {
      return (
        base.status === 'issuing' &&
        base.leaseExpiresAt !== null &&
        (base.leaseExpiresAt).getTime() > now.getTime()
      );
    },
    get isReattemptableFailure(): boolean {
      return base.status === 'failed' && base.failureMode === 'rejected';
    },
  } as InvoiceRecord;
}

function recordWithContent(
  content: IssuedDocumentContent | null,
  // #2076: the issuance-time line snapshot. Defaults to null, which is the
  // LEGACY shape (content written before the snapshot column existed) — so a
  // caller that wants the modern both-present shape must say so explicitly.
  issuedLineSnapshot: unknown = null,
): InvoiceRecord {
  const issuedAt = new Date('2026-04-01T12:00:00Z');
  const r = new InvoiceRecordClass(
    'rec-inv-1',
    'conn-ksef-1',
    'ol_order_001',
    'ksef',
    'invoice',
    'issued',
    'SESSION:INVOICE',
    null,
    'accepted',
    '5265877635-20250826-0100001AF629-AF',
    null,
    null,
    issuedAt,
    null,
    issuedAt,
    issuedAt,
    // failureMode, failureCode, failureReason, leaseExpiresAt, hasBuyerTaxId
    null, null, null, null, false,
    content,
  );
  (r as unknown as { issuedLineSnapshot: unknown }).issuedLineSnapshot = issuedLineSnapshot;
  return r as unknown as InvoiceRecord;
}

function makeOrderRecord(snapshot?: Record<string, unknown>): OrderRecord {
  return new OrderRecord(
    'ol_order_1',
    'cust_1',
    'conn_src',
    null,
    snapshot ?? {
      id: 'ol_order_1',
      status: 'processing',
      items: [{ id: 'li_1', productId: 'p_1', quantity: 1, price: 100, name: 'Widget' }],
      totals: { subtotal: 100, tax: 0, shipping: 0, total: 100, currency: 'PLN', taxTreatment: 'inclusive' },
      billingAddress: {
        firstName: 'Jan',
        lastName: 'Kowalski',
        address1: 'ul. Testowa 1',
        city: 'Poznań',
        postalCode: '61-001',
        country: 'PL',
      },
      createdAt: '2026-06-20T08:00:00.000Z',
      updatedAt: '2026-06-21T09:30:00.000Z',
    },
    [],
    'ready',
    NOW,
    NOW,
  );
}

const SAMPLE_SOURCE: StoredDocument = {
  contentType: 'application/xml',
  contentBase64: Buffer.from('<Document>fake</Document>', 'utf-8').toString('base64'),
};

function recordWithSource(source: StoredDocument | null): InvoiceRecord {
  const issuedAt = new Date('2026-04-01T12:00:00Z');
  const r = new InvoiceRecordClass(
    'rec-inv-1',
    'conn-ksef-1',
    'ol_order_001',
    'ksef',
    'invoice',
    'issued',
    'SESSION:INVOICE',
    null,
    'accepted',
    '5265877635-20250826-0100001AF629-AF',
    null,
    null,
    issuedAt,
    null,
    issuedAt,
    issuedAt,
    // failureMode, failureCode, failureReason, leaseExpiresAt, hasBuyerTaxId, documentContent
    null, null, null, null, false, null,
    source,
  );
  return r as unknown as InvoiceRecord;
}

function clearedRecord(): InvoiceRecordClass {
  return new InvoiceRecordClass(
    'rec-inv-1',
    'conn-ksef-1',
    'ol_order_001',
    'ksef',
    'invoice',
    'issued',
    'SESSION:INVOICE',
    null,
    'accepted',
    '5265877635-20250826-0100001AF629-AF',
    null,
    null,
    new Date('2026-04-01T12:00:00Z'),
    null,
    new Date('2026-04-01T12:00:00Z'),
    new Date('2026-04-01T12:00:00Z'),
  );
}

function pendingRecord(): InvoiceRecordClass {
  const r = clearedRecord();
  return new InvoiceRecordClass(
    r.id,
    r.connectionId,
    r.orderId,
    r.providerType,
    r.documentType,
    'issued',
    r.providerInvoiceId,
    r.providerInvoiceNumber,
    'submitted',
    null,
    r.idempotencyKey,
    r.pdfUrl,
    r.issuedAt,
    r.errorMessage,
    r.createdAt,
    r.updatedAt,
  );
}

function mockResponse(): Response & {
  headers: Record<string, string>;
  body: Buffer | null;
} {
  const headers: Record<string, string> = {};
  let body: Buffer | null = null;
  const res = {
    headers,
    get body(): Buffer | null {
      return body;
    },
    setHeader(name: string, value: string): void {
      headers[name] = value;
    },
    send(payload: Buffer): void {
      body = payload;
    },
  };
  return res as unknown as Response & { headers: Record<string, string>; body: Buffer | null };
}

describe('InvoicingController', () => {
  let controller: InvoicingController;
  let invoiceService: jest.Mocked<IInvoiceService>;
  let orders: jest.Mocked<IOrderRecordService>;
  let integrations: jest.Mocked<IIntegrationsService>;
  let paymentStatusRefreshService: jest.Mocked<IPaymentStatusRefreshService>;
  let connectionPort: jest.Mocked<Pick<ConnectionPort, 'get'>>;
  let attachments: jest.Mocked<IInvoiceAttachmentService>;
  let documentEmails: { sendInvoiceEmail: jest.Mock };
  let documentEmailDeliveries: { listForOrder: jest.Mock };

  beforeEach(async () => {
    attachments = {
      resolveAttachment: jest.fn().mockResolvedValue(null),
      describeAttachment: jest.fn().mockResolvedValue(null),
    };
    documentEmails = { sendInvoiceEmail: jest.fn() };
    documentEmailDeliveries = { listForOrder: jest.fn().mockResolvedValue([]) };
    invoiceService = {
      issueInvoice: jest.fn(),
      issueCorrection: jest.fn(),
      getInvoice: jest.fn().mockResolvedValue(null),
      getInvoiceById: jest.fn().mockResolvedValue(null),
      // #2047: the connection-agnostic read backing GET without a connectionId.
      getLatestInvoiceForOrder: jest.fn().mockResolvedValue(null),
      listRecentByConnectionId: jest.fn().mockResolvedValue([]),
      // #2374 — the correction-proposal read.
      getLatestIssuedInvoiceForOrder: jest.fn().mockResolvedValue(null),
      getInFlightIssuance: jest.fn().mockResolvedValue(null),
      listInvoiceConnectionIdsForOrder: jest.fn().mockResolvedValue([]),
      listInvoices: jest.fn(),
      applyRegulatoryClearance: jest.fn(),
      listInvoicesKeyset: jest.fn(),
    } as unknown as jest.Mocked<IInvoiceService>;
    orders = {
      getOrderRecord: jest.fn(),
      findByIds: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<IOrderRecordService>;

    const mockIntegrations = {
      getCapabilityAdapter: jest.fn(),
    } as unknown as jest.Mocked<IIntegrationsService>;

    paymentStatusRefreshService = {
      refreshByExternalId: jest.fn().mockResolvedValue({ outcome: 'updated', paymentStatus: 'paid' }),
    } as unknown as jest.Mocked<IPaymentStatusRefreshService>;

    // Default: a connection with no invoicing shipping-line label configured, so
    // issuance defaults to the mapper's neutral label (#1562).
    connectionPort = {
      get: jest.fn().mockResolvedValue({ id: 'conn_1', config: {} } as unknown as Connection),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [InvoicingController],
      providers: [
        { provide: SALES_SPACE_SCOPE_SERVICE_TOKEN, useValue: singleSalesSpaceScopeService() },
        { provide: INVOICE_SERVICE_TOKEN, useValue: invoiceService },
        { provide: ORDER_RECORD_SERVICE_TOKEN, useValue: orders },
        {
          provide: ORDER_REFUND_SERVICE_TOKEN,
          useValue: { getRefundSummariesForOrders: jest.fn().mockResolvedValue(new Map()) },
        },
        { provide: INTEGRATIONS_SERVICE_TOKEN, useValue: mockIntegrations },
        { provide: PAYMENT_STATUS_REFRESH_SERVICE_TOKEN, useValue: paymentStatusRefreshService },
        { provide: CONNECTION_PORT_TOKEN, useValue: connectionPort },
        { provide: INVOICE_ATTACHMENT_SERVICE_TOKEN, useValue: attachments },
        {
          provide: INVOICE_MARKETPLACE_UPLOAD_SERVICE_TOKEN,
          useValue: { enqueueUpload: jest.fn().mockResolvedValue('enqueued'), getStatus: jest.fn().mockResolvedValue([]) },
        },
        { provide: ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN, useValue: documentEmails },
        {
          provide: ORDER_BUNDLE_DOCUMENT_SERVICE_TOKEN,
          useValue: { resolveForDocuments: jest.fn().mockResolvedValue(undefined) },
        },
        { provide: DOCUMENT_EMAIL_DELIVERY_SERVICE_TOKEN, useValue: documentEmailDeliveries },
        {
          provide: SALES_DOCUMENT_SETTINGS_SERVICE_TOKEN,
          useValue: { getGiftDocumentForm: jest.fn().mockResolvedValue({ form: 'technical-cent', source: 'default' }) },
        },
      ],
    }).compile();

    controller = moduleRef.get(InvoicingController);
    integrations = moduleRef.get(INTEGRATIONS_SERVICE_TOKEN);
  });

  it('instantiates', () => {
    expect(controller).toBeDefined();
  });

  describe('POST /invoices (issue / re-issue)', () => {
    const dto = { connectionId: 'conn_1', orderId: 'ol_order_1' };

    it('404 NotFound when the order record does not exist', async () => {
      orders.getOrderRecord.mockResolvedValue(null);
      await expect(controller.issueInvoice(dto)).rejects.toBeInstanceOf(NotFoundException);
      expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    });

    it('DEF-26: 409 naming the code to acknowledge when the order is cancelled', async () => {
      const cancelled = makeOrderRecord({
        ...(makeOrderRecord().orderSnapshot),
        status: 'cancelled',
      });
      orders.getOrderRecord.mockResolvedValue(cancelled);
      invoiceService.getInvoice.mockResolvedValue(null);

      const error = await controller.issueInvoice(dto).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'ORDER_CANCELLED',
        warningCode: 'order-cancelled',
      });
      expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    });

    it('DEF-26: issues a cancelled order once the operator acknowledged it', async () => {
      const cancelled = makeOrderRecord({
        ...(makeOrderRecord().orderSnapshot),
        status: 'cancelled',
      });
      orders.getOrderRecord.mockResolvedValue(cancelled);
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord({ status: 'issued' }));

      await controller.issueInvoice({ ...dto, acknowledgeWarnings: ['order-cancelled'] });

      expect(invoiceService.issueInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ acknowledgedWarnings: ['order-cancelled'] }),
      );
    });

    it('409 Conflict when an issued invoice already exists', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(makeInvoiceRecord({ status: 'issued' }));
      await expect(controller.issueInvoice(dto)).rejects.toBeInstanceOf(ConflictException);
      expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    });

    it('409 Conflict when a pending invoice is in progress', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(makeInvoiceRecord({ status: 'pending' }));
      await expect(controller.issueInvoice(dto)).rejects.toBeInstanceOf(ConflictException);
    });

    it('409 Conflict when a row under a LIVE issuing lease is in progress (#1200)', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(
        makeInvoiceRecord({ status: 'issuing', leaseExpiresAt: new Date(Date.now() + 60_000) }),
      );
      await expect(controller.issueInvoice(dto)).rejects.toBeInstanceOf(ConflictException);
      // An original attempt is mid-flight: never report a fresh 201, never re-issue.
      expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    });

    it('does NOT 409 an EXPIRED issuing lease — it is re-claimable, so issuance proceeds (#1200)', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(
        makeInvoiceRecord({ status: 'issuing', leaseExpiresAt: new Date(Date.now() - 60_000) }),
      );
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord({ status: 'issued' }));
      await controller.issueInvoice(dto);
      expect(invoiceService.issueInvoice).toHaveBeenCalled();
    });

    it('422 when the order record is not `ready` (snapshot unavailable)', async () => {
      const awaiting = new OrderRecord(
        'ol_order_1', null, 'conn_src', null, {}, [], 'awaiting_mapping', NOW, NOW,
      );
      orders.getOrderRecord.mockResolvedValue(awaiting);
      invoiceService.getInvoice.mockResolvedValue(null);
      await expect(controller.issueInvoice(dto)).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('FIRST keyless issue (no prior row) passes idempotencyKey: undefined', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      await controller.issueInvoice(dto);
      expect(invoiceService.issueInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ connectionId: 'conn_1', orderId: 'ol_order_1' }),
      );
      const cmd = invoiceService.issueInvoice.mock.calls[0][0];
      expect(cmd.idempotencyKey).toBeUndefined();
    });

    // #1562: the connection's operator-supplied shipping-line label names the
    // gross shipping line the mapper appends when the order has shipping > 0.
    const orderWithShipping = (): OrderRecord =>
      makeOrderRecord({
        id: 'ol_order_1',
        status: 'processing',
        items: [{ id: 'li_1', productId: 'p_1', quantity: 1, price: 100, name: 'Widget' }],
        totals: { subtotal: 100, tax: 0, shipping: 10, total: 110, currency: 'PLN', taxTreatment: 'inclusive' },
        billingAddress: {
          firstName: 'Jan',
          lastName: 'Kowalski',
          address1: 'ul. Testowa 1',
          city: 'Poznań',
          postalCode: '61-001',
          country: 'PL',
        },
        createdAt: '2026-06-20T08:00:00.000Z',
        updatedAt: '2026-06-21T09:30:00.000Z',
      });

    const lastLineName = (): string => {
      const cmd = invoiceService.issueInvoice.mock.calls[0][0];
      return cmd.lines[cmd.lines.length - 1].name;
    };

    it('threads config.invoicing.shippingLineName into the shipping line', async () => {
      orders.getOrderRecord.mockResolvedValue(orderWithShipping());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      connectionPort.get.mockResolvedValue({
        id: 'conn_1',
        config: { invoicing: { shippingLineName: 'Koszt wysyłki' } },
      } as unknown as Connection);
      await controller.issueInvoice(dto);
      expect(connectionPort.get).toHaveBeenCalledWith('conn_1');
      expect(lastLineName()).toBe('Koszt wysyłki');
    });

    it('takes 0.01 from a paid line for a gift when the order-source connection chose show and the adapter refuses zero (#3930)', async () => {
      const record = makeOrderRecord({
        id: 'ol_order_1',
        status: 'processing',
        billingAddress: {
          firstName: 'Jan',
          lastName: 'Kowalski',
          address1: 'ul. Testowa 1',
          city: 'Poznań',
          postalCode: '61-001',
          country: 'PL',
        },
        createdAt: '2026-06-20T08:00:00.000Z',
        updatedAt: '2026-06-21T09:30:00.000Z',
        items: [
          { id: 'li_1', productId: 'p_1', quantity: 1, price: 100, name: 'Widget' },
          { id: 'g1', productId: 'p_g', quantity: 1, price: 0, name: 'Gift', gift: { source: 'channel' } },
        ],
        totals: { subtotal: 100, tax: 0, shipping: 0, total: 100, currency: 'PLN', taxTreatment: 'inclusive' },
      });
      orders.getOrderRecord.mockResolvedValue(record);
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      connectionPort.get.mockResolvedValue({
        id: 'any',
        config: { giftOnDocuments: { form: 'show-zero' } },
      } as unknown as Connection);
      integrations.getCapabilityAdapter.mockResolvedValue({
        acceptsZeroValueLine: () => false,
      } as never);
      await controller.issueInvoice(dto);
      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith('conn_1', 'Invoicing');
      const cmd = invoiceService.issueInvoice.mock.calls[0][0];
      expect(cmd.lines).toHaveLength(2);
      expect(cmd.lines[1].unitPriceGross).toBeCloseTo(0.01);
      const total = cmd.lines.reduce((n, l) => n + Math.round(l.quantity * l.unitPriceGross * 100), 0);
      expect(total).toBe(10000);
    });

    it('warn-logs, and still issues, when the saved gift form cannot be read', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      orders.getOrderRecord.mockResolvedValue(orderWithShipping());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      const settings = controller['salesDocumentSettings'] as unknown as { getGiftDocumentForm: jest.Mock };
      settings.getGiftDocumentForm.mockRejectedValueOnce(new Error('db down'));

      await controller.issueInvoice(dto);

      expect(invoiceService.issueInvoice).toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('gift document form could not be read'));
      warnSpy.mockRestore();
    });

    it('still issues when the adapter cannot be resolved for the zero-line declaration (#3930)', async () => {
      orders.getOrderRecord.mockResolvedValue(orderWithShipping());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      integrations.getCapabilityAdapter.mockRejectedValue(new Error('no adapter'));
      await controller.issueInvoice(dto);
      expect(invoiceService.issueInvoice).toHaveBeenCalled();
    });

    it('falls back to the neutral default shipping label when none is configured', async () => {
      orders.getOrderRecord.mockResolvedValue(orderWithShipping());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      await controller.issueInvoice(dto);
      expect(lastLineName()).toBe('Shipping');
    });

    it('falls back to the neutral default when the connection lookup fails, and logs it at debug', async () => {
      const debugSpy = jest
        .spyOn(Logger.prototype, 'debug')
        .mockImplementation(() => undefined);
      orders.getOrderRecord.mockResolvedValue(orderWithShipping());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      connectionPort.get.mockRejectedValue(new Error('connection gone'));
      await controller.issueInvoice(dto);
      expect(lastLineName()).toBe('Shipping');
      // A swallowed lookup failure must still be observable (#1565 review).
      expect(debugSpy).toHaveBeenCalledWith(
        expect.stringContaining('Shipping-line label lookup failed for connection conn_1'),
      );
      debugSpy.mockRestore();
    });

    it('keyless re-issue over a KEYED failed row reuses that row\'s own idempotencyKey', async () => {
      // The prior failed row carried a key; re-issue MUST target that key so the
      // service's findByIdempotencyKey retry path (R2/R3) reuses the same row
      // rather than starting a fresh attempt (which would duplicate the row +
      // make a second provider call).
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(
        makeInvoiceRecord({ status: 'failed', idempotencyKey: 'prior-key' }),
      );
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      await controller.issueInvoice(dto);
      const cmd = invoiceService.issueInvoice.mock.calls[0][0];
      expect(cmd.idempotencyKey).toBe('prior-key');
    });

    it('keyless re-issue over a KEYLESS failed row stays keyless (cannot dedup; R1)', async () => {
      // A first keyless issue persists the failed row with idempotencyKey=null.
      // There is no key to dedup against, so synthesizing one would only miss the
      // null-keyed row and duplicate it. The re-issue is a fresh keyless attempt.
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(
        makeInvoiceRecord({ status: 'failed', idempotencyKey: null }),
      );
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      await controller.issueInvoice(dto);
      const cmd = invoiceService.issueInvoice.mock.calls[0][0];
      expect(cmd.idempotencyKey).toBeUndefined();
    });

    it('keyless re-issue over a REFUSED row starts its next attempt (#3960)', async () => {
      // Re-sending under the refused key reaches a provider that answers it with
      // the document it already refused, so the controller names the refused
      // row and the service starts the next attempt under a new key.
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(
        makeInvoiceRecord({
          id: 'inv_refused',
          status: 'failed',
          failureMode: 'rejected',
          idempotencyKey: 'prior-key',
        }),
      );
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      await controller.issueInvoice(dto);
      expect(invoiceService.issueInvoice.mock.calls[0][1]).toEqual({ retryOf: 'inv_refused' });
    });

    it('caller-supplied idempotencyKey passes through to the mapper verbatim', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      await controller.issueInvoice({ ...dto, idempotencyKey: 'caller-key' });
      const cmd = invoiceService.issueInvoice.mock.calls[0][0];
      expect(cmd.idempotencyKey).toBe('caller-key');
    });

    it('composes buyer + lines server-side from the order (client sends neither)', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      await controller.issueInvoice({ ...dto, buyerTaxId: { scheme: 'pl-nip', value: '1234' } });
      const cmd = invoiceService.issueInvoice.mock.calls[0][0];
      expect(cmd.buyer.name).toBe('Jan Kowalski');
      expect(cmd.lines).toHaveLength(1);
      expect(cmd.currency).toBe('PLN');
      // B2B because a tax id was supplied.
      expect(cmd.buyer.type).toBe('company');
    });

    it('CapabilityNotSupportedException propagates UNCAUGHT (not converted to 422)', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockRejectedValue(
        new CapabilityNotSupportedException('subiekt-gt', 'Invoicing'),
      );
      await expect(controller.issueInvoice(dto)).rejects.toBeInstanceOf(
        CapabilityNotSupportedException,
      );
    });

    it('AdapterNotFoundException -> 502 provider-unavailable message', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockRejectedValue(new AdapterNotFoundException('subiekt-gt'));
      await expect(controller.issueInvoice(dto)).rejects.toBeInstanceOf(BadGatewayException);
    });

    it('422 when the order snapshot has no usable buyer address', async () => {
      orders.getOrderRecord.mockResolvedValue(
        makeOrderRecord({
          id: 'ol_order_1',
          status: 'processing',
          items: [{ id: 'li_1', productId: 'p_1', quantity: 1, price: 100 }],
          totals: { subtotal: 100, tax: 0, shipping: 0, total: 100, currency: 'PLN', taxTreatment: 'inclusive' },
          createdAt: '2026-06-20T08:00:00.000Z',
          updatedAt: '2026-06-21T09:30:00.000Z',
        }),
      );
      invoiceService.getInvoice.mockResolvedValue(null);
      // No address at all -> rehydration raises OrderSnapshotUnavailableError -> 422.
      await expect(controller.issueInvoice(dto)).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('mapper InvalidBuyerProfileError (address present, no name) -> 400', async () => {
      orders.getOrderRecord.mockResolvedValue(
        makeOrderRecord({
          id: 'ol_order_1',
          status: 'processing',
          items: [{ id: 'li_1', productId: 'p_1', quantity: 1, price: 100 }],
          totals: { subtotal: 100, tax: 0, shipping: 0, total: 100, currency: 'PLN', taxTreatment: 'inclusive' },
          // Address present (passes rehydration) but no company/person name -> the
          // command mapper throws InvalidBuyerProfileError -> 400.
          billingAddress: { address1: 'ul. X 1', city: 'Poznań', postalCode: '61-001', country: 'PL' },
          createdAt: '2026-06-20T08:00:00.000Z',
          updatedAt: '2026-06-21T09:30:00.000Z',
        }),
      );
      invoiceService.getInvoice.mockResolvedValue(null);
      await expect(controller.issueInvoice(dto)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('adapter rejection -> 422 GENERIC message; provider text NOT in the body', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockRejectedValue(
        new Error('NIP 1234 rejected by KSeF: buyer Jan Kowalski invalid'),
      );
      const error = await controller.issueInvoice(dto).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      const message = (error as Error).message;
      expect(message).not.toContain('Kowalski');
      expect(message).not.toContain('KSeF');
      expect(message).toContain('correlationId');
    });

    it('classified rejection -> 422 with the closed failureCode and no correlation id (#3772)', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockRejectedValue(
        Object.assign(new Error('NIP 1234 rejected: buyer Jan Kowalski invalid'), {
          failureMode: 'rejected',
          reason: 'The buyer tax id is invalid for buyer Jan Kowalski',
        }),
      );
      const error = await controller.issueInvoice(dto).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      const body = (error as UnprocessableEntityException).getResponse() as Record<string, unknown>;
      expect(body).toEqual({
        message: 'The buyer tax identifier was rejected as invalid.',
        error: 'InvoiceIssueRejected',
        statusCode: 422,
        code: 'INVOICE_ISSUE_REJECTED',
        params: { failureCode: 'buyer-tax-id-invalid' },
        failureCode: 'buyer-tax-id-invalid',
      });
      // A marker-classified code keeps its FIXED sentence: the provider's
      // words, which may echo buyer data, never reach the body.
      expect(JSON.stringify(body)).not.toContain('Kowalski');
    });

    it('declared in-doubt -> 504 INVOICE_ISSUE_IN_DOUBT, never "rejected by the provider" (#4624)', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockRejectedValue(
        Object.assign(new Error('task did not resolve within 30000ms'), { failureMode: 'in-doubt' }),
      );
      const error = await controller.issueInvoice(dto).catch((e: unknown) => e);
      const body = (error as { getResponse(): Record<string, unknown>; getStatus(): number });
      expect(body.getStatus()).toBe(504);
      expect(body.getResponse()).toMatchObject({ code: 'INVOICE_ISSUE_IN_DOUBT' });
      expect(JSON.stringify(body.getResponse())).not.toContain('rejected by the provider');
    });

    it('connection-setup refusal -> 422 carrying the adapter reason the panel shows (#3772)', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      const reason =
        'This connection has no seller tax number set, which every invoice requires. Set it on the connection and re-issue.';
      invoiceService.issueInvoice.mockRejectedValue(
        Object.assign(new Error('cannot invoice order ol_order_1'), {
          failureMode: 'rejected',
          failureCause: 'connection-setup',
          reason,
        }),
      );
      const error = await controller.issueInvoice(dto).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect((error as UnprocessableEntityException).getResponse()).toEqual({
        message: reason,
        error: 'InvoiceIssueRejected',
        statusCode: 422,
        code: 'INVOICE_ISSUE_REJECTED',
        params: { failureCode: 'connection-setup-incomplete' },
        failureCode: 'connection-setup-incomplete',
        failureReason: reason,
      });
    });

    it('refused connection setting -> 422 carrying the adapter reason, so the panel can link to the connection', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      const reason =
        'The seller tax number on this connection is not the one registered with your eparagony account. Correct it in the connection settings, then retry (code 41).';
      invoiceService.issueInvoice.mockRejectedValue(
        Object.assign(new Error('eparagony.pl POST documents failed (400)'), {
          failureMode: 'rejected',
          failureCause: 'connection-setting-rejected',
          reason,
        }),
      );
      const error = await controller.issueInvoice(dto).catch((e: unknown) => e);
      expect((error as UnprocessableEntityException).getResponse()).toEqual({
        message: reason,
        error: 'InvoiceIssueRejected',
        statusCode: 422,
        code: 'INVOICE_ISSUE_REJECTED',
        params: { failureCode: 'connection-setting-rejected' },
        failureCode: 'connection-setting-rejected',
        failureReason: reason,
      });
    });

    it('vouched provider reason -> 422 message carries the provider code', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockRejectedValue(
        Object.assign(new Error('eparagony.pl POST documents failed (400)'), {
          failureMode: 'rejected',
          reasonIsOperatorSafe: true,
          reason: 'The provider rejected the document (code 57).',
        }),
      );
      const error = await controller.issueInvoice(dto).catch((e: unknown) => e);
      expect((error as UnprocessableEntityException).getResponse()).toEqual({
        message: 'The provider rejected the document (code 57).',
        error: 'InvoiceIssueRejected',
        statusCode: 422,
        code: 'INVOICE_ISSUE_REJECTED',
        params: { failureCode: 'provider-rejected' },
        failureCode: 'provider-rejected',
      });
    });

    it('OrderSnapshotUnavailableError from the service path -> 422 generic', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockRejectedValue(
        new OrderSnapshotUnavailableError('ol_order_1', 'redacted'),
      );
      await expect(controller.issueInvoice(dto)).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('success -> 201 DTO with no errorMessage and no idempotencyKey', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord());
      const result = await controller.issueInvoice(dto);
      expect(result.id).toBe('inv_1');
      expect(result.status).toBe('issued');
      expect(result).not.toHaveProperty('errorMessage');
      expect(result).not.toHaveProperty('idempotencyKey');
      expect(result.issuedAt).toBe(NOW.toISOString());
      // W1: the failure-semantics fields are present (null on a success).
      expect(result.failureMode).toBeNull();
      expect(result.failureCode).toBeNull();
      expect(result.failureReason).toBeNull();
    });

    it('surfaces the W1 failure semantics (failureMode/failureCode/failureReason) on the DTO while still omitting errorMessage', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(
        makeInvoiceRecord({ status: 'failed' }),
      );
      invoiceService.issueInvoice.mockResolvedValue(
        makeInvoiceRecord({
          status: 'failed',
          failureMode: 'rejected',
          failureCode: 'buyer-tax-id-invalid',
          failureReason: 'The buyer tax identifier was rejected as invalid.',
          errorMessage: 'raw provider PII-tainted message',
        }),
      );

      // A prior `failed` row allows re-issue; the service returns a failed record
      // again, and the DTO must carry the neutral failure semantics for the FE.
      const result = await controller.issueInvoice(dto);

      expect(result.failureMode).toBe('rejected');
      expect(result.failureCode).toBe('buyer-tax-id-invalid');
      expect(result.failureReason).toBe('The buyer tax identifier was rejected as invalid.');
      // The PII-tainted internal diagnostic is NEVER exposed.
      expect(result).not.toHaveProperty('errorMessage');
    });
  });

  describe('POST /invoices/:invoiceId/correct (#1288)', () => {
    const invoiceId = 'inv_1';
    const dto = { reason: 'Customer returned 1 unit', lines: [{ originalLineNumber: 1, newQuantity: 1 }] };

    it('404 NotFound when the invoice record does not exist', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(null);
      await expect(controller.issueCorrection(invoiceId, dto)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('422 when the original invoice has no providerInvoiceId yet', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({ providerInvoiceId: null }),
      );
      await expect(controller.issueCorrection(invoiceId, dto)).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
    });

    it('422 when the original invoice is missing document number / issue date', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({ providerInvoiceNumber: null }),
      );
      await expect(controller.issueCorrection(invoiceId, dto)).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
    });

    // #3365 review: the service returns the EXISTING record unchanged on two
    // resume arms, and answering 201 Created for either states something that did
    // not happen. The sibling issue route already draws this line (#1200); this
    // one simply never applied it.
    it('409 CORRECTION_IN_PROGRESS when another attempt is still in flight', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord());
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.issueCorrection.mockResolvedValue(
        makeInvoiceRecord({
          status: 'issuing',
          leaseExpiresAt: new Date(Date.now() + 60_000),
          isIssued: false,
        }),
      );

      await expect(controller.issueCorrection(invoiceId, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('409 CORRECTION_NEEDS_RECONCILIATION for a record that ended in doubt', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord());
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.issueCorrection.mockResolvedValue(
        makeInvoiceRecord({
          status: 'failed',
          failureMode: 'in-doubt',
          leaseExpiresAt: null,
          isIssued: false,
        }),
      );

      await expect(controller.issueCorrection(invoiceId, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('still answers 201 for a same-key REPLAY of an already-issued correction', async () => {
      // Deliberately unlike the issue route's 409 on an existing document: that
      // route keys on (order, connection), where a second one is a real conflict,
      // while this keys on the caller's idempotency key, where returning the
      // original result IS the contract.
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord());
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.issueCorrection.mockResolvedValue(
        makeInvoiceRecord({ documentType: 'corrected', status: 'issued' }),
      );

      const result = await controller.issueCorrection(invoiceId, dto);

      expect(result.documentType).toBe('corrected');
    });

    it('passes originalDocument (rebuilt from the order snapshot) when the order is available', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord());
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.issueCorrection.mockResolvedValue(makeInvoiceRecord({ documentType: 'corrected' }));

      await controller.issueCorrection(invoiceId, dto);

      expect(invoiceService.issueCorrection).toHaveBeenCalledWith(
        expect.objectContaining({
          connectionId: 'conn_1',
          orderId: 'ol_order_1',
          originalProviderInvoiceId: 'FV/2026/1',
          originalDocument: expect.objectContaining({
            currency: 'PLN',
            documentType: 'invoice',
            clearanceReference: null,
            documentNumber: 'FV/2026/1',
            issueDate: '2026-06-23',
            // Rebuilt from the ORDER, so the line carries `productId` (see the
            // sibling assertion below, which reads the persisted issuedLineSnapshot
            // instead and therefore does not) and `orderLineId` - #3312's stamp of
            // the originating `OrderItem.id`, put on every line built from an order
            // snapshot and never onto a synthesized one such as shipping.
            // `objectContaining` does not recurse into this array - it is compared
            // field for field.
            lines: [
              {
                name: 'Widget',
                productId: 'p_1',
                quantity: 1,
                unitPriceGross: 100,
                taxRate: '',
                orderLineId: 'li_1',
                lineKind: 'product',
              },
            ],
          }),
        }),
      );
    });

    it('passes through documentType:corrected when correcting an already-corrected invoice', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({ documentType: 'corrected' }),
      );
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.issueCorrection.mockResolvedValue(makeInvoiceRecord({ documentType: 'corrected' }));

      await controller.issueCorrection(invoiceId, dto);

      expect(invoiceService.issueCorrection).toHaveBeenCalledWith(
        expect.objectContaining({
          originalDocument: expect.objectContaining({ documentType: 'corrected' }),
        }),
      );
    });

    it('passes originalDocument: undefined when the backing order is no longer available', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord());
      orders.getOrderRecord.mockResolvedValue(null);
      invoiceService.issueCorrection.mockResolvedValue(makeInvoiceRecord({ documentType: 'corrected' }));

      await controller.issueCorrection(invoiceId, dto);

      expect(invoiceService.issueCorrection).toHaveBeenCalledWith(
        expect.objectContaining({ originalDocument: undefined }),
      );
    });

    it('maps a provider rejection to an HTTP exception via toHttpException', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord());
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.issueCorrection.mockRejectedValue(
        new CapabilityNotSupportedException('conn_1', 'CorrectionIssuer'),
      );

      await expect(controller.issueCorrection(invoiceId, dto)).rejects.toThrow();
    });

    // #1297 — with a persisted issuance-time snapshot on the document being
    // corrected, the controller assembles `originalDocument` from it and skips
    // the order fetch entirely.
    const snapshotBuyer = new BuyerProfile(
      'ACME Sp. z o.o.',
      { scheme: 'pl-nip', value: '1234567890' },
      { line1: 'ul. X 1', line2: null, city: 'Poznań', postalCode: '60-001', countryIso2: 'PL' },
      'company',
    );
    const issuedSnapshot = {
      buyer: snapshotBuyer,
      currency: 'PLN',
      lines: [{ name: 'Widget', quantity: 2, unitPriceGross: 100, taxRate: '23' }],
    };

    it('#1297: prefers the persisted issuedLineSnapshot and does NOT fetch the order', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({ issuedLineSnapshot: issuedSnapshot, clearanceReference: 'KSEF-ORIG' }),
      );
      invoiceService.issueCorrection.mockResolvedValue(
        makeInvoiceRecord({ documentType: 'corrected' }),
      );

      await controller.issueCorrection(invoiceId, dto);

      expect(orders.getOrderRecord).not.toHaveBeenCalled();
      expect(invoiceService.issueCorrection).toHaveBeenCalledWith(
        expect.objectContaining({
          originalDocument: expect.objectContaining({
            currency: 'PLN',
            documentType: 'invoice',
            clearanceReference: 'KSEF-ORIG',
            documentNumber: 'FV/2026/1',
            issueDate: '2026-06-23',
            // Lines come from the snapshot (AS ISSUED), not the order.
            lines: [{ name: 'Widget', quantity: 2, unitPriceGross: 100, taxRate: '23' }],
            // Buyer is re-wrapped into a real BuyerProfile with the true tax id.
            buyer: expect.objectContaining({
              name: 'ACME Sp. z o.o.',
              taxId: { scheme: 'pl-nip', value: '1234567890' },
              type: 'company',
            }),
          }),
        }),
      );
    });

    it('#1297: correction-of-correction reads the prior correction record own snapshot', async () => {
      const priorCorrectionSnapshot = {
        buyer: snapshotBuyer,
        currency: 'PLN',
        // Post-correction lines of the prior correction.
        lines: [{ name: 'Widget', quantity: 2, unitPriceGross: 90, taxRate: '23' }],
      };
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({
          documentType: 'corrected',
          issuedLineSnapshot: priorCorrectionSnapshot,
        }),
      );
      invoiceService.issueCorrection.mockResolvedValue(
        makeInvoiceRecord({ documentType: 'corrected' }),
      );

      await controller.issueCorrection(invoiceId, dto);

      expect(orders.getOrderRecord).not.toHaveBeenCalled();
      expect(invoiceService.issueCorrection).toHaveBeenCalledWith(
        expect.objectContaining({
          originalDocument: expect.objectContaining({
            documentType: 'corrected',
            lines: [{ name: 'Widget', quantity: 2, unitPriceGross: 90, taxRate: '23' }],
          }),
        }),
      );
    });
  });

  describe('GET /orders/:orderId/invoice', () => {
    // The invoicing connectionId is an OPTIONAL query param (#2047). Supplied, it
    // keys the read exactly as POST wrote the row; omitted, the read spans
    // connections. Either way it is never the order's sourceConnectionId (a
    // distinct marketplace capability).
    const invoicingConn = 'conn_inv';

    it('404 when the order record does not exist', async () => {
      orders.getOrderRecord.mockResolvedValue(null);
      await expect(
        controller.getInvoiceForOrder('ol_order_1', { connectionId: invoicingConn }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('looks the invoice up by the query connectionId (NOT the order sourceConnectionId)', async () => {
      // The order was ingested on `conn_src` but the invoice was issued on a
      // distinct invoicing connection — proves GET keys off the supplied param,
      // not the marketplace source connection.
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(makeInvoiceRecord());
      await controller.getInvoiceForOrder('ol_order_1', { connectionId: invoicingConn });
      expect(invoiceService.getInvoice).toHaveBeenCalledWith({
        orderId: 'ol_order_1',
        connectionId: invoicingConn,
      });
    });

    it('404 when getInvoice returns null', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      await expect(
        controller.getInvoiceForOrder('ol_order_1', { connectionId: invoicingConn }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('200 with DTO omitting errorMessage + idempotencyKey', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(makeInvoiceRecord());
      const result = await controller.getInvoiceForOrder('ol_order_1', {
        connectionId: invoicingConn,
      });
      expect(result).not.toHaveProperty('errorMessage');
      expect(result).not.toHaveProperty('idempotencyKey');
    });

    it('resolves the invoice ACROSS connections when connectionId is omitted (#2047)', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getLatestInvoiceForOrder.mockResolvedValue(makeInvoiceRecord());

      const result = await controller.getInvoiceForOrder('ol_order_1', {});

      expect(invoiceService.getLatestInvoiceForOrder).toHaveBeenCalledWith('ol_order_1');
      expect(invoiceService.getInvoice).not.toHaveBeenCalled();
      expect(result).toHaveProperty('connectionId');
    });

    it('404 when no connection holds an invoice for the order (connectionId omitted)', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getLatestInvoiceForOrder.mockResolvedValue(null);

      await expect(controller.getInvoiceForOrder('ol_order_1', {})).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    // #2047: the panel renders only the latest record, so a pre-existing
    // duplicate on another provider has to be named or it silently disappears.
    it('reports OTHER connections holding a record for the order (connectionId omitted)', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getLatestInvoiceForOrder.mockResolvedValue(makeInvoiceRecord());
      // 'conn_1' is the returned record's own connection (see makeInvoiceRecord).
      invoiceService.listInvoiceConnectionIdsForOrder.mockResolvedValue(['conn_1', 'conn_other']);

      const result = await controller.getInvoiceForOrder('ol_order_1', {});

      // The record's OWN connection is not "another" connection.
      expect(result.otherInvoicingConnectionIds).toEqual(['conn_other']);
    });

    it('omits otherInvoicingConnectionIds entirely when only one connection holds a record', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getLatestInvoiceForOrder.mockResolvedValue(makeInvoiceRecord());
      invoiceService.listInvoiceConnectionIdsForOrder.mockResolvedValue(['conn_1']);

      const result = await controller.getInvoiceForOrder('ol_order_1', {});

      expect(result).not.toHaveProperty('otherInvoicingConnectionIds');
    });

    it('does NOT look for duplicates when the caller named a connection', async () => {
      // A caller that named a connection asked about that connection; the
      // cross-connection question is not theirs, and the extra read is not paid.
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(makeInvoiceRecord());

      await controller.getInvoiceForOrder('ol_order_1', { connectionId: invoicingConn });

      expect(invoiceService.listInvoiceConnectionIdsForOrder).not.toHaveBeenCalled();
    });
  });

  // #2047: the write-path guard surfaces as a 409 naming the issuing connection.
  describe('POST /invoices — cross-connection guard (#2047)', () => {
    it('maps OrderAlreadyInvoicedException to 409 naming the issuing connection', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockRejectedValue(
        new OrderAlreadyInvoicedException(
          'ol_order_1',
          'conn_other',
          'conn_inv',
          'issued',
          'rec-block',
        ),
      );

      const error = await controller
        .issueInvoice({ orderId: 'ol_order_1', connectionId: 'conn_inv' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      const body = (error as ConflictException).getResponse() as Record<string, unknown>;
      expect(body['error']).toBe('OrderAlreadyInvoicedException');
      expect(body['issuingConnectionId']).toBe('conn_other');
      expect(body['blockingInvoiceId']).toBe('rec-block');
    });
  });

  describe('GET /invoices (list)', () => {
    it('maps status/connection/regulatory/date-range filters + pagination to listInvoices', async () => {
      invoiceService.listInvoices.mockResolvedValue({ items: [], total: 0 });
      await controller.listInvoices({
        status: 'issued',
        connectionId: 'conn_1',
        regulatoryStatus: 'cleared',
        issuedFrom: '2026-06-01T00:00:00.000Z',
        issuedTo: '2026-06-30T00:00:00.000Z',
        taxId: 'with',
        limit: 10,
        offset: 5,
      });
      expect(invoiceService.listInvoices).toHaveBeenCalledWith(
        {
          status: 'issued',
          connectionId: 'conn_1',
          regulatoryStatus: 'cleared',
          issuedFrom: new Date('2026-06-01T00:00:00.000Z'),
          issuedTo: new Date('2026-06-30T00:00:00.000Z'),
          taxId: 'with',
        },
        { limit: 10, offset: 5 },
      );
    });

    it('should forward taxId=without to listInvoices when taxId filter is provided (#1202)', async () => {
      invoiceService.listInvoices.mockResolvedValue({ items: [], total: 0 });
      await controller.listInvoices({ taxId: 'without', limit: 20, offset: 0 });
      const filter = invoiceService.listInvoices.mock.calls[0][0] as Record<string, unknown>;
      expect(filter.taxId).toBe('without');
    });

    it('returns { items, total, limit, offset } with DTOs omitting errorMessage + idempotencyKey', async () => {
      invoiceService.listInvoices.mockResolvedValue({ items: [makeInvoiceRecord()], total: 1 });
      const result = await controller.listInvoices({ limit: 20, offset: 0 });
      expect(result.total).toBe(1);
      expect(result.limit).toBe(20);
      expect(result.offset).toBe(0);
      expect(result.items[0]).not.toHaveProperty('errorMessage');
      expect(result.items[0]).not.toHaveProperty('idempotencyKey');
    });

    it('defaults limit/offset when omitted', async () => {
      invoiceService.listInvoices.mockResolvedValue({ items: [], total: 0 });
      await controller.listInvoices({});
      expect(invoiceService.listInvoices).toHaveBeenCalledWith(expect.any(Object), {
        limit: 20,
        offset: 0,
      });
    });

    it('should populate orderSummary (#1995) from a single batched order read, deduped by orderId', async () => {
      invoiceService.listInvoices.mockResolvedValue({
        items: [
          makeInvoiceRecord({ id: 'inv_1', orderId: 'ol_order_1' }),
          makeInvoiceRecord({ id: 'inv_2', orderId: 'ol_order_1' }), // same order → deduped
          makeInvoiceRecord({ id: 'inv_3', orderId: 'ol_order_2' }),
        ],
        total: 3,
      });
      orders.findByIds.mockResolvedValue([
        {
          internalOrderId: 'ol_order_1',
          orderSnapshot: {
            orderNumber: 'ORD-001',
            items: [{ name: 'Terra Wool Coat', imageUrl: null }],
          },
        } as unknown as OrderRecord,
      ]);

      const result = await controller.listInvoices({ limit: 20, offset: 0 });

      expect(orders.findByIds).toHaveBeenCalledTimes(1);
      expect(orders.findByIds).toHaveBeenCalledWith(['ol_order_1', 'ol_order_2']);
      expect(result.items[0].orderSummary).toEqual({
        orderNumber: 'ORD-001',
        firstItemName: 'Terra Wool Coat',
        firstItemImageUrl: null,
        itemCount: 1,
      });
      expect(result.items[1].orderSummary).toEqual(result.items[0].orderSummary);
      expect(result.items[2].orderSummary).toBeNull();
    });

    it('should degrade orderSummary to null (not throw) when the batch order read fails', async () => {
      invoiceService.listInvoices.mockResolvedValue({
        items: [makeInvoiceRecord({ orderId: 'ol_order_x' })],
        total: 1,
      });
      orders.findByIds.mockRejectedValue(new Error('db blip'));

      const result = await controller.listInvoices({ limit: 20, offset: 0 });

      expect(result.items[0].orderSummary).toBeNull();
    });

    it('should not call findByIds at all for an empty page', async () => {
      invoiceService.listInvoices.mockResolvedValue({ items: [], total: 0 });
      await controller.listInvoices({});
      expect(orders.findByIds).not.toHaveBeenCalled();
    });
  });

  describe('retryInvoices (#1245)', () => {
    it('should retry a refused record as its next attempt rather than re-sending its key', async () => {
      // #3960: re-sending under the refused key reaches a provider that answers
      // it with the document it already refused, so the retry names the refused
      // record and the service starts the next attempt under a new key.
      const eligible = makeInvoiceRecord({
        id: 'inv_fail',
        status: 'failed',
        failureMode: 'rejected',
        idempotencyKey: 'key-fail',
      });
      invoiceService.getInvoiceById.mockResolvedValue(eligible);
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.issueInvoice.mockResolvedValue(
        makeInvoiceRecord({ id: 'inv_next', status: 'issued' }),
      );

      const res = await controller.retryInvoices({ invoiceIds: ['inv_fail'] });

      expect(res.retried).toBe(1);
      expect(res.skipped).toBe(0);
      expect(res.results).toEqual([{ id: 'inv_fail', outcome: 'retried', recordId: 'inv_next' }]);
      // The command rebuilt from the order snapshot carries no scheme-tagged
      // buyer tax id (the projection doesn't persist it) -> buyer.taxId is null.
      expect(invoiceService.issueInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ buyer: expect.objectContaining({ taxId: null }) }),
        { retryOf: 'inv_fail' },
      );
    });

    it('should skip an issued record server-side (never re-issues a done document)', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord({ status: 'issued' }));

      const res = await controller.retryInvoices({ invoiceIds: ['inv_1'] });

      expect(res.retried).toBe(0);
      expect(res.skipped).toBe(1);
      expect(res.results[0].outcome).toBe('skipped');
      expect(res.results[0].reason).toContain('status=issued');
      expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    });

    it('should skip an in-doubt failed record (a document may exist — no blind retry)', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({ status: 'failed', failureMode: 'in-doubt' }),
      );

      const res = await controller.retryInvoices({ invoiceIds: ['inv_1'] });

      expect(res.skipped).toBe(1);
      expect(res.results[0].reason).toContain('failureMode=in-doubt');
      expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    });

    it('should skip issuing and pending records server-side', async () => {
      invoiceService.getInvoiceById
        .mockResolvedValueOnce(makeInvoiceRecord({ id: 'inv_issuing', status: 'issuing' }))
        .mockResolvedValueOnce(makeInvoiceRecord({ id: 'inv_pending', status: 'pending' }));

      const res = await controller.retryInvoices({ invoiceIds: ['inv_issuing', 'inv_pending'] });

      expect(res.retried).toBe(0);
      expect(res.skipped).toBe(2);
      expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    });

    it('should skip an unknown id with a not-found reason', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(null);

      const res = await controller.retryInvoices({ invoiceIds: ['nope'] });

      expect(res.skipped).toBe(1);
      expect(res.results[0].reason).toContain('not found');
    });

    it('should capture a provider re-rejection as skipped without aborting the rest of the batch', async () => {
      const eligible = makeInvoiceRecord({ status: 'failed', failureMode: 'rejected' });
      const ok = makeInvoiceRecord({ id: 'inv_ok', status: 'failed', failureMode: 'rejected' });
      invoiceService.getInvoiceById
        .mockResolvedValueOnce(eligible)
        .mockResolvedValueOnce(ok);
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.issueInvoice
        .mockRejectedValueOnce(new Error('provider rejected again'))
        .mockResolvedValueOnce(makeInvoiceRecord({ status: 'issued' }));

      const res = await controller.retryInvoices({ invoiceIds: ['inv_1', 'inv_ok'] });

      expect(res.retried).toBe(1);
      expect(res.skipped).toBe(1);
      // The neutral reason never echoes the raw provider message.
      const failed = res.results.find((r) => r.id === 'inv_1');
      expect(failed?.outcome).toBe('skipped');
      expect(failed?.reason).not.toContain('provider rejected again');
      expect(failed?.reason).toContain('correlationId');
    });

    it('should de-duplicate repeated ids so an id is attempted at most once', async () => {
      const eligible = makeInvoiceRecord({ status: 'failed', failureMode: 'rejected' });
      invoiceService.getInvoiceById.mockResolvedValue(eligible);
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord({ status: 'issued' }));

      const res = await controller.retryInvoices({ invoiceIds: ['inv_1', 'inv_1'] });

      expect(res.results).toHaveLength(1);
      expect(invoiceService.issueInvoice).toHaveBeenCalledTimes(1);
    });

    it('should skip an eligible record whose backing order is no longer available', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({ status: 'failed', failureMode: 'rejected' }),
      );
      orders.getOrderRecord.mockResolvedValue(null);

      const res = await controller.retryInvoices({ invoiceIds: ['inv_1'] });

      expect(res.skipped).toBe(1);
      expect(res.results[0].reason).toContain('order');
      expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    });
  });

  describe('bulkIssueInvoices (#1355)', () => {
    const CONN = 'conn_1';

    it('should issue for orders with no existing invoice, keyed deterministically and buyerTaxId null', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord({ id: 'inv_new', status: 'issued' }));

      const res = await controller.bulkIssueInvoices({ connectionId: CONN, orderIds: ['ol_order_1'] });

      expect(res.issued).toBe(1);
      expect(res.skipped).toBe(0);
      expect(res.failed).toBe(0);
      expect(res.results).toEqual([{ orderId: 'ol_order_1', outcome: 'issued', invoiceId: 'inv_new' }]);
      expect(invoiceService.issueInvoice).toHaveBeenCalledWith(
        expect.objectContaining({
          idempotencyKey: 'invoice:conn_1:ol_order_1',
          buyer: expect.objectContaining({ taxId: null }),
        }),
      );
    });

    it('should skip an order that already has an issued invoice (idempotent — no re-issue)', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(makeInvoiceRecord({ id: 'inv_done', status: 'issued' }));

      const res = await controller.bulkIssueInvoices({ connectionId: CONN, orderIds: ['ol_order_1'] });

      expect(res.issued).toBe(0);
      expect(res.skipped).toBe(1);
      expect(res.results[0]).toEqual({
        orderId: 'ol_order_1',
        outcome: 'skipped',
        invoiceId: 'inv_done',
        reason: expect.stringContaining('already issued'),
      });
      expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    });

    it('should skip an order whose invoice is in progress (pending / live issuing lease)', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice
        .mockResolvedValueOnce(makeInvoiceRecord({ status: 'pending' }))
        .mockResolvedValueOnce(
          makeInvoiceRecord({ status: 'issuing', leaseExpiresAt: new Date(Date.now() + 60_000) }),
        );

      const res = await controller.bulkIssueInvoices({
        connectionId: CONN,
        orderIds: ['ol_order_1', 'ol_order_2'],
      });

      expect(res.skipped).toBe(2);
      expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    });

    it('should mark a missing order as failed with a not-found reason', async () => {
      orders.getOrderRecord.mockResolvedValue(null);

      const res = await controller.bulkIssueInvoices({ connectionId: CONN, orderIds: ['ol_missing'] });

      expect(res.failed).toBe(1);
      expect(res.results[0].outcome).toBe('failed');
      expect(res.results[0].reason).toContain('Order not found');
      expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    });

    it('should capture a provider rejection as failed without aborting the rest of the batch', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice
        .mockRejectedValueOnce(new Error('provider blew up'))
        .mockResolvedValueOnce(makeInvoiceRecord({ id: 'inv_ok', status: 'issued' }));

      const res = await controller.bulkIssueInvoices({
        connectionId: CONN,
        orderIds: ['ol_order_bad', 'ol_order_good'],
      });

      expect(res.issued).toBe(1);
      expect(res.failed).toBe(1);
      const failed = res.results.find((r) => r.orderId === 'ol_order_bad');
      expect(failed?.outcome).toBe('failed');
      // The neutral reason never echoes the raw provider message.
      expect(failed?.reason).not.toContain('provider blew up');
      expect(failed?.reason).toContain('correlationId');
    });

    it('should report a concurrent bulk/auto-issue race (DuplicateInvoiceRecordException) as skipped, not failed', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockRejectedValue(
        new DuplicateInvoiceRecordException(CONN, 'ol_order_1'),
      );

      const res = await controller.bulkIssueInvoices({ connectionId: CONN, orderIds: ['ol_order_1'] });

      expect(res.issued).toBe(0);
      expect(res.failed).toBe(0);
      expect(res.skipped).toBe(1);
      expect(res.results[0]).toEqual({
        orderId: 'ol_order_1',
        outcome: 'skipped',
        reason: expect.stringContaining('already in progress'),
      });
    });

    // #2047: a cross-connection block is a skip, and its ids belong to ANOTHER
    // connection — so they go in `reason`, never in `invoiceId`, which the DTO
    // documents as the record THIS batch's connection produced.
    it('should report a cross-connection block as skipped WITHOUT claiming an invoiceId', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockRejectedValue(
        new OrderAlreadyInvoicedException('ol_order_1', 'conn_other', CONN, 'issued', 'rec-block'),
      );

      const res = await controller.bulkIssueInvoices({ connectionId: CONN, orderIds: ['ol_order_1'] });

      expect(res.skipped).toBe(1);
      expect(res.failed).toBe(0);
      expect(res.results[0]).not.toHaveProperty('invoiceId');
      expect(res.results[0].reason).toContain('conn_other');
      expect(res.results[0].reason).toContain('rec-block');
    });

    it('should de-duplicate repeated order ids so an order is issued at most once', async () => {
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord());
      invoiceService.getInvoice.mockResolvedValue(null);
      invoiceService.issueInvoice.mockResolvedValue(makeInvoiceRecord({ status: 'issued' }));

      const res = await controller.bulkIssueInvoices({
        connectionId: CONN,
        orderIds: ['ol_order_1', 'ol_order_1'],
      });

      expect(res.results).toHaveLength(1);
      expect(invoiceService.issueInvoice).toHaveBeenCalledTimes(1);
    });
  });

  // ---- UPO download endpoint tests (#1224) ----------------------------------------

  describe('GET /invoices/:invoiceId/upo', () => {
    it('should stream the UPO bytes for a cleared invoice (200)', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(clearedRecord());
      const document: RegulatoryDocument = {
        content: new Uint8Array([1, 2, 3]),
        contentType: 'application/xml',
      };
      const adapter: InvoicingPort = {
        issueInvoice: jest.fn(),
        getInvoice: jest.fn(),
        upsertCustomer: jest.fn(),
        getSupportedDocumentTypes: jest.fn().mockReturnValue([]),
        getRegulatoryDocument: jest.fn().mockResolvedValue(document),
      } as InvoicingPort;
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      const res = mockResponse();
      await controller.downloadUpo('rec-inv-1', res);

      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith('conn-ksef-1', 'Invoicing');
      expect(res.headers['Content-Type']).toBe('application/xml');
      expect(res.headers['Content-Disposition']).toContain('ol-confirmation-rec-inv-1.xml');
      expect(res.body).toEqual(Buffer.from([1, 2, 3]));
    });

    it('should 404 when the invoice id is unknown', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(null);

      await expect(controller.downloadUpo('nope', mockResponse())).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('should 409 when the invoice is not yet cleared', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(pendingRecord());

      await expect(
        controller.downloadUpo('rec-inv-1', mockResponse()),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
    });

    it('should 409 when the provider exposes no confirmation document', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(clearedRecord());
      const adapter: InvoicingPort = {
        issueInvoice: jest.fn(),
        getInvoice: jest.fn(),
        upsertCustomer: jest.fn(),
        getSupportedDocumentTypes: jest.fn().mockReturnValue([]),
      };
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await expect(
        controller.downloadUpo('rec-inv-1', mockResponse()),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('should 409 when the reader rejects the confirmation kind', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(clearedRecord());
      const adapter: InvoicingPort = {
        issueInvoice: jest.fn(),
        getInvoice: jest.fn(),
        upsertCustomer: jest.fn(),
        getSupportedDocumentTypes: jest.fn().mockReturnValue([]),
        getRegulatoryDocument: jest
          .fn()
          .mockRejectedValue(new UnsupportedRegulatoryDocumentKindError('confirmation')),
      } as InvoicingPort;
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await expect(
        controller.downloadUpo('rec-inv-1', mockResponse()),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('should 409 when a cleared invoice has no confirmation file yet (#4702)', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(clearedRecord());
      const adapter: InvoicingPort = {
        issueInvoice: jest.fn(),
        getInvoice: jest.fn(),
        upsertCustomer: jest.fn(),
        getSupportedDocumentTypes: jest.fn().mockReturnValue([]),
        getRegulatoryDocument: jest
          .fn()
          .mockRejectedValue(new RegulatoryDocumentNotReadyError('confirmation')),
      } as InvoicingPort;
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await expect(
        controller.downloadUpo('rec-inv-1', mockResponse()),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('getInvoice', () => {
    it('should return the record DTO (200)', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(clearedRecord());

      const dto = await controller.getInvoice('rec-inv-1');

      expect(dto.id).toBe('rec-inv-1');
      expect(dto.status).toBe('issued');
      expect(dto.regulatoryStatus).toBe('accepted');
      // Infrastructure-only fields are not surfaced.
      expect(dto).not.toHaveProperty('errorMessage');
      expect(dto).not.toHaveProperty('documentContent');
    });

    it('should 404 when the invoice id is unknown', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(null);

      await expect(controller.getInvoice('nope')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should name the code and the invoice id on a 404 (#3864)', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(null);

      const error = await controller.getInvoice('nope').catch((caught: unknown) => caught);

      expect((error as NotFoundException).getResponse()).toEqual({
        statusCode: 404,
        code: 'INVOICE_NOT_FOUND',
        message: 'Invoice not found: nope',
        params: { invoiceId: 'nope' },
      });
    });
  });

  describe('getContent', () => {
    it('should return the content snapshot DTO (200)', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(recordWithContent(SAMPLE_CONTENT));

      const dto = await controller.getContent('rec-inv-1');

      expect(dto.currency).toBe('PLN');
      expect(dto.seller?.taxId).toEqual({ scheme: 'pl-nip', value: '1234567890' });
      expect(dto.totals).toEqual({ net: 100, tax: 23, gross: 123 });
      expect(dto.lines).toHaveLength(1);
      expect(dto.taxBreakdown).toEqual([{ rate: '23', net: 100, tax: 23, gross: 123 }]);
    });

    it('#2076: reports linesIndexedByCorrection=true when the line snapshot exists', async () => {
      // The modern shape: content and snapshot were written from the same array
      // in the same InvoiceService call, so a correction indexes exactly these
      // lines. This is what authorises the FE to offer a line picker.
      invoiceService.getInvoiceById.mockResolvedValue(
        recordWithContent(SAMPLE_CONTENT, { buyer: {}, currency: 'PLN', lines: SAMPLE_CONTENT.lines }),
      );

      const dto = await controller.getContent('rec-inv-1');

      expect(dto.linesIndexedByCorrection).toBe(true);
    });

    it('#2076: reports linesIndexedByCorrection=false for content with no line snapshot', async () => {
      // An invoice issued between the documentContent and issuedLineSnapshot
      // migrations. `issueCorrection` rebuilds the original document from the
      // ORDER instead, so these lines are NOT the array it indexes — a picker
      // built on them would silently mis-target a legally significant document.
      invoiceService.getInvoiceById.mockResolvedValue(recordWithContent(SAMPLE_CONTENT));

      const dto = await controller.getContent('rec-inv-1');

      expect(dto.linesIndexedByCorrection).toBe(false);
    });

    it('should 404 when the invoice id is unknown', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(null);

      await expect(controller.getContent('nope')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should 409 when the invoice carries no content snapshot', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(recordWithContent(null));

      await expect(controller.getContent('rec-inv-1')).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('getDocument', () => {
    it('should stream the persisted source XML for kind=source (200), no provider call', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(recordWithSource(SAMPLE_SOURCE));

      const res = mockResponse();
      await controller.downloadDocument('rec-inv-1', res, 'source');

      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
      expect(res.headers['Content-Type']).toBe('application/xml');
      expect(res.headers['Content-Disposition']).toContain('ol-source-rec-inv-1.xml');
      expect(res.body).toEqual(Buffer.from('<Document>fake</Document>', 'utf-8'));
    });

    it('should default kind to source when the query param is absent', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(recordWithSource(SAMPLE_SOURCE));

      const res = mockResponse();
      await controller.downloadDocument('rec-inv-1', res, undefined);

      expect(res.body).toEqual(Buffer.from('<Document>fake</Document>', 'utf-8'));
    });

    it('should 404 when the invoice id is unknown', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(null);

      await expect(
        controller.downloadDocument('nope', mockResponse(), 'source'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should 409 for kind=source when no source snapshot exists', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(recordWithSource(null));

      await expect(
        controller.downloadDocument('rec-inv-1', mockResponse(), 'source'),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('should say why the document is unavailable (#3864)', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(recordWithSource(null));

      const error = await controller
        .downloadDocument('rec-inv-1', mockResponse(), 'source')
        .catch((caught: unknown) => caught);

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'INVOICE_DOCUMENT_UNAVAILABLE',
        params: { invoiceId: 'rec-inv-1', reason: 'no-source', kind: 'source' },
      });
    });

    it('should name the unknown kind and the supported ones (#3864)', async () => {
      const error = await controller
        .downloadDocument('rec-inv-1', mockResponse(), 'bogus')
        .catch((caught: unknown) => caught);

      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'DOCUMENT_KIND_UNKNOWN',
        params: { kind: 'bogus', supported: 'confirmation, source, rendered' },
      });
    });

    it('should 400 on an unknown kind', async () => {
      await expect(
        controller.downloadDocument('rec-inv-1', mockResponse(), 'bogus'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(invoiceService.getInvoiceById).not.toHaveBeenCalled();
    });

    it('should 400 when kind=upo is passed (upo has its own dedicated route)', async () => {
      await expect(
        controller.downloadDocument('rec-inv-1', mockResponse(), 'upo'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(invoiceService.getInvoiceById).not.toHaveBeenCalled();
    });

    it('should 409 for kind=rendered when the provider cannot produce it', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(clearedRecord());
      const adapter: InvoicingPort = {
        issueInvoice: jest.fn(),
        getInvoice: jest.fn(),
        upsertCustomer: jest.fn(),
        getSupportedDocumentTypes: jest.fn().mockReturnValue([]),
        getRegulatoryDocument: jest
          .fn()
          .mockRejectedValue(new UnsupportedRegulatoryDocumentKindError('rendered')),
      } as InvoicingPort;
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await expect(
        controller.downloadDocument('rec-inv-1', mockResponse(), 'rendered'),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('should 409 for kind=rendered when the adapter reports the document is not ready (#3620)', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(clearedRecord());
      const adapter: InvoicingPort = {
        issueInvoice: jest.fn(),
        getInvoice: jest.fn(),
        upsertCustomer: jest.fn(),
        getSupportedDocumentTypes: jest.fn().mockReturnValue([]),
        getRegulatoryDocument: jest
          .fn()
          .mockRejectedValue(new RegulatoryDocumentNotReadyError('rendered')),
      } as InvoicingPort;
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await expect(
        controller.downloadDocument('rec-inv-1', mockResponse(), 'rendered'),
      ).rejects.toThrow('not available until the invoice is cleared');
    });

    it('should 409 for kind=rendered when the invoice is not yet cleared', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(pendingRecord());

      await expect(
        controller.downloadDocument('rec-inv-1', mockResponse(), 'rendered'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
    });
  });

  describe('GET /connections/:connectionId/bank-accounts (#1303 follow-up)', () => {
    it('should return the mapped bank-account list when the adapter implements BankAccountsReader', async () => {
      const adapter = {
        listBankAccounts: jest.fn().mockResolvedValue([
          {
            id: '1',
            accountNumber: '61 1140 2004 0000 3002 0135 5387',
            bankName: 'mBank',
            isDefault: true,
          },
        ]),
      } as unknown as InvoicingPort;
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      const result = await controller.getBankAccounts('conn-infakt-1');

      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith('conn-infakt-1', 'Invoicing');
      expect(result).toEqual([
        {
          id: '1',
          accountNumber: '61 1140 2004 0000 3002 0135 5387',
          bankName: 'mBank',
          isDefault: true,
        },
      ]);
    });

    it('should 501 when the adapter does not implement BankAccountsReader', async () => {
      const adapter = {} as InvoicingPort;
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await expect(controller.getBankAccounts('conn-ksef-1')).rejects.toBeInstanceOf(
        NotImplementedException,
      );
    });

    it('should 502 when the adapter cannot be constructed (AdapterNotFoundException)', async () => {
      integrations.getCapabilityAdapter.mockRejectedValue(new AdapterNotFoundException('infakt'));

      await expect(controller.getBankAccounts('conn-infakt-1')).rejects.toBeInstanceOf(
        BadGatewayException,
      );
    });

    it('should 502 with a generic message when the live provider call fails', async () => {
      const adapter = {
        listBankAccounts: jest.fn().mockRejectedValue(new Error('inFakt 500: seller NIP 123')),
      } as unknown as InvoicingPort;
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      const rejection = controller.getBankAccounts('conn-infakt-1');
      await expect(rejection).rejects.toBeInstanceOf(BadGatewayException);
      // Provider error text must never be echoed back (PII posture).
      await expect(rejection).rejects.not.toThrow(/NIP 123/);
    });
  });

  describe('POST /connections/:connectionId/bank-accounts/:accountId/default (#1303 follow-up)', () => {
    it('should call setDefaultBankAccount when the adapter implements BankAccountDefaultSetter', async () => {
      const setDefaultBankAccount = jest.fn().mockResolvedValue(undefined);
      const adapter = {
        listBankAccounts: jest.fn(),
        setDefaultBankAccount,
      } as unknown as InvoicingPort;
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await controller.setDefaultBankAccount('conn-infakt-1', '1');

      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith('conn-infakt-1', 'Invoicing');
      expect(setDefaultBankAccount).toHaveBeenCalledWith('1');
    });

    it('should 501 when the adapter does not implement BankAccountDefaultSetter', async () => {
      const adapter = {} as InvoicingPort;
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await expect(controller.setDefaultBankAccount('conn-ksef-1', '1')).rejects.toBeInstanceOf(
        NotImplementedException,
      );
    });

    it('should 501 when the adapter exposes the setter without the inherited lister (guard requires both)', async () => {
      const adapter = { setDefaultBankAccount: jest.fn() } as unknown as InvoicingPort;
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await expect(controller.setDefaultBankAccount('conn-partial-1', '1')).rejects.toBeInstanceOf(
        NotImplementedException,
      );
    });

    it('should 502 when the live provider call fails', async () => {
      const adapter = {
        listBankAccounts: jest.fn(),
        setDefaultBankAccount: jest.fn().mockRejectedValue(new Error('inFakt 503')),
      } as unknown as InvoicingPort;
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await expect(controller.setDefaultBankAccount('conn-infakt-1', '1')).rejects.toBeInstanceOf(
        BadGatewayException,
      );
    });
  });

  describe('POST /invoices/:invoiceId/resend-to-ksef (#1356)', () => {
    it('404 NotFound when the invoice does not exist', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(null);
      await expect(controller.resendToKsef('inv_missing')).rejects.toBeInstanceOf(NotFoundException);
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
    });

    it('409 Conflict when the invoice is not in a rejected state', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({ regulatoryStatus: 'accepted' }),
      );
      await expect(controller.resendToKsef('inv_1')).rejects.toBeInstanceOf(ConflictException);
      // Gate short-circuits before any adapter resolution.
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
    });

    it('501 NotImplemented when the adapter does not implement RegulatoryResubmitter', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({ regulatoryStatus: 'rejected' }),
      );
      integrations.getCapabilityAdapter.mockResolvedValue({} as InvoicingPort);
      await expect(controller.resendToKsef('inv_1')).rejects.toBeInstanceOf(NotImplementedException);
      expect(invoiceService.applyRegulatoryClearance).not.toHaveBeenCalled();
    });

    it('resubmits and returns the refreshed record when rejected + capability present', async () => {
      const rejected = makeInvoiceRecord({ regulatoryStatus: 'rejected' });
      invoiceService.getInvoiceById.mockResolvedValue(rejected);
      const resubmitForClearance = jest
        .fn()
        .mockResolvedValue({ regulatoryStatus: 'submitted', clearanceReference: null });
      integrations.getCapabilityAdapter.mockResolvedValue({
        resubmitForClearance,
      } as unknown as InvoicingPort);
      const refreshed = makeInvoiceRecord({ regulatoryStatus: 'submitted' });
      invoiceService.applyRegulatoryClearance.mockResolvedValue(refreshed);

      const result = await controller.resendToKsef('inv_1');

      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith('conn_1', 'Invoicing');
      expect(resubmitForClearance).toHaveBeenCalledWith(rejected);
      expect(invoiceService.applyRegulatoryClearance).toHaveBeenCalledWith('inv_1', {
        regulatoryStatus: 'submitted',
        clearanceReference: null,
      });
      expect(result.regulatoryStatus).toBe('submitted');
    });

    it('502 BadGateway with a generic message when the live resend fails', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({ regulatoryStatus: 'rejected' }),
      );
      integrations.getCapabilityAdapter.mockResolvedValue({
        resubmitForClearance: jest.fn().mockRejectedValue(new Error('inFakt 500: seller NIP 123')),
      } as unknown as InvoicingPort);

      const rejection = controller.resendToKsef('inv_1');
      await expect(rejection).rejects.toBeInstanceOf(BadGatewayException);
      // Provider error text (incl. any PII) must never be echoed back.
      await expect(rejection).rejects.not.toThrow(/NIP 123/);
      expect(invoiceService.applyRegulatoryClearance).not.toHaveBeenCalled();
    });

    it('404 NotFound (not 502) when the record is deleted after resend succeeds (TOCTOU)', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({ regulatoryStatus: 'rejected' }),
      );
      integrations.getCapabilityAdapter.mockResolvedValue({
        resubmitForClearance: jest
          .fn()
          .mockResolvedValue({ regulatoryStatus: 'submitted', clearanceReference: null }),
      } as unknown as InvoicingPort);
      // Provider succeeded; the local write-back fails because the row vanished.
      invoiceService.applyRegulatoryClearance.mockRejectedValue(
        new InvoiceRecordNotFoundException('inv_1'),
      );

      const rejection = controller.resendToKsef('inv_1');
      await expect(rejection).rejects.toBeInstanceOf(NotFoundException);
      // Must NOT be mislabelled as a provider fault.
      await expect(rejection).rejects.not.toBeInstanceOf(BadGatewayException);
    });
  });

  describe('POST /invoices/:invoiceId/send-email (#1353, #3550)', () => {
    const admin: AuthenticatedUser = { id: 'user_1', username: 'admin', role: 'admin' };

    it('should delegate to the document email service with the operator and report who sent it', async () => {
      documentEmails.sendInvoiceEmail.mockResolvedValue({
        status: 'sent',
        sentVia: 'openlinker',
        recipient: 'buyer@example.com',
      });

      const result = await controller.sendInvoiceEmail(
        'inv_1',
        { locale: 'en', sendCopy: true, recipient: 'buyer@example.com' },
        admin,
      );

      expect(documentEmails.sendInvoiceEmail).toHaveBeenCalledWith({
        invoiceId: 'inv_1',
        recipient: 'buyer@example.com',
        locale: 'en',
        sendCopy: true,
        actorUserId: 'user_1',
      });
      expect(result).toEqual({
        delivered: true,
        recipient: 'buyer@example.com',
        sentVia: 'openlinker',
      });
    });

    it('should report a provider send as such', async () => {
      documentEmails.sendInvoiceEmail.mockResolvedValue({
        status: 'sent',
        sentVia: 'provider',
        recipient: null,
      });

      expect(await controller.sendInvoiceEmail('inv_1', {}, admin)).toEqual({
        delivered: true,
        recipient: null,
        sentVia: 'provider',
      });
    });

    it.each([
      ['document-not-found', NotFoundException],
      ['not-issued', UnprocessableEntityException],
      ['no-document', UnprocessableEntityException],
      ['document-not-ready', ConflictException],
      ['no-recipient', BadRequestException],
      ['invalid-recipient', BadRequestException],
      ['send-failed', BadGatewayException],
      ['mailer-unavailable', ServiceUnavailableException],
    ])('should answer a %s refusal with the mapped status, a message and the code', async (reason, type) => {
      documentEmails.sendInvoiceEmail.mockResolvedValue({
        status: 'refused',
        reason,
        message: 'Readable sentence.',
      });

      const rejection = controller.sendInvoiceEmail('inv_1', {}, admin);

      await expect(rejection).rejects.toBeInstanceOf(type);
      await expect(rejection).rejects.toMatchObject({
        response: { message: 'Readable sentence.', code: reason },
      });
    });

    it('should no longer answer 501 for a provider without its own email capability', async () => {
      documentEmails.sendInvoiceEmail.mockResolvedValue({
        status: 'sent',
        sentVia: 'openlinker',
        recipient: 'buyer@example.com',
      });

      await expect(controller.sendInvoiceEmail('inv_1', {}, admin)).resolves.toBeDefined();
    });
  });

  describe('GET /orders/:orderId/document-emails (#3550)', () => {
    it('should list the attempts without a recipient and with a readable reason', async () => {
      documentEmailDeliveries.listForOrder.mockResolvedValue([
        {
          id: 'd1',
          internalOrderId: 'ol_order_1',
          documentKind: 'invoice',
          documentId: 'inv_1',
          sentVia: 'openlinker',
          outcome: 'failed',
          failureReason: 'no-document',
          recipient: 'buyer@example.com',
          actorUserId: 'user_1',
          createdAt: new Date('2026-10-28T10:00:00Z'),
        },
      ]);

      const rows = await controller.listDocumentEmails('ol_order_1');

      expect(documentEmailDeliveries.listForOrder).toHaveBeenCalledWith('ol_order_1');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ outcome: 'failed', failureReason: 'no-document' });
      expect(rows[0].failureMessage).toMatch(/no document to attach/i);
      expect(JSON.stringify(rows)).not.toContain('buyer@example.com');
    });
  });

  describe('POST /invoices/:invoiceId/mark-paid (#1362)', () => {
    const actor: AuthenticatedUser = { id: 'user_1', username: 'admin', role: 'admin' };

    it('should mark paid with the record providerInvoiceId and return the refreshed record', async () => {
      invoiceService.getInvoiceById
        .mockResolvedValueOnce(makeInvoiceRecord({ providerInvoiceId: 'inv-uuid-9' }))
        .mockResolvedValueOnce(makeInvoiceRecord({ providerInvoiceId: 'inv-uuid-9' }));
      const markPaid = jest.fn().mockResolvedValue(undefined);
      integrations.getCapabilityAdapter.mockResolvedValue({ markPaid } as unknown as InvoicingPort);

      const result = await controller.markInvoicePaid(
        'inv_1',
        { paidDate: '2026-07-08' },
        actor,
      );

      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith('conn_1', 'Invoicing');
      expect(markPaid).toHaveBeenCalledWith({
        externalInvoiceId: 'inv-uuid-9',
        paidDate: new Date('2026-07-08'),
      });
      expect(paymentStatusRefreshService.refreshByExternalId).toHaveBeenCalledWith(
        'conn_1',
        'inv-uuid-9',
      );
      // 'updated' outcome (beforeEach default) re-reads the projection: once for
      // validation, once for the fresh DTO.
      expect(invoiceService.getInvoiceById).toHaveBeenCalledTimes(2);
      expect(result.id).toBe('inv_1');
    });

    it('should default paidDate to today when omitted', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({ providerInvoiceId: 'inv-uuid-9' }),
      );
      const markPaid = jest.fn().mockResolvedValue(undefined);
      integrations.getCapabilityAdapter.mockResolvedValue({ markPaid } as unknown as InvoicingPort);
      jest.useFakeTimers().setSystemTime(new Date('2026-07-08T12:00:00Z'));

      await controller.markInvoicePaid('inv_1', {}, actor);

      expect(markPaid).toHaveBeenCalledWith({
        externalInvoiceId: 'inv-uuid-9',
        paidDate: new Date('2026-07-08T12:00:00Z'),
      });
      jest.useRealTimers();
    });

    it('should 404 when the invoice id is unknown', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(null);

      await expect(controller.markInvoicePaid('missing', {}, actor)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('should 422 when the invoice has no provider invoice id', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord({ providerInvoiceId: null }));

      await expect(controller.markInvoicePaid('inv_1', {}, actor)).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
    });

    it('should 501 when the adapter does not implement PaymentMarker', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord());
      integrations.getCapabilityAdapter.mockResolvedValue({} as InvoicingPort);

      await expect(controller.markInvoicePaid('inv_1', {}, actor)).rejects.toBeInstanceOf(
        NotImplementedException,
      );
      expect(paymentStatusRefreshService.refreshByExternalId).not.toHaveBeenCalled();
    });

    it('should 502 when the live markPaid call fails', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord());
      const markPaid = jest.fn().mockRejectedValue(new Error('inFakt 404'));
      integrations.getCapabilityAdapter.mockResolvedValue({ markPaid } as unknown as InvoicingPort);

      await expect(controller.markInvoicePaid('inv_1', {}, actor)).rejects.toBeInstanceOf(
        BadGatewayException,
      );
      expect(paymentStatusRefreshService.refreshByExternalId).not.toHaveBeenCalled();
    });

    it('should still return 200 when the post-mark refresh outcome is "unchanged" (not an error)', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord());
      const markPaid = jest.fn().mockResolvedValue(undefined);
      integrations.getCapabilityAdapter.mockResolvedValue({ markPaid } as unknown as InvoicingPort);
      paymentStatusRefreshService.refreshByExternalId.mockResolvedValue({
        outcome: 'unchanged',
        paymentStatus: 'unpaid',
      });

      const result = await controller.markInvoicePaid('inv_1', {}, actor);

      expect(result).toBeDefined();
      expect(markPaid).toHaveBeenCalled();
      // No redundant re-read: 'unchanged' means the projection is already current.
      expect(invoiceService.getInvoiceById).toHaveBeenCalledTimes(1);
    });

    it('should still return 200 when the post-mark refresh throws (best-effort, swallowed)', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord());
      const markPaid = jest.fn().mockResolvedValue(undefined);
      integrations.getCapabilityAdapter.mockResolvedValue({ markPaid } as unknown as InvoicingPort);
      paymentStatusRefreshService.refreshByExternalId.mockRejectedValue(new Error('transport error'));
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      const result = await controller.markInvoicePaid('inv_1', {}, actor);

      expect(result).toBeDefined();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('inv_1'));
      // A swallowed refresh failure leaves the projection untouched - no re-read.
      expect(invoiceService.getInvoiceById).toHaveBeenCalledTimes(1);
      warnSpy.mockRestore();
    });

    it('should warn (not block) when the local payment status is already paid', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(makeInvoiceRecord({ paymentStatus: 'paid' }));
      const markPaid = jest.fn().mockResolvedValue(undefined);
      integrations.getCapabilityAdapter.mockResolvedValue({ markPaid } as unknown as InvoicingPort);
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      const result = await controller.markInvoicePaid('inv_1', {}, actor);

      expect(result).toBeDefined();
      expect(markPaid).toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("already 'paid'"));
      warnSpy.mockRestore();
    });

    it('should warn (not block) when marking a correction document as paid', async () => {
      invoiceService.getInvoiceById.mockResolvedValue(
        makeInvoiceRecord({ documentType: 'corrected' }),
      );
      const markPaid = jest.fn().mockResolvedValue(undefined);
      integrations.getCapabilityAdapter.mockResolvedValue({ markPaid } as unknown as InvoicingPort);
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      const result = await controller.markInvoicePaid('inv_1', {}, actor);

      expect(result).toBeDefined();
      expect(markPaid).toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('correction document'));
      warnSpy.mockRestore();
    });
  });

  describe('issueInvoice permission gate (#1613)', () => {
    it('carries @Roles(admin) so RolesGuard returns 403 for a non-admin caller', () => {
      const roles = Reflect.getMetadata(
        ROLES_KEY,
        InvoicingController.prototype.issueInvoice,
      ) as string[] | undefined;
      expect(roles).toEqual(['admin']);
    });
  });
  describe('getAttachment (#3548)', () => {
    it('should 404 for an unknown invoice', async () => {
      attachments.describeAttachment.mockResolvedValue(null);

      await expect(controller.getAttachment('rec-missing')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should name the download route for a pdf and never download the document', async () => {
      attachments.describeAttachment.mockResolvedValue({ state: 'pdf' });

      const dto = await controller.getAttachment('rec-inv-1');

      expect(dto).toEqual({
        state: 'pdf',
        url: null,
        downloadPath: '/invoices/rec-inv-1/document?kind=rendered',
      });
      // The status read must not fetch bytes it would then throw away.
      expect(attachments.resolveAttachment).not.toHaveBeenCalled();
    });

    it('should return the url for a link', async () => {
      attachments.describeAttachment.mockResolvedValue({ state: 'link', url: 'https://example.test/d' });

      expect(await controller.getAttachment('rec-inv-1')).toEqual({
        state: 'link',
        url: 'https://example.test/d',
        downloadPath: null,
      });
    });

    it.each(['waiting', 'none'] as const)('should answer %s with no url and no download path', async (state) => {
      attachments.describeAttachment.mockResolvedValue({ state });

      expect(await controller.getAttachment('rec-inv-1')).toEqual({
        state,
        url: null,
        downloadPath: null,
      });
    });
  });
});
