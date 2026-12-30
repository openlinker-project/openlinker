/**
 * SalesDocumentViewService - unit spec (#2516, ADR-065)
 *
 * @module libs/core/src/orders/application/services
 */
import { SALES_SPACE_SCOPE_SERVICE_TOKEN } from '@openlinker/core/sales-spaces';
import { singleSalesSpaceScopeService } from '@openlinker/core/sales-spaces/testing';
import { Test } from '@nestjs/testing';
import { CONNECTION_PORT_TOKEN } from '@openlinker/core/identifier-mapping';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { INVOICE_SERVICE_TOKEN } from '@openlinker/core/invoicing';
import { InvoiceRecord } from '@openlinker/core/invoicing';
import {
  FISCAL_REGISTRATION_SERVICE_TOKEN,
  FiscalRegistrationRecordNotFoundException,
} from '@openlinker/core/fiscalization';
import { FiscalRegistrationRecord } from '@openlinker/core/fiscalization';
import { SALES_DOCUMENT_RULES_SERVICE_TOKEN } from '@openlinker/core/sales-documents';
import type { SalesDocumentView } from '@openlinker/core/sales-documents';
import { SalesDocumentRule } from '@openlinker/core/sales-documents';

import { FiscalizationModule } from '@openlinker/core/fiscalization';
import { InvoicingModule } from '@openlinker/core/invoicing';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { SalesDocumentsModule } from '@openlinker/core/sales-documents';

import { OrderRecord } from '../../domain/entities/order-record.entity';
import { OrdersModule } from '../../orders.module';
import {
  ORDER_RECORD_REPOSITORY_TOKEN,
  ORDER_REFUND_SERVICE_TOKEN,
  SALES_DOCUMENT_VIEW_SERVICE_TOKEN,
} from '../../orders.tokens';
import { SalesDocumentViewService } from './sales-document-view.service';

const NOW = new Date('2026-08-01T10:00:00.000Z');

function orderRecord(overrides: Partial<OrderRecord> = {}): OrderRecord {
  const base = new OrderRecord(
    'ol_order_1',
    null,
    'conn-source',
    null,
    { shippingAddress: { country: 'PL' } },
    [],
    'ready',
    NOW,
    NOW,
    [],
  );
  return Object.assign(Object.create(OrderRecord.prototype) as OrderRecord, base, {
    totalAmount: 123,
    currency: 'PLN',
    taxTreatment: 'inclusive',
    ...overrides,
  });
}

function invoiceRecord(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  const base = new InvoiceRecord(
    'inv-1',
    'conn-invoicing',
    'ol_order_1',
    'ksef',
    'VAT',
    'issued',
    'prov-1',
    'FA/2026/08/0144',
    'submitted',
    'ref-1',
    null,
    null,
    new Date('2026-08-01T09:00:00.000Z'),
    null,
    new Date('2026-08-01T08:00:00.000Z'),
    new Date('2026-08-01T09:00:00.000Z'),
  );
  return Object.assign(Object.create(InvoiceRecord.prototype) as InvoiceRecord, base, overrides);
}

function fiscalRecord(overrides: Partial<FiscalRegistrationRecord> = {}): FiscalRegistrationRecord {
  const base = new FiscalRegistrationRecord(
    'fis-1',
    'conn-fiscal',
    'ol_order_1',
    'eparagony',
    'fiscal:conn-fiscal:ol_order_1',
    'registered',
    'prov-ref',
    'DOC/1',
    'signer',
    new Date('2026-08-01T09:30:00.000Z'),
    null,
    [],
    null,
    null,
    null,
    null,
    new Date('2026-08-01T08:30:00.000Z'),
    new Date('2026-08-01T09:30:00.000Z'),
  );
  return Object.assign(
    Object.create(FiscalRegistrationRecord.prototype) as FiscalRegistrationRecord,
    base,
    overrides,
  );
}

function connection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: 'conn-invoicing',
    platformType: 'ksef',
    name: 'KSeF',
    status: 'active',
    config: { salesDocument: { documentKind: 'invoice' } },
    credentialsRef: null,
    enabledCapabilities: ['Invoicing'],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  } as Connection;
}

/**
 * Drops `matchedRule` without binding it, so the parity assertion below compares
 * every other field. A rest-destructure would name a binding the linter then
 * reports as unused.
 */
const withoutMatchedRule = (view: SalesDocumentView): Record<string, unknown> => {
  const rest: Record<string, unknown> = { ...view };
  delete rest.matchedRule;
  delete rest.trace;
  delete rest.traceFacts;
  return rest;
};

describe('SalesDocumentViewService', () => {
  let service: SalesDocumentViewService;
  let orderRecords: {
    findByIds: jest.Mock;
    findSalesDocumentOrderCheckPage: jest.Mock;
    countSalesDocumentOrderCheck: jest.Mock;
  };
  let invoices: { listInvoicesForOrders: jest.Mock; listInvoicesKeyset: jest.Mock };
  let fiscalRegistrations: {
    getByOrderIds: jest.Mock;
    listRegistrationsKeyset: jest.Mock;
    getById: jest.Mock;
  };
  let connections: { list: jest.Mock };
  let rules: { resolveRoutingBatch: jest.Mock; traceRoutingBatch: jest.Mock; getRulesByIds: jest.Mock };
  let refunds: { getRefundSummariesForOrders: jest.Mock };

  beforeEach(async () => {
    orderRecords = {
      findByIds: jest.fn().mockResolvedValue([]),
      findSalesDocumentOrderCheckPage: jest.fn().mockResolvedValue([]),
      countSalesDocumentOrderCheck: jest.fn().mockResolvedValue({ waiting: 0, issued: 0 }),
    };
    invoices = {
      listInvoicesForOrders: jest.fn().mockResolvedValue([]),
      listInvoicesKeyset: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
    };
    fiscalRegistrations = {
      getByOrderIds: jest.fn().mockResolvedValue([]),
      listRegistrationsKeyset: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
      getById: jest.fn(),
    };
    connections = { list: jest.fn().mockResolvedValue([]) };
    rules = {
      resolveRoutingBatch: jest.fn().mockResolvedValue([]),
      traceRoutingBatch: jest.fn().mockResolvedValue([]),
      getRulesByIds: jest.fn().mockResolvedValue([]),
    };
    refunds = { getRefundSummariesForOrders: jest.fn().mockResolvedValue(new Map()) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        SalesDocumentViewService,
        { provide: ORDER_RECORD_REPOSITORY_TOKEN, useValue: orderRecords },
        { provide: INVOICE_SERVICE_TOKEN, useValue: invoices },
        { provide: FISCAL_REGISTRATION_SERVICE_TOKEN, useValue: fiscalRegistrations },
        { provide: CONNECTION_PORT_TOKEN, useValue: connections },
        { provide: SALES_DOCUMENT_RULES_SERVICE_TOKEN, useValue: rules },
        { provide: ORDER_REFUND_SERVICE_TOKEN, useValue: refunds },
        { provide: SALES_SPACE_SCOPE_SERVICE_TOKEN, useValue: singleSalesSpaceScopeService() },
      ],
    }).compile();

    service = moduleRef.get(SalesDocumentViewService);
  });

  it('should return an empty map without reading anything when given no ids', async () => {
    await expect(service.getForOrders([])).resolves.toEqual(new Map());
    expect(orderRecords.findByIds).not.toHaveBeenCalled();
    expect(invoices.listInvoicesForOrders).not.toHaveBeenCalled();
    expect(fiscalRegistrations.getByOrderIds).not.toHaveBeenCalled();
  });

  it('should not read the routing candidates when every order already has a document', async () => {
    orderRecords.findByIds.mockResolvedValue([orderRecord()]);
    invoices.listInvoicesForOrders.mockResolvedValue([invoiceRecord()]);

    await service.getForOrders(['ol_order_1']);

    expect(connections.list).not.toHaveBeenCalled();
    expect(rules.resolveRoutingBatch).not.toHaveBeenCalled();
  });

  it('should project an invoice on both of its axes', async () => {
    orderRecords.findByIds.mockResolvedValue([orderRecord()]);
    invoices.listInvoicesForOrders.mockResolvedValue([invoiceRecord()]);

    const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

    expect(view?.documentKind).toBe('invoice');
    expect(view?.document).toEqual({
      kind: 'invoice',
      documentType: 'VAT',
      status: 'issued',
      failureMode: null,
      failureCode: null,
      failureReason: null,
      regulatoryStatus: 'submitted',
      clearanceReference: 'ref-1',
      identity: {
        recordId: 'inv-1',
        connectionId: 'conn-invoicing',
        providerType: 'ksef',
        documentNumber: 'FA/2026/08/0144',
        createdAt: '2026-08-01T08:00:00.000Z',
        completedAt: '2026-08-01T09:00:00.000Z',
        inFlightUntil: null,
      },
    });
    // The rule engine is never consulted for an order that already has a
    // document: the record's own kind IS the answer.
    expect(rules.resolveRoutingBatch).not.toHaveBeenCalled();
  });

  it('should project a fiscal receipt with no authority axis at all', async () => {
    orderRecords.findByIds.mockResolvedValue([orderRecord()]);
    fiscalRegistrations.getByOrderIds.mockResolvedValue([fiscalRecord()]);

    const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

    expect(view?.documentKind).toBe('fiscal-receipt');
    expect(view?.document).toEqual({
      kind: 'fiscal-receipt',
      status: 'registered',
      failureMode: null,
      failureReason: null,
      artefactCount: 0,
      artefacts: [],
      identity: {
        recordId: 'fis-1',
        connectionId: 'conn-fiscal',
        providerType: 'eparagony',
        documentNumber: 'DOC/1',
        createdAt: '2026-08-01T08:30:00.000Z',
        completedAt: '2026-08-01T09:30:00.000Z',
        inFlightUntil: null,
      },
    });
    expect(view?.document && 'regulatoryStatus' in view.document).toBe(false);
  });

  it('should summarise a receipt link artefact without its payload', async () => {
    orderRecords.findByIds.mockResolvedValue([orderRecord()]);
    fiscalRegistrations.getByOrderIds.mockResolvedValue([
      fiscalRecord({
        artefacts: [
          {
            medium: 'link',
            disposition: 'send',
            content: 'https://receipts.example.test/r/16240',
            contentType: null,
            label: 'Receipt',
          },
        ],
      }),
    ]);

    const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

    expect(view?.document?.kind === 'fiscal-receipt' && view.document.artefacts).toEqual([
      { medium: 'link', disposition: 'send', label: 'Receipt', contentType: null },
    ]);
    expect(JSON.stringify(view)).not.toContain('receipts.example.test');
  });

  it('should keep an unfinished registration as `artefacts: null`, not an empty list', async () => {
    orderRecords.findByIds.mockResolvedValue([orderRecord()]);
    fiscalRegistrations.getByOrderIds.mockResolvedValue([
      fiscalRecord({ status: 'registering', artefacts: null, registeredAt: null }),
    ]);

    const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

    expect(view?.document?.kind === 'fiscal-receipt' && view.document.artefacts).toBeNull();
  });

  describe('getReceiptHandoverArtefact (#3646)', () => {
    const link = {
      medium: 'link' as const,
      disposition: 'send' as const,
      content: 'https://receipts.example.test/r/16240',
      contentType: null,
      label: 'Receipt',
    };

    it('should serve the winning registered receipt artefact, re-read by its record id', async () => {
      const record = fiscalRecord({ artefacts: [link] });
      orderRecords.findByIds.mockResolvedValue([orderRecord()]);
      fiscalRegistrations.getByOrderIds.mockResolvedValue([record]);
      fiscalRegistrations.getById.mockResolvedValue(record);

      await expect(service.getReceiptHandoverArtefact('ol_order_1')).resolves.toEqual(link);
      expect(fiscalRegistrations.getById).toHaveBeenCalledWith('fis-1');
    });

    it('should serve nothing while the receipt is still being registered', async () => {
      orderRecords.findByIds.mockResolvedValue([orderRecord()]);
      fiscalRegistrations.getByOrderIds.mockResolvedValue([
        fiscalRecord({ status: 'registering', artefacts: null }),
      ]);

      await expect(service.getReceiptHandoverArtefact('ol_order_1')).resolves.toBeNull();
      expect(fiscalRegistrations.getById).not.toHaveBeenCalled();
    });

    it('should serve nothing when the order has no document at all', async () => {
      orderRecords.findByIds.mockResolvedValue([orderRecord()]);

      await expect(service.getReceiptHandoverArtefact('ol_order_1')).resolves.toBeNull();
      expect(fiscalRegistrations.getById).not.toHaveBeenCalled();
    });

    it('should serve nothing for an order OpenLinker has never seen', async () => {
      await expect(service.getReceiptHandoverArtefact('ol_order_missing')).resolves.toBeNull();
    });

    it('should serve nothing when the record disappears between the projection read and the re-read', async () => {
      orderRecords.findByIds.mockResolvedValue([orderRecord()]);
      fiscalRegistrations.getByOrderIds.mockResolvedValue([fiscalRecord({ artefacts: [link] })]);
      fiscalRegistrations.getById.mockRejectedValue(
        new FiscalRegistrationRecordNotFoundException('fis-1'),
      );

      await expect(service.getReceiptHandoverArtefact('ol_order_1')).resolves.toBeNull();
    });

    it('should propagate any other failure of the re-read when it is not a not-found', async () => {
      orderRecords.findByIds.mockResolvedValue([orderRecord()]);
      fiscalRegistrations.getByOrderIds.mockResolvedValue([fiscalRecord({ artefacts: [link] })]);
      fiscalRegistrations.getById.mockRejectedValue(new Error('connection reset'));

      await expect(service.getReceiptHandoverArtefact('ol_order_1')).rejects.toThrow(
        'connection reset',
      );
    });
  });

  it('should return the persisted block reasons verbatim', async () => {
    orderRecords.findByIds.mockResolvedValue([
      orderRecord({
        salesDocumentBlockReason: 'unresolved-routing',
        salesDocumentUnresolvedReason: 'ambiguous-connection-no-primary',
        salesDocumentBlockDetail: '2 invoicing connections, none marked primary',
      }),
    ]);

    const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

    expect(view?.blockReason).toBe('unresolved-routing');
    expect(view?.unresolvedReason).toBe('ambiguous-connection-no-primary');
    expect(view?.blockDetail).toBe('2 invoicing connections, none marked primary');
  });

  it.each([
    ['not asserted by the source', null, undefined],
    ['asserted to have none', '', false],
    ['asserted verbatim', '1234567890', true],
  ])(
    'should carry the buyer tax id state %s into the routing facts (#2599)',
    async (_label, column, expected) => {
      orderRecords.findByIds.mockResolvedValue([orderRecord({ buyerTaxId: column })]);
      rules.resolveRoutingBatch.mockResolvedValue([
        { kind: 'unresolved', reason: 'no-configuration-for-country' },
      ]);

      await service.getForOrders(['ol_order_1']);

      // Must match `toSalesDocumentOrderFacts` exactly: a rule keying on
      // `buyerHasTaxId` that the gate matches and the projection does not
      // would make the row promise a document the gate never issues.
      expect(rules.resolveRoutingBatch).toHaveBeenCalledWith([
        expect.objectContaining({ buyerHasTaxId: expected }),
      ]);
    },
  );

  it('should carry the #4437 facts into the routing facts, matching the gate mapper', async () => {
    const placedAt = new Date('2026-07-31T08:00:00.000Z');
    orderRecords.findByIds.mockResolvedValue([
      orderRecord({
        paymentMethod: 'bank_transfer',
        buyerWantsInvoice: true,
        placedAt,
        orderSnapshot: { shippingAddress: { country: 'PL' }, placedAt: placedAt.toISOString() },
      }),
    ]);
    rules.resolveRoutingBatch.mockResolvedValue([
      { kind: 'unresolved', reason: 'no-configuration-for-country' },
    ]);

    await service.getForOrders(['ol_order_1']);

    expect(rules.resolveRoutingBatch).toHaveBeenCalledWith([
      expect.objectContaining({
        sourceConnectionId: 'conn-source',
        paymentMethod: 'bank_transfer',
        buyerWantsInvoice: true,
        placedAt,
      }),
    ]);
  });

  it("should fall back to the SOURCE's createdAt like the gate, not when OpenLinker stored the row", async () => {
    // A late-arriving order with no placedAt: the snapshot carries the source
    // time, the record's own createdAt is the (later) ingestion time.
    const sourceCreatedAt = new Date('2026-07-01T08:00:00.000Z');
    orderRecords.findByIds.mockResolvedValue([
      orderRecord({
        placedAt: null,
        orderSnapshot: { shippingAddress: { country: 'PL' }, createdAt: sourceCreatedAt.toISOString() },
      }),
    ]);
    rules.resolveRoutingBatch.mockResolvedValue([
      { kind: 'unresolved', reason: 'no-configuration-for-country' },
    ]);

    await service.getForOrders(['ol_order_1']);

    expect(rules.resolveRoutingBatch).toHaveBeenCalledWith([
      expect.objectContaining({ placedAt: sourceCreatedAt }),
    ]);
  });

  it('should leave unknown #4437 facts absent and a system source as null', async () => {
    orderRecords.findByIds.mockResolvedValue([
      orderRecord({
        sourceConnectionId: '00000000-0000-0000-0000-000000000000',
        paymentMethod: 'unknown',
        buyerWantsInvoice: null,
      }),
    ]);
    rules.resolveRoutingBatch.mockResolvedValue([
      { kind: 'unresolved', reason: 'no-configuration-for-country' },
    ]);

    await service.getForOrders(['ol_order_1']);

    const [[[facts]]] = rules.resolveRoutingBatch.mock.calls as [[[Record<string, unknown>]]];
    expect(facts.sourceConnectionId).toBeNull();
    expect(facts).not.toHaveProperty('paymentMethod');
    expect(facts).not.toHaveProperty('buyerWantsInvoice');
    // #4488: placement falls back to the record's creation, never absent.
    expect(facts.placedAt).toBeInstanceOf(Date);
  });

  it('should prefer totalTaxTreatment over taxTreatment in the routing facts (#2829/#2832)', async () => {
    // Must match `toSalesDocumentOrderFacts`'s `totalTaxTreatment ?? taxTreatment`
    // fallback exactly: a PrestaShop order (line prices net, total gross)
    // routed as gross by the gate must not be reported net-priced here.
    orderRecords.findByIds.mockResolvedValue([
      orderRecord({ taxTreatment: 'exclusive', totalTaxTreatment: 'inclusive' }),
    ]);
    rules.resolveRoutingBatch.mockResolvedValue([
      { kind: 'unresolved', reason: 'no-configuration-for-country' },
    ]);

    await service.getForOrders(['ol_order_1']);

    expect(rules.resolveRoutingBatch).toHaveBeenCalledWith([
      expect.objectContaining({ taxTreatment: 'inclusive' }),
    ]);
  });

  it('should fall back to taxTreatment when totalTaxTreatment is absent from the record', async () => {
    orderRecords.findByIds.mockResolvedValue([
      orderRecord({ taxTreatment: 'exclusive', totalTaxTreatment: null }),
    ]);
    rules.resolveRoutingBatch.mockResolvedValue([
      { kind: 'unresolved', reason: 'no-configuration-for-country' },
    ]);

    await service.getForOrders(['ol_order_1']);

    expect(rules.resolveRoutingBatch).toHaveBeenCalledWith([
      expect.objectContaining({ taxTreatment: 'exclusive' }),
    ]);
  });

  it('should keep an order with no document in the map, with the kind routing resolves', async () => {
    orderRecords.findByIds.mockResolvedValue([orderRecord()]);
    connections.list.mockResolvedValue([connection()]);
    rules.resolveRoutingBatch.mockResolvedValue([
      { kind: 'route', documentKind: 'invoice', connectionId: 'conn-1' },
    ]);

    const views = await service.getForOrders(['ol_order_1']);

    expect(views.has('ol_order_1')).toBe(true);
    expect(views.get('ol_order_1')?.document).toBeNull();
    expect(views.get('ol_order_1')?.documentKind).toBe('invoice');
  });

  it('should report a null kind when routing has not decided', async () => {
    orderRecords.findByIds.mockResolvedValue([orderRecord()]);
    rules.resolveRoutingBatch.mockResolvedValue([
      { kind: 'unresolved', reason: 'no-configuration-for-country' },
    ]);

    const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

    expect(view?.documentKind).toBeNull();
    expect(view?.document).toBeNull();
  });

  it('should report a record held on another connection instead of hiding it', async () => {
    orderRecords.findByIds.mockResolvedValue([orderRecord()]);
    invoices.listInvoicesForOrders.mockResolvedValue([
      invoiceRecord(),
      invoiceRecord({
        id: 'inv-older',
        connectionId: 'conn-other',
        createdAt: new Date('2026-07-01T08:00:00.000Z'),
      }),
    ]);

    const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

    expect(view?.document?.identity.recordId).toBe('inv-1');
    expect(view?.otherRecords).toEqual([
      {
        recordId: 'inv-older',
        connectionId: 'conn-other',
        kind: 'invoice',
        blocksFurtherIssuance: true,
      },
    ]);
  });

  it('should treat an older record on the winning connection as that document history, not a second document', async () => {
    orderRecords.findByIds.mockResolvedValue([orderRecord()]);
    invoices.listInvoicesForOrders.mockResolvedValue([
      invoiceRecord(),
      invoiceRecord({ id: 'inv-older', createdAt: new Date('2026-07-01T08:00:00.000Z') }),
    ]);

    const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

    expect(view?.otherRecords).toEqual([]);
  });

  it('should omit an id with no order record at all', async () => {
    orderRecords.findByIds.mockResolvedValue([]);

    await expect(service.getForOrders(['ol_order_missing'])).resolves.toEqual(new Map());
  });

  describe('matchedRule (#3186)', () => {
    function rule(overrides: Partial<SalesDocumentRule> = {}): SalesDocumentRule {
      const base = new SalesDocumentRule(
        'rule-1',
        'PL',
        [{ field: 'buyerHasTaxId', op: 'eq', value: true }],
        'hash-1',
        'fiscal-receipt',
        'conn-fiscal-1',
        NOW,
        null,
        null,
        NOW,
        NOW,
      );
      return Object.assign(Object.create(SalesDocumentRule.prototype) as SalesDocumentRule, base, overrides);
    }

    it('projects the rule that decided the order\'s kind, when one did', async () => {
      orderRecords.findByIds.mockResolvedValue([
        orderRecord({ salesDocumentMatchedRuleId: 'rule-1' }),
      ]);
      rules.getRulesByIds.mockResolvedValue([rule()]);

      const view = await service.getForOrder('ol_order_1');

      expect(rules.getRulesByIds).toHaveBeenCalledWith(['rule-1']);
      expect(view?.matchedRule).toEqual({
        id: 'rule-1',
        country: 'PL',
        conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }],
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-fiscal-1',
      });
    });

    it('reports null when no rule decided the order\'s kind', async () => {
      orderRecords.findByIds.mockResolvedValue([orderRecord()]);

      const view = await service.getForOrder('ol_order_1');

      expect(rules.getRulesByIds).not.toHaveBeenCalled();
      expect(view?.matchedRule).toBeNull();
    });

    it('reports null when the matched rule has since been deleted', async () => {
      orderRecords.findByIds.mockResolvedValue([
        orderRecord({ salesDocumentMatchedRuleId: 'rule-gone' }),
      ]);
      rules.getRulesByIds.mockResolvedValue([]);

      const view = await service.getForOrder('ol_order_1');

      expect(view?.matchedRule).toBeNull();
    });

    it('reads the rule store ONCE even when several records share a matched rule id', async () => {
      orderRecords.findByIds.mockResolvedValue([
        orderRecord({ internalOrderId: 'ol_order_1', salesDocumentMatchedRuleId: 'rule-1' }),
        orderRecord({ internalOrderId: 'ol_order_2', salesDocumentMatchedRuleId: 'rule-1' }),
      ]);
      rules.getRulesByIds.mockResolvedValue([rule()]);

      await service.getForOrder('ol_order_1');

      expect(rules.getRulesByIds).toHaveBeenCalledTimes(1);
      expect(rules.getRulesByIds).toHaveBeenCalledWith(['rule-1']);
    });

    it('the LIST read neither resolves the rule nor reads the rule store (#3186 review)', async () => {
      orderRecords.findByIds.mockResolvedValue([
        orderRecord({ salesDocumentMatchedRuleId: 'rule-1' }),
      ]);
      rules.getRulesByIds.mockResolvedValue([rule()]);

      const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

      // Detail-only disclosure (#2349/#2350's convention): the paged row renders
      // nothing from it, so the conditions array never rides on a list response
      // and the extra `IN (...)` read is never issued.
      expect(rules.getRulesByIds).not.toHaveBeenCalled();
      expect(view?.matchedRule).toBeNull();
    });
  });

  describe('afterIssueAttention (DEF-26)', () => {
    it('should be null for an ordinary issued order', async () => {
      orderRecords.findByIds.mockResolvedValue([orderRecord()]);
      invoices.listInvoicesForOrders.mockResolvedValue([invoiceRecord()]);

      const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

      expect(view?.afterIssueAttention).toBeNull();
    });

    it('should flag an order cancelled after its invoice was issued', async () => {
      orderRecords.findByIds.mockResolvedValue([orderRecord({ cancelledAt: NOW })]);
      invoices.listInvoicesForOrders.mockResolvedValue([invoiceRecord()]);

      const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

      expect(view?.afterIssueAttention).toBe('order-cancelled-after-issue');
    });

    it('should flag a partial refund recorded after the receipt was registered', async () => {
      orderRecords.findByIds.mockResolvedValue([orderRecord()]);
      fiscalRegistrations.getByOrderIds.mockResolvedValue([fiscalRecord()]);
      refunds.getRefundSummariesForOrders.mockResolvedValue(
        new Map([['ol_order_1', { count: 1, totalAmount: '23.00', currency: 'PLN' }]]),
      );

      const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

      expect(view?.afterIssueAttention).toBe('order-partially-refunded-after-issue');
    });

    it('should flag a full refund', async () => {
      orderRecords.findByIds.mockResolvedValue([orderRecord()]);
      invoices.listInvoicesForOrders.mockResolvedValue([invoiceRecord()]);
      refunds.getRefundSummariesForOrders.mockResolvedValue(
        new Map([['ol_order_1', { count: 1, totalAmount: '123.00', currency: 'PLN' }]]),
      );

      const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

      expect(view?.afterIssueAttention).toBe('order-fully-refunded-after-issue');
    });

    it('should be null for a cancelled order with no document to correct', async () => {
      orderRecords.findByIds.mockResolvedValue([orderRecord({ cancelledAt: NOW })]);

      const view = (await service.getForOrders(['ol_order_1'])).get('ol_order_1');

      expect(view?.afterIssueAttention).toBeNull();
    });
  });

  it('should not grow its query count with the number of ids', async () => {
    const ids = Array.from({ length: 50 }, (_, index) => `ol_order_${index}`);
    orderRecords.findByIds.mockResolvedValue(
      ids.map((id) => orderRecord({ internalOrderId: id })),
    );
    connections.list.mockResolvedValue([connection()]);
    rules.resolveRoutingBatch.mockResolvedValue(
      ids.map(() => ({ kind: 'unresolved', reason: 'no-configuration-for-country' })),
    );

    const views = await service.getForOrders(ids);

    expect(views.size).toBe(50);
    // One read per store for the whole page - the `getEarliestOrderDateByConnection`
    // (#2083) shape. A per-row loop would call each of these 50 times.
    expect(orderRecords.findByIds).toHaveBeenCalledTimes(1);
    expect(invoices.listInvoicesForOrders).toHaveBeenCalledTimes(1);
    expect(fiscalRegistrations.getByOrderIds).toHaveBeenCalledTimes(1);
    expect(refunds.getRefundSummariesForOrders).toHaveBeenCalledTimes(1);
    expect(connections.list).toHaveBeenCalledTimes(1);
    expect(rules.resolveRoutingBatch).toHaveBeenCalledTimes(1);
  });

  describe('getForOrder', () => {
    it('should return the same projection the batch read builds, apart from matchedRule', async () => {
      orderRecords.findByIds.mockResolvedValue([orderRecord()]);
      invoices.listInvoicesForOrders.mockResolvedValue([invoiceRecord()]);

      const [single, batched] = await Promise.all([
        service.getForOrder('ol_order_1'),
        service.getForOrders(['ol_order_1']),
      ]);

      // One assembly path with one flag (#3186 review): `matchedRule` is the
      // ONLY field the two reads may differ on, so every other field is
      // compared here rather than left to drift.
      expect(single).not.toBeNull();
      const batchedView = batched.get('ol_order_1');
      expect(batchedView).toBeDefined();
      expect(withoutMatchedRule(single!)).toEqual(withoutMatchedRule(batchedView!));
    });

    it('should report null for an order with no record at all', async () => {
      orderRecords.findByIds.mockResolvedValue([]);

      await expect(service.getForOrder('ol_order_missing')).resolves.toBeNull();
    });

    it('should carry the current rules trace for an order that already has a document (#4489)', async () => {
      const trace = {
        decision: { kind: 'route', documentKind: 'invoice', connectionId: 'conn-invoicing', ruleId: 'rule-1' },
        tier: 'rule',
        restOfWorldSkipped: true,
        rules: [],
      };
      orderRecords.findByIds.mockResolvedValue([orderRecord()]);
      invoices.listInvoicesForOrders.mockResolvedValue([invoiceRecord()]);
      rules.traceRoutingBatch.mockResolvedValue([trace]);

      const view = await service.getForOrder('ol_order_1');

      expect(view?.trace).toEqual(trace);
      // The facts the trace was evaluated on travel with it, so the order page quotes the same ones.
      const [[tracedFacts]] = rules.traceRoutingBatch.mock.calls as [[unknown[]]];
      expect(view?.traceFacts).toEqual(tracedFacts[0]);
      expect(rules.traceRoutingBatch).toHaveBeenCalledWith(
        [expect.objectContaining({ country: 'PL', totalGross: 123, currency: 'PLN' })],
        undefined,
      );
    });

    it('should report a null trace for an order routing cannot read, and none on the batch read (#4489)', async () => {
      // No total yet: nothing to route on. (No delivery country is NOT this case - it reads as Rest of world.)
      orderRecords.findByIds.mockResolvedValue([orderRecord({ totalAmount: null })]);

      const [single, batched] = await Promise.all([
        service.getForOrder('ol_order_1'),
        service.getForOrders(['ol_order_1']),
      ]);

      expect(single?.trace).toBeNull();
      expect(single?.traceFacts).toBeNull();
      expect(batched.get('ol_order_1')).not.toHaveProperty('trace');
      expect(batched.get('ol_order_1')).not.toHaveProperty('traceFacts');
    });
  });

  describe('checkOrders (#4489)', () => {
    const routeTrace = (connectionId: string, ruleId?: string): Record<string, unknown> => ({
      decision: { kind: 'route', documentKind: 'invoice', connectionId, ...(ruleId ? { ruleId } : {}) },
      tier: ruleId ? 'rule' : 'default',
      restOfWorldSkipped: true,
      rules: [],
    });
    const heldTrace = {
      decision: { kind: 'unresolved', reason: 'no-matching-rule' },
      tier: 'held-none',
      restOfWorldSkipped: true,
      rules: [],
    };

    /** Repository rows: each record with its exact keyset instant. */
    function rows(...records: OrderRecord[]): Array<{ record: OrderRecord; cursorAt: string }> {
      return records.map((record) => ({ record, cursorAt: `key-${record.internalOrderId}` }));
    }

    it('should page waiting orders newest first and hand the next cursor from the last row', async () => {
      const first = orderRecord({ internalOrderId: 'ol_order_2', placedAt: new Date('2026-07-30T00:00:00.000Z') });
      const second = orderRecord({ internalOrderId: 'ol_order_1', placedAt: new Date('2026-07-29T00:00:00.000Z') });
      const extra = orderRecord({ internalOrderId: 'ol_order_0' });
      orderRecords.findSalesDocumentOrderCheckPage
        .mockResolvedValueOnce(rows(first, second, extra))
        .mockResolvedValueOnce(rows(first, second, extra));
      orderRecords.countSalesDocumentOrderCheck.mockResolvedValue({ waiting: 3, issued: 4 });
      rules.traceRoutingBatch.mockImplementation((facts: unknown[]) => Promise.resolve(facts.map(() => routeTrace('conn-a'))));

      const page = await service.checkOrders({ country: 'PL' }, { limit: 2 }, NOW);

      expect(orderRecords.findSalesDocumentOrderCheckPage).toHaveBeenNthCalledWith(1, {
        filters: { country: 'PL' },
        since: new Date('2026-07-02T10:00:00.000Z'),
        limit: 3,
        cursor: undefined,
      });
      expect(page.items.map((item) => item.orderId)).toEqual(['ol_order_2', 'ol_order_1']);
      // The repository's exact instant, never a millisecond `Date` rebuilt here.
      expect(page.nextCursor).toEqual({ at: 'key-ol_order_1', id: 'ol_order_1' });
      expect(page.items[0].issued).toBeNull();
      expect(page.windowDays).toBe(30);
      // A waiting order has no record by definition, so neither record store is read.
      expect(invoices.listInvoicesForOrders).not.toHaveBeenCalled();
      expect(fiscalRegistrations.getByOrderIds).not.toHaveBeenCalled();
      // One batched evaluation for the page and the waiting set together.
      expect(rules.traceRoutingBatch).toHaveBeenCalledTimes(1);
    });

    it('should return no next cursor on the last page', async () => {
      orderRecords.findSalesDocumentOrderCheckPage.mockResolvedValue(rows(orderRecord()));
      rules.traceRoutingBatch.mockImplementation((facts: unknown[]) => Promise.resolve(facts.map(() => heldTrace)));

      const page = await service.checkOrders({}, { limit: 20 }, NOW);

      expect(page.nextCursor).toBeNull();
    });

    it('should name the issued document and summarise only waiting orders by outcome', async () => {
      const issuedOrder = orderRecord({ internalOrderId: 'ol_order_1' });
      const waitingA = orderRecord({ internalOrderId: 'ol_order_2' });
      const waitingB = orderRecord({ internalOrderId: 'ol_order_3' });
      const waitingHeld = orderRecord({ internalOrderId: 'ol_order_4' });
      orderRecords.findSalesDocumentOrderCheckPage
        .mockResolvedValueOnce(rows(issuedOrder))
        .mockResolvedValueOnce(rows(waitingA, waitingB, waitingHeld));
      orderRecords.countSalesDocumentOrderCheck.mockResolvedValue({ waiting: 3, issued: 1 });
      invoices.listInvoicesForOrders.mockResolvedValue([invoiceRecord()]);
      const byOrder: Record<string, unknown> = {
        ol_order_1: routeTrace('conn-invoicing', 'rule-1'),
        ol_order_2: routeTrace('conn-a', 'rule-1'),
        ol_order_3: routeTrace('conn-a', 'rule-2'),
        ol_order_4: heldTrace,
      };
      // The page is evaluated first, then the waiting set, in one batch.
      const evaluationOrder = ['ol_order_1', 'ol_order_2', 'ol_order_3', 'ol_order_4'];
      rules.traceRoutingBatch.mockImplementation((facts: unknown[]) =>
        Promise.resolve(facts.map((_, index) => byOrder[evaluationOrder[index]])),
      );

      const page = await service.checkOrders({ tab: 'issued' }, { limit: 20 }, NOW);

      expect(page.items).toHaveLength(1);
      expect(page.items[0].issued).toEqual({
        number: 'FA/2026/08/0144',
        kind: 'invoice',
        connectionId: 'conn-invoicing',
      });
      expect(page.items[0].trace).toEqual(byOrder.ol_order_1);
      expect(page.summary).toEqual({
        waiting: 3,
        issued: 1,
        outcomes: [
          { decision: { kind: 'route', documentKind: 'invoice', connectionId: 'conn-a' }, count: 2 },
          { decision: heldTrace.decision, count: 1 },
        ],
        outcomesCapped: false,
      });
      // The summary always reads the waiting set, whatever tab the page shows.
      expect(orderRecords.findSalesDocumentOrderCheckPage).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ filters: { tab: 'waiting' }, limit: 2001 }),
      );
    });

    it('should not report a rejected-only invoice as the issued document', async () => {
      const order = orderRecord({ internalOrderId: 'ol_order_1' });
      orderRecords.findSalesDocumentOrderCheckPage.mockResolvedValueOnce(rows(order)).mockResolvedValueOnce([]);
      invoices.listInvoicesForOrders.mockResolvedValue([
        invoiceRecord({ status: 'failed', failureMode: 'rejected' }),
      ]);
      rules.traceRoutingBatch.mockImplementation((facts: unknown[]) => Promise.resolve(facts.map(() => heldTrace)));

      const page = await service.checkOrders({ tab: 'all' }, { limit: 20 }, NOW);

      expect(page.items[0].issued).toBeNull();
    });

    it('should flag the outcomes as capped when the waiting set overflows the cap', async () => {
      const many = Array.from({ length: 2001 }, (_, index) => orderRecord({ internalOrderId: `ol_order_${index}` }));
      orderRecords.findSalesDocumentOrderCheckPage.mockResolvedValueOnce([]).mockResolvedValueOnce(rows(...many));
      rules.traceRoutingBatch.mockImplementation((facts: unknown[]) => Promise.resolve(facts.map(() => heldTrace)));

      const page = await service.checkOrders({}, { limit: 20 }, NOW);

      expect(page.summary.outcomesCapped).toBe(true);
      expect(page.summary.outcomes).toEqual([{ decision: heldTrace.decision, count: 2000 }]);
    });
  });

  it('should collapse duplicate ids before reading', async () => {
    orderRecords.findByIds.mockResolvedValue([orderRecord()]);

    await service.getForOrders(['ol_order_1', 'ol_order_1']);

    expect(orderRecords.findByIds).toHaveBeenCalledWith(['ol_order_1']);
  });

  describe('listSalesDocuments (#3306)', () => {
    it('returns an empty page and never reads amounts/siblings when both sources are empty', async () => {
      const page = await service.listSalesDocuments({}, { limit: 20 });

      expect(page).toEqual({ items: [], nextCursor: { invoice: null, fiscal: null } });
      expect(orderRecords.findByIds).not.toHaveBeenCalled();
      expect(invoices.listInvoicesForOrders).not.toHaveBeenCalled();
      expect(fiscalRegistrations.getByOrderIds).not.toHaveBeenCalled();
    });

    it('merges an invoice and a fiscal-receipt row newest-first, with amount and no duplicate', async () => {
      const invoice = invoiceRecord({
        id: 'inv-newer',
        createdAt: new Date('2026-08-02T10:00:00.000Z'),
        orderId: 'ol_order_a',
        connectionId: 'conn-invoicing',
      });
      const fiscal = fiscalRecord({
        id: 'fis-older',
        createdAt: new Date('2026-08-01T10:00:00.000Z'),
        orderId: 'ol_order_b',
        connectionId: 'conn-fiscal',
      });
      invoices.listInvoicesKeyset.mockResolvedValue({ items: [invoice], nextCursor: null });
      fiscalRegistrations.listRegistrationsKeyset.mockResolvedValue({
        items: [fiscal],
        nextCursor: null,
      });
      orderRecords.findByIds.mockResolvedValue([
        orderRecord({ internalOrderId: 'ol_order_a', totalAmount: 199, currency: 'PLN' }),
        orderRecord({ internalOrderId: 'ol_order_b', totalAmount: 49, currency: 'EUR' }),
      ]);
      // Only what's already on the page comes back from the sibling lookup -
      // one record each, so nothing is a duplicate.
      invoices.listInvoicesForOrders.mockResolvedValue([invoice]);
      fiscalRegistrations.getByOrderIds.mockResolvedValue([fiscal]);

      const page = await service.listSalesDocuments({}, { limit: 20 });

      expect(page.items.map((item) => item.orderId)).toEqual(['ol_order_a', 'ol_order_b']);
      expect(page.items[0]).toMatchObject({
        connectionId: 'conn-invoicing',
        amount: { value: 199, currency: 'PLN' },
        otherRecordCount: 0,
      });
      expect(page.items[0]?.document.kind).toBe('invoice');
      expect(page.items[1]).toMatchObject({
        connectionId: 'conn-fiscal',
        amount: { value: 49, currency: 'EUR' },
        otherRecordCount: 0,
      });
      expect(page.items[1]?.document.kind).toBe('fiscal-receipt');
      // Both order ids passed to the sibling lookup in ONE batched call, not
      // one per row.
      expect(invoices.listInvoicesForOrders).toHaveBeenCalledWith(['ol_order_a', 'ol_order_b']);
    });

    it('reports otherRecordCount when a second connection holds a record for the same order', async () => {
      const winner = invoiceRecord({
        id: 'inv-1',
        orderId: 'ol_order_1',
        connectionId: 'conn-invoicing',
      });
      const rival = invoiceRecord({
        id: 'inv-2',
        orderId: 'ol_order_1',
        connectionId: 'conn-rival',
      });
      invoices.listInvoicesKeyset.mockResolvedValue({ items: [winner], nextCursor: null });
      orderRecords.findByIds.mockResolvedValue([orderRecord()]);
      // The sibling lookup for this order's ids finds BOTH records.
      invoices.listInvoicesForOrders.mockResolvedValue([winner, rival]);

      const page = await service.listSalesDocuments({}, { limit: 20 });

      expect(page.items[0]?.otherRecordCount).toBe(1);
    });

    it('skips the fiscal source entirely when kind=invoice, reporting its cursor as permanently exhausted', async () => {
      await service.listSalesDocuments({ kind: 'invoice' }, { limit: 20 });

      expect(fiscalRegistrations.listRegistrationsKeyset).not.toHaveBeenCalled();
      expect(invoices.listInvoicesKeyset).toHaveBeenCalled();
    });

    it('does not re-query a source whose incoming cursor is already null (exhausted)', async () => {
      await service.listSalesDocuments(
        {},
        { limit: 20, cursor: { invoice: null, fiscal: undefined } },
      );

      expect(invoices.listInvoicesKeyset).not.toHaveBeenCalled();
      expect(fiscalRegistrations.listRegistrationsKeyset).toHaveBeenCalled();
    });
  });
});

describe('OrdersModule wiring for SalesDocumentViewService', () => {
  // The suite above supplies every token by hand, so it cannot observe a
  // missing module import - and `tsc` sees only a Symbol. Without this, a
  // cross-context injection whose exporting module is not imported fails at
  // BOOT, in every process that wires OrdersModule.
  it.each([
    ['IdentifierMappingModule', IdentifierMappingModule],
    ['InvoicingModule', InvoicingModule],
    ['FiscalizationModule', FiscalizationModule],
    ['SalesDocumentsModule', SalesDocumentsModule],
  ])('should import %s, which exports a token the service injects', (_name, moduleClass) => {
    const imports = Reflect.getMetadata('imports', OrdersModule) as unknown[];

    expect(imports).toContain(moduleClass);
  });

  // The api's own OrdersModule composes the controller off CoreOrdersModule's
  // exports (#2517), so an unexported token fails at boot there rather than
  // here - the same shape as the missing-import case above, one module out.
  it('should export the service token so the api controller can inject it', () => {
    const exports = Reflect.getMetadata('exports', OrdersModule) as unknown[];

    expect(exports).toContain(SALES_DOCUMENT_VIEW_SERVICE_TOKEN);
  });
});
