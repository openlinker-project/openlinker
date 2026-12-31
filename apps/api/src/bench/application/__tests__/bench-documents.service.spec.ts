/**
 * Bench Documents Service - sales-document slot (#3646)
 *
 * The bench names the order's sales document from the SAME per-order
 * projection the `/orders` row and the order panel read, in every status and of
 * either kind, and reports the persisted block reason only when no document
 * exists at all.
 *
 * @module apps/api/src/bench/application/__tests__
 */
import type { BenchAccessService } from '../services/bench-access.service';
import type { FulfillmentWorkView, IFulfillmentWorklistService } from '@openlinker/core/fulfillment';
import type { IInvoiceService } from '@openlinker/core/invoicing';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { IOrderRecordService, ISalesDocumentViewService } from '@openlinker/core/orders';
import type {
  SalesDocumentIdentity,
  SalesDocumentRecordView,
  SalesDocumentView,
} from '@openlinker/core/sales-documents';
import type { IShipmentQueryService, Shipment } from '@openlinker/core/shipping';

import { BenchDocumentsService } from '../services/bench-documents.service';
import type { BenchExecutorResolver } from '../services/bench-executor.resolver';
import type { BenchRouteResolver } from '../services/bench-route.resolver';

const ORDER_ID = 'ol_order_1';

const identity: SalesDocumentIdentity = {
  recordId: 'rec-1',
  connectionId: 'conn-1',
  providerType: 'eparagony',
  documentNumber: '16240',
  createdAt: '2026-09-30T08:00:00.000Z',
  completedAt: '2026-09-30T08:01:00.000Z',
  inFlightUntil: null,
};

function view(overrides: Partial<SalesDocumentView> = {}): SalesDocumentView {
  return {
    orderId: ORDER_ID,
    documentKind: null,
    document: null,
    blockReason: null,
    unresolvedReason: null,
    blockDetail: null,
    blockParams: null,
    otherRecords: [],
    afterIssueAttention: null,
    matchedRule: null,
    ...overrides,
  };
}

function receipt(overrides: Partial<SalesDocumentRecordView> = {}): SalesDocumentRecordView {
  return {
    kind: 'fiscal-receipt',
    status: 'registered',
    failureMode: null,
    failureReason: null,
    artefactCount: 1,
    artefacts: [{ medium: 'link', disposition: 'send', label: 'Receipt', contentType: null }],
    identity,
    ...overrides,
  } as SalesDocumentRecordView;
}

function invoice(overrides: Partial<SalesDocumentRecordView> = {}): SalesDocumentRecordView {
  return {
    kind: 'invoice',
    documentType: 'invoice',
    status: 'issued',
    failureMode: null,
    failureCode: null,
    failureReason: null,
    regulatoryStatus: 'accepted',
    clearanceReference: null,
    identity: { ...identity, providerType: 'ksef', documentNumber: 'FV/1' },
    ...overrides,
  } as SalesDocumentRecordView;
}

describe('BenchDocumentsService - the sales-document slot (#3646)', () => {
  let salesDocuments: { getForOrders: jest.Mock };
  let integrations: { getAdapter: jest.Mock; getCapabilityAdapter: jest.Mock };
  let service: BenchDocumentsService;
  const work = { id: 'work-1', orderId: ORDER_ID } as FulfillmentWorkView;

  beforeEach(() => {
    salesDocuments = { getForOrders: jest.fn().mockResolvedValue(new Map()) };
    integrations = {
      getAdapter: jest.fn().mockResolvedValue({ connection: { platformType: 'eparagony', name: 'Kasa online' } }),
      // Not a `RegulatoryDocumentReader`, so an issued invoice reads as not printable.
      getCapabilityAdapter: jest.fn().mockResolvedValue({}),
    };
    service = new BenchDocumentsService(
      {} as BenchExecutorResolver,
      {} as IFulfillmentWorklistService,
      {
        getLatestIssuedInvoiceForOrder: jest.fn().mockResolvedValue(null),
        // The projection carries no bytes, so the read loads the record itself.
        getInvoiceById: jest.fn().mockResolvedValue({
          id: 'rec-1',
          connectionId: 'conn-1',
          regulatoryStatus: 'accepted',
        }),
      } as unknown as IInvoiceService,
      integrations as unknown as IIntegrationsService,
      { findByIds: jest.fn().mockResolvedValue([]) } as unknown as IOrderRecordService,
      {
        findByFulfillmentWorkIds: jest.fn().mockResolvedValue(new Map()),
      } as unknown as IShipmentQueryService,
      salesDocuments as unknown as ISalesDocumentViewService,
      { resolve: jest.fn().mockResolvedValue(null) } as unknown as BenchRouteResolver,
      { filterFor: jest.fn().mockResolvedValue({}) } as unknown as BenchAccessService
    );
  });

  const withView = (value: SalesDocumentView): void => {
    salesDocuments.getForOrders.mockResolvedValue(new Map([[ORDER_ID, value]]));
  };

  it('should name a registered receipt instead of reporting a missing invoice', async () => {
    withView(view({ documentKind: 'fiscal-receipt', document: receipt(), blockReason: 'trigger-model-manual' }));

    const result = await service.getDocuments(work, false);

    expect(result.document).toEqual({
      kind: 'fiscal-receipt',
      recordId: 'rec-1',
      connectionId: 'conn-1',
      platformType: 'eparagony',
      connectionName: 'Kasa online',
      status: 'registered',
      failureMode: null,
      documentReference: '16240',
      completedAt: '2026-09-30T08:01:00.000Z',
      artefacts: [{ medium: 'link', disposition: 'send', label: 'Receipt', contentType: null }],
    });
    // The stale reason is not carried beside a document it would contradict.
    expect(result.noDocument).toBeNull();
  });

  it('should carry a receipt still being registered, not report it missing', async () => {
    withView(view({ document: receipt({ status: 'registering', artefacts: null, artefactCount: 0 }) }));

    const result = await service.getDocuments(work, false);

    expect(result.document).toMatchObject({ kind: 'fiscal-receipt', status: 'registering', artefacts: null });
  });

  it('should carry a failed receipt with its failure mode', async () => {
    withView(view({ document: receipt({ status: 'failed', failureMode: 'in-doubt', artefacts: null }) }));

    const result = await service.getDocuments(work, false);

    expect(result.document).toMatchObject({ status: 'failed', failureMode: 'in-doubt' });
  });

  it('should fall back to no platformType when the connection cannot be resolved', async () => {
    withView(view({ document: receipt() }));
    integrations.getAdapter.mockRejectedValue(new Error('disabled'));

    const result = await service.getDocuments(work, false);

    expect(result.document).toMatchObject({ kind: 'fiscal-receipt', platformType: null });
  });

  it('should carry an invoice in progress, never offering it for print', async () => {
    withView(view({ document: invoice({ status: 'issuing', regulatoryStatus: 'pending-submission' }) }));

    const result = await service.getDocuments(work, false);

    expect(result.document).toMatchObject({ kind: 'invoice', status: 'issuing', printable: false });
    expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
  });

  it('should mark an issued invoice printable only when its provider can render it', async () => {
    withView(view({ document: invoice() }));
    integrations.getCapabilityAdapter.mockResolvedValue({ getRegulatoryDocument: jest.fn() });

    const result = await service.getDocuments(work, false);

    expect(result.document).toMatchObject({ kind: 'invoice', status: 'issued', printable: true });
  });

  describe('the authority facts on an invoice (#4338)', () => {
    it('should carry the KSeF number and the clearance status once the authority assigned one', async () => {
      withView(
        view({
          document: invoice({ regulatoryStatus: 'accepted', clearanceReference: '5252556107-20261127-AB12' }),
        })
      );

      const result = await service.getDocuments(work, false);

      expect(result.document).toMatchObject({
        kind: 'invoice',
        regulatoryStatus: 'accepted',
        clearanceReference: '5252556107-20261127-AB12',
      });
    });

    it('should report no KSeF number until the authority assigns one', async () => {
      withView(view({ document: invoice({ regulatoryStatus: 'submitted', clearanceReference: null }) }));

      const result = await service.getDocuments(work, false);

      expect(result.document).toMatchObject({ regulatoryStatus: 'submitted', clearanceReference: null });
    });
  });

  describe('a provider that cannot render (#3648)', () => {
    const confirmationOnly = {
      getRegulatoryDocument: jest.fn(),
      supportedRegulatoryDocumentKinds: () => ['confirmation'],
    };

    it('should NOT mark the invoice printable when the adapter only has a confirmation document', async () => {
      withView(view({ document: invoice() }));
      integrations.getCapabilityAdapter.mockResolvedValue(confirmationOnly);

      const result = await service.getDocuments(work, false);

      expect(result.document).toMatchObject({ printable: false, verificationUrl: null });
    });

    it('should carry the neutral verification url when the adapter can link', async () => {
      withView(view({ document: invoice() }));
      integrations.getCapabilityAdapter.mockResolvedValue({
        ...confirmationOnly,
        getVerificationLink: jest.fn().mockResolvedValue({ url: 'https://qr.example/invoice/1' }),
      });

      const result = await service.getDocuments(work, false);

      expect(result.document).toMatchObject({
        printable: false,
        verificationUrl: 'https://qr.example/invoice/1',
      });
    });

    it('should offer no link for an invoice that is not accepted', async () => {
      const getVerificationLink = jest.fn();
      withView(view({ document: invoice({ regulatoryStatus: 'submitted' }) }));
      integrations.getCapabilityAdapter.mockResolvedValue({ ...confirmationOnly, getVerificationLink });
      // The record, not the projection, decides - make it agree.
      const invoices = (service as unknown as { invoices: { getInvoiceById: jest.Mock } }).invoices;
      invoices.getInvoiceById.mockResolvedValue({
        id: 'rec-1',
        connectionId: 'conn-1',
        regulatoryStatus: 'submitted',
      });

      const result = await service.getDocuments(work, false);

      expect(result.document).toMatchObject({ printable: false, verificationUrl: null });
      expect(getVerificationLink).not.toHaveBeenCalled();
    });
  });

  it('should report the block reason only when the order has no document of any kind', async () => {
    withView(view({ documentKind: 'invoice', blockReason: 'trigger-model-manual' }));

    const result = await service.getDocuments(work, false);

    expect(result.document).toBeNull();
    expect(result.noDocument).toEqual({
      documentKind: 'invoice',
      blockReason: 'trigger-model-manual',
      unresolvedReason: null,
    });
  });

  it('should report no document and no reason for an order the projection does not know', async () => {
    const result = await service.getDocuments(work, false);

    expect(result.document).toBeNull();
    expect(result.noDocument).toEqual({ documentKind: null, blockReason: null, unresolvedReason: null });
  });
});


describe('BenchDocumentsService - the label (#4333, #4334)', () => {
  const work = {
    id: 'work-1',
    orderId: ORDER_ID,
    assignedConnectionId: 'oms-1',
  } as FulfillmentWorkView;

  const shipment = (over: Record<string, unknown>): Shipment =>
    ({
      id: 's1',
      status: 'generated',
      providerShipmentId: 'p1',
      trackingNumber: 'T1',
      carrier: 'inpost',
      connectionId: 'carrier-1',
      paczkomatId: null,
      providerCode: null,
      errorMessage: null,
      failedAt: null,
      voidInDoubtAt: null,
      createdAt: new Date('2026-11-27T10:00:00Z'),
      ...over,
    }) as unknown as Shipment;

  function build(
    shipments: Shipment[],
    opts: {
      autoDispatch?: boolean;
      route?: unknown;
    } = {}
  ): BenchDocumentsService {
    return new BenchDocumentsService(
      {} as BenchExecutorResolver,
      {} as IFulfillmentWorklistService,
      { getLatestIssuedInvoiceForOrder: jest.fn().mockResolvedValue(null) } as unknown as IInvoiceService,
      {
        getAdapter: jest.fn().mockResolvedValue({
          connection: { platformType: 'inpost', config: { autoDispatch: { enabled: opts.autoDispatch ?? false } } },
        }),
      } as unknown as IIntegrationsService,
      {
        findByIds: jest.fn().mockResolvedValue([
          { internalOrderId: ORDER_ID, sourceConnectionId: 'src', sourceDeliveryMethodId: null, sourceDeliveryMethodName: null },
        ]),
      } as unknown as IOrderRecordService,
      {
        findByFulfillmentWorkIds: jest.fn().mockResolvedValue(new Map([[work.id, shipments]])),
      } as unknown as IShipmentQueryService,
      { getForOrders: jest.fn().mockResolvedValue(new Map()) } as unknown as ISalesDocumentViewService,
      { resolve: jest.fn().mockResolvedValue(opts.route ?? null) } as unknown as BenchRouteResolver,
      { filterFor: jest.fn().mockResolvedValue({}) } as unknown as BenchAccessService
    );
  }

  const label = async (svc: BenchDocumentsService): Promise<unknown> =>
    (await svc.getDocuments(work, true)).label;

  const BUYS = { processorKind: 'ol_managed_carrier', processorAvailable: true };

  describe('pending', () => {
    it('should report a draft being bought as pending, never unavailable', async () => {
      const svc = build([shipment({ status: 'draft', providerShipmentId: null })]);
      expect(await label(svc)).toEqual({
        state: 'pending',
        phase: 'purchasing',
        carrier: 'inpost',
        carrierConnectionId: 'carrier-1',
        carrierPlatformType: 'inpost',
        pickupPoint: null,
      });
    });

    it('should report a failed draft as unavailable', async () => {
      const svc = build([
        shipment({ status: 'draft', providerShipmentId: null, failedAt: new Date(), errorMessage: 'no' }),
      ]);
      expect(await label(svc)).toMatchObject({ state: 'unavailable' });
    });

    it('should report awaiting-purchase when auto-dispatch will buy the label', async () => {
      const svc = build([], { autoDispatch: true, route: BUYS });
      expect(await label(svc)).toEqual({ state: 'pending', phase: 'awaiting-purchase', carrier: null });
    });

    it('should stay none when auto-dispatch is off', async () => {
      expect(await label(build([], { autoDispatch: false, route: BUYS }))).toEqual({ state: 'none' });
    });

    it.each([
      [{ processorKind: 'omp_fulfilled', processorAvailable: true }],
      [{ processorKind: 'ol_managed_carrier', processorAvailable: false }],
      [null],
    ])('should stay none when the route buys no label (%#)', async (route) => {
      expect(await label(build([], { autoDispatch: true, route }))).toEqual({ state: 'none' });
    });
  });

  describe('the parcel and the sizes on offer (#4336)', () => {
    const parcel = { template: 'B', lengthMm: null, widthMm: null, heightMm: null, weightGrams: null };

    it('should carry the parcel and the three locker sizes for a locker label', async () => {
      const svc = build([shipment({ shippingMethod: 'paczkomat', parcel })]);
      expect(await label(svc)).toMatchObject({
        state: 'ready',
        parcel,
        parcelTemplates: ['small', 'medium', 'large'],
      });
    });

    it('should offer no template for a courier, and report parcel null for an older shipment', async () => {
      const svc = build([shipment({ shippingMethod: 'kurier', parcel: null })]);
      expect(await label(svc)).toMatchObject({ state: 'ready', parcel: null, parcelTemplates: [] });
    });
  });

  describe('which shipment is the label (#4334)', () => {
    const old = (over: Record<string, unknown> = {}): Shipment =>
      shipment({
        id: 'old',
        status: 'cancelled',
        trackingNumber: 'OLD',
        createdAt: new Date('2026-11-27T09:00:00Z'),
        ...over,
      });

    it('should show the replacement, not the cancelled label it replaced', async () => {
      const fresh = shipment({ id: 'new', trackingNumber: 'NEW', createdAt: new Date('2026-11-27T11:00:00Z') });
      expect(await label(build([old(), fresh]))).toMatchObject({
        state: 'ready',
        shipmentId: 'new',
        trackingNumber: 'NEW',
      });
    });

    it('should report a confirmed void as voided after a reload, never ready', async () => {
      expect(await label(build([old()]))).toEqual({
        state: 'voided',
        voidState: 'confirmed',
        shipmentId: 'old',
        trackingNumber: 'OLD',
      });
    });

    it('should report an in-doubt void as voided/in-doubt although the row is still generated', async () => {
      const doubtful = shipment({ id: 'd', voidInDoubtAt: new Date(), trackingNumber: 'D' });
      expect(await label(build([doubtful]))).toEqual({
        state: 'voided',
        voidState: 'in-doubt',
        shipmentId: 'd',
        trackingNumber: 'D',
      });
    });

    it('should report a refused replacement as unavailable, not the void label beneath it', async () => {
      const refused = shipment({
        id: 'r',
        status: 'failed',
        providerShipmentId: null,
        failedAt: new Date(),
        errorMessage: 'refused',
        createdAt: new Date('2026-11-27T11:00:00Z'),
      });
      expect(await label(build([old(), refused]))).toMatchObject({ state: 'unavailable', shipmentId: 'r' });
    });
  });
});
