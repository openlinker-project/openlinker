/**
 * Orders Controller Unit Tests
 *
 * @module apps/api/src/orders/http
 */
import { BUYER_BLOCKLIST_SERVICE_TOKEN } from '@openlinker/core/customers';
import type { TestingModule } from '@nestjs/testing';
import {
  RefundCeilingExceededException,
  RefundLockUnavailableException,
  RefundRecordContendedException,
} from '@openlinker/core/orders';
import { Test } from '@nestjs/testing';
import { IDENTIFIER_MAPPING_SERVICE_TOKEN } from '@openlinker/core/identifier-mapping';
import { BUNDLE_DEFINITION_SERVICE_TOKEN, PRODUCTS_SERVICE_TOKEN } from '@openlinker/core/products';
import { ParseUUIDPipe } from '@nestjs/common';
import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { SEND_ORDER_TO_PACKING_SERVICE_TOKEN } from '../application/interfaces/send-order-to-packing.service.interface';
import {
  ORDER_RECORD_REPOSITORY_TOKEN,
  ORDER_DESTINATION_RETRY_SERVICE_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
  SALES_DOCUMENT_VIEW_SERVICE_TOKEN,
  ORDER_TEST_FIXTURE_SERVICE_TOKEN,
  OrderRecord,
  OrderRecordNotFoundException,
  NoBuyerNoteException,
  OrderDestinationNotFoundException,
  OrderDestinationNotRetryableException,
  MissingSourceExternalIdException,
  ORDER_HOLD_SERVICE_TOKEN,
  ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
  ORDER_ROUTING_RETRY_SERVICE_TOKEN,
  OrderAlreadyOnHoldError,
  HoldAlreadyReleasedError,
  HoldReleaseNoteRequiredError,
  TestFixturesDisabledException,
} from '@openlinker/core/orders';
import type {
  OrderRecordRepositoryPort,
  IOrderDestinationRetryService,
  IOrderRecordService,
  IOrderHoldService,
  IOrderProvisioningResumeService,
  OrderHold,
  ISalesDocumentViewService,
  IOrderTestFixtureService,
} from '@openlinker/core/orders';
import type { SalesDocumentView } from '@openlinker/core/sales-documents';
import { INVOICE_SERVICE_TOKEN } from '@openlinker/core/invoicing';
import { RESERVATION_SHORTFALL_SERVICE_TOKEN } from '@openlinker/core/inventory';
import type { IInvoiceService } from '@openlinker/core/invoicing';
import { InvoiceRecord } from '@openlinker/core/invoicing';
import {
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  DELIVERY_RIDER_SERVICE_TOKEN,
} from '@openlinker/core/mappings';
import type { IFulfillmentRoutingService, IDeliveryRiderService } from '@openlinker/core/mappings';
import { SHIPMENT_QUERY_SERVICE_TOKEN, type Shipment } from '@openlinker/core/shipping';
import type { AuthenticatedUser } from '../../auth/auth.types';
import { RETURNS_SERVICE_TOKEN } from '@openlinker/core/returns';
import { PROMOTION_APPLICATION_LOG_TOKEN } from '@openlinker/core/promotions';
import {
  FULFILLMENT_WORK_QUERY_SERVICE_TOKEN,
  type IFulfillmentWorkQueryService,
} from '@openlinker/core/fulfillment';
import type { Response } from 'express';
import {
  ORDER_CHANGE_SERVICE_TOKEN,
  ORDER_TAG_SERVICE_TOKEN,
  type IOrderChangeService,
} from '@openlinker/core/orders';
import { ORDER_CANCELLATION_SERVICE_TOKEN } from '../application/interfaces/order-cancellation.service.interface';
import { ORDER_EDIT_SERVICE_TOKEN } from '../application/interfaces/order-edit.service.interface';
import {
  ORDER_SOURCE_AMENDMENT_EFFECTS_SERVICE_TOKEN,
  PAYMENT_WRITEBACK_SERVICE_TOKEN,
  ORDER_REFUND_SERVICE_TOKEN,
} from '@openlinker/core/orders';

import { FULFILLMENT_PARCEL_CLOSURE_NOTIFIER_TOKEN } from '../../fulfillment/application/interfaces/fulfillment-parcel-closure-notifier.service.interface';
import type { IOrderCancellationService } from '../application/interfaces/order-cancellation.service.interface';
import {
  CancelCorrectionFailedError,
  OrderCancellationNoteRequiredError,
  OrderCancellationNotFoundError,
  OrderCancellationRefusedError,
} from '../application/errors/order-cancellation.errors';

import { SOURCE_FULFILLMENT_STATUS_SERVICE_TOKEN } from '../application/interfaces/source-fulfillment-status.service.interface';

describe('OrdersController', () => {
  let controller: OrdersController;
  let sourceAmendment: { reconcile: jest.Mock; accept: jest.Mock };
  let parcelClosureNotifier: { notifyParcelClosed: jest.Mock; relayRecordedClose: jest.Mock };
  let paymentWritebackMock: { retry: jest.Mock; markHandled: jest.Mock };
  let orderRefundsMock: { getRefundSummariesForOrders: jest.Mock };
  let listOpenReturnOrderIds: jest.Mock;
  let findOrderIdsNeedingAttention: jest.Mock;
  let getOutboundByOrderIds: jest.Mock;
  let repository: jest.Mocked<OrderRecordRepositoryPort>;
  let orderRecordService: jest.Mocked<IOrderRecordService>;
  let retryService: jest.Mocked<IOrderDestinationRetryService>;
  let invoiceService: jest.Mocked<IInvoiceService>;
  let fulfillmentRouting: jest.Mocked<IFulfillmentRoutingService>;
  let deliveryRider: jest.Mocked<IDeliveryRiderService>;
  let holdService: jest.Mocked<IOrderHoldService>;
  let provisioningResume: jest.Mocked<IOrderProvisioningResumeService>;
  let routingRetry: { retryRouting: jest.Mock; rerouteHeldOrdersForVariant: jest.Mock };
  const mockSendToPacking = { send: jest.fn() };
  let salesDocumentView: jest.Mocked<ISalesDocumentViewService>;
  let testFixtureService: jest.Mocked<IOrderTestFixtureService>;
  let fulfillmentWork: jest.Mocked<IFulfillmentWorkQueryService>;
  let mockBundleProducts: { getVariantsByIds: jest.Mock; getProductsByIds: jest.Mock };
  let mockBundleDefinitions: { findCurrentByVariantIds: jest.Mock };
  let mockBundleMapping: { getInternalId: jest.Mock };
  let orderChanges: jest.Mocked<IOrderChangeService>;
  let orderCancellation: jest.Mocked<IOrderCancellationService>;

  const mockOrder = new OrderRecord(
    'ol_order_001',
    'ol_customer_001',
    'conn-source-001',
    'event-001',
    { externalOrderId: 'EXT-123', items: [] },
    [
      {
        destinationConnectionId: 'conn-dest-001',
        status: 'synced',
        syncedAt: new Date('2026-04-01T12:00:00Z'),
        externalOrderId: 'PS-456',
        externalOrderNumber: '000456',
      },
    ],
    'ready',
    new Date('2026-04-01T00:00:00Z'),
    new Date('2026-04-01T12:00:00Z')
  );

  /**
   * `OrderRecord`'s constructor is a long positional list; overriding one
   * trailing field (like `buyerTaxId`, #3180) by re-listing every argument
   * before it is exactly the fragility this helper avoids. `Object.create` on
   * the real prototype keeps `buyerTaxIdState` (and every other getter) intact
   * on the result — the `sales-document-view.service.spec.ts` precedent.
   */
  function orderRecordWith(overrides: Partial<OrderRecord>): OrderRecord {
    return Object.assign(Object.create(OrderRecord.prototype) as OrderRecord, mockOrder, overrides);
  }

  const fulfillmentWorkQuery = {
    listBuyerNoteAcknowledgements: jest.fn().mockResolvedValue([]),
  };

  beforeEach(async () => {
    getOutboundByOrderIds = jest.fn().mockResolvedValue(new Map());
    fulfillmentWorkQuery.listBuyerNoteAcknowledgements.mockResolvedValue([]);
    const mockRepository: jest.Mocked<OrderRecordRepositoryPort> = {
      findById: jest.fn(),
      findByIds: jest.fn(),
      findInternalIdsByOrderNumber: jest.fn(),
      findActivityByConnection: jest.fn(),
      findEarliestOrderDateByConnection: jest.fn(),
      countOrdersByRoutingCountrySince: jest.fn(),
      findSalesDocumentOrderCheckPage: jest.fn(),
      countSalesDocumentOrderCheck: jest.fn(),
      getDeliveryCountryFacts: jest.fn(),
      listObservedSourcePaymentMethods: jest.fn(),
      listPaymentMethodFillCandidates: jest.fn(),
      fillUnknownPaymentMethod: jest.fn(),
      upsert: jest.fn(),
      upsertWithLineItems: jest.fn(),
      updateSyncStatus: jest.fn(),
      findMany: jest.fn(),
      findManyRows: jest.fn(),
      countMany: jest.fn(),
      countByHealth: jest.fn(),
      countByDisplayStatus: jest.fn().mockResolvedValue({ todo: 0, hold: 0, bad: 0, sent: 0, done: 0, off: 0 }),
      getFailedSyncValueSummary: jest.fn(),
      countBySla: jest.fn(),
      countPipeline: jest.fn(),
      countByLifecyclePhase: jest.fn(),
      updateFulfillmentState: jest.fn(),
      updateItemResolutionFailure: jest.fn(),
      markCancelled: jest.fn(),
      updateSalesDocumentBlock: jest.fn(),
      updateFulfillmentBlock: jest.fn(),
      updateDestinationRoutingBlock: jest.fn(),
      listOrderIdsByFulfillmentBlockReasons: jest.fn(),
      listOrderIdsHeldForVariant: jest.fn(),
      updateFulfillmentRoutingSkipReason: jest.fn(),
      updateOmsAttention: jest.fn(),
      countOrdersWithOmsAttention: jest.fn(),
      claimFxIntentIfAbsent: jest.fn(),
      stampFxIfAbsent: jest.fn(),
      markFxTerminal: jest.fn(),
      findUnstampedFxOrderIds: jest.fn(),
      listDistinctNativeCurrencies: jest.fn(),
      countStampedByReportingCurrency: jest.fn(),
      markPacked: jest.fn(),
      markBuyerNoteRead: jest.fn(),
      setGiftOrder: jest.fn(),
      countEarlierOrdersForCustomer: jest.fn(),
      clearPacked: jest.fn(),
      applyOrderEdit: jest.fn(),
      recordAmendment: jest.fn(),
      getDailyOrderAggregates: jest.fn(),
      getHourlyOrderAggregates: jest.fn(),
      getMedianOrderValue: jest.fn(),
      patchSnapshotTaxRates: jest.fn(),
      getNetMedianOrderValue: jest.fn(),
      findDispatchDeadlineCandidates: jest.fn(),
      findCurrencyMismatchOrders: jest.fn(),
      findCurrencyMismatchOrdersByConnection: jest.fn(),
      findNetExcludedOrderCandidatesPage: jest.fn(),
      findProductMatchingErrorOrders: jest.fn(),
      findCurrencyMismatchOrderRefsAfter: jest.fn(),
      clearFxStampForRestatement: jest.fn(),
      countRemainingCurrencyMismatch: jest.fn(),
      stampPreRolloutEraForTesting: jest.fn(),
      findSearchTextReindexPage: jest.fn(),
      rewriteSearchText: jest.fn(),
      countBuyerDataRetentionCandidates: jest.fn(),
      countVisibleOrdersForBuyerData: jest.fn(),
      findBuyerDataRetentionSamples: jest.fn(),
      hideOrdersForBuyerDataRetention: jest.fn(),
      findErasableOrdersForBuyerDataRetention: jest.fn(),
      erasePersonalDataForRetention: jest.fn(),
      findCustomerIdsWithoutPersonalDataOrders: jest.fn(),
      findBuyerDataRetentionCandidates: jest.fn(),
      redactBuyerData: jest.fn(),
      isBuyerDataRedacted: jest.fn().mockResolvedValue(false),
      claimShippedNotification: jest.fn(),
      enterDelivered: jest.fn().mockResolvedValue(false),
      freezeLineExpansion: jest.fn(),
      countOpenOrdersByBundleVersion: jest.fn(),
      findHeldByReasonCode: jest.fn(),
      findAwaitingShop: jest.fn(),
      listConnectionsAwaitingShop: jest.fn(),
      markSentToChosenShop: jest.fn(),
      wasSentToChosenShop: jest.fn(),
      claimPaymentWriteback: jest.fn().mockResolvedValue(true),
      recordPaymentWriteback: jest.fn().mockResolvedValue(undefined),
      markPaymentWritebackHandled: jest.fn().mockResolvedValue(0),
      recordShippingNotice: jest.fn().mockResolvedValue(undefined),
      recordParcelLink: jest.fn().mockResolvedValue(undefined),
      countOrdersMatchingSearchSince: jest.fn(),
      getBuyerDataAgeHistogram: jest.fn(),
      findDisplayStatuses: jest.fn(),
      setUnreadBuyerMessages: jest.fn(),
    };

    const mockOrderRecordService = {
      markPacked: jest.fn(),
      markBuyerNoteRead: jest.fn(),
      setGiftOrder: jest.fn(),
      clearPacked: jest.fn(),
      applyOrderEdit: jest.fn(),
      recordAmendment: jest.fn(),
      getOrderPipelineSummary: jest.fn(),
    } as unknown as jest.Mocked<IOrderRecordService>;

    const mockRetryService: jest.Mocked<IOrderDestinationRetryService> = {
      retry: jest.fn(),
    };

    const mockInvoiceService: jest.Mocked<IInvoiceService> = {
      getInvoiceById: jest.fn(),
      getLatestInvoiceForOrder: jest.fn(),
      listRecentByConnectionId: jest.fn(),
      // #2374 — the correction-proposal read.
      getLatestIssuedInvoiceForOrder: jest.fn().mockResolvedValue(null),
      getInFlightIssuance: jest.fn().mockResolvedValue(null),
      findBlockingInvoiceForOrder: jest.fn().mockResolvedValue(null),
      listInvoiceConnectionIdsForOrder: jest.fn().mockResolvedValue([]),
      getLatestInvoicesForOrders: jest.fn().mockResolvedValue([]),
      listInvoicesForOrders: jest.fn().mockResolvedValue([]),
      issueInvoice: jest.fn(),
      getInvoice: jest.fn(),
      issueCorrection: jest.fn(),
      listInvoices: jest.fn(),
      applyRegulatoryClearance: jest.fn(),
      listInvoicesKeyset: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
    };

    const mockFulfillmentRouting: jest.Mocked<IFulfillmentRoutingService> = {
      getRules: jest.fn(),
      getRulesOf: jest.fn(),
      getCandidateProcessors: jest.fn(),
      getParcelLink: jest.fn(),
      replaceRules: jest.fn(),
      resolve: jest.fn(),
      resolveBatch: jest.fn().mockResolvedValue([]),
    };

    const mockSourceFulfillment = { read: jest.fn() };
    const mockDeliveryRider: jest.Mocked<IDeliveryRiderService> = {
      // Default: no actionable hint. Batch mirrors the input length so the
      // controller's positional zip stays aligned.
      resolve: jest.fn().mockResolvedValue({ rider: 'none' }),
      resolveBatch: jest
        .fn()
        .mockImplementation((inputs: unknown[]) =>
          Promise.resolve(inputs.map(() => ({ rider: 'none' })))
        ),
    };

    // #2349 — the order-detail read projects still-open shortfall episodes.
    // Default: none, so every pre-existing expectation is unaffected.
    const mockReservationShortfalls = {
      detectShortfalls: jest.fn(),
      listOpenForOrder: jest.fn().mockResolvedValue([]),
    };
    const mockHoldService = {
      place: jest.fn(),
      release: jest.fn(),
      getOpenHold: jest.fn(),
      listHolds: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<IOrderHoldService>;

    const mockRoutingRetry = { retryRouting: jest.fn(), rerouteHeldOrdersForVariant: jest.fn() };
    const mockProvisioningResume = {
      resume: jest.fn().mockResolvedValue({
        status: 'enqueued',
        jobId: 'job-1',
        jobType: 'marketplace.order.sync',
      }),
    } as unknown as jest.Mocked<IOrderProvisioningResumeService>;
    const mockSalesDocumentView: jest.Mocked<ISalesDocumentViewService> = {
      getForOrders: jest.fn().mockResolvedValue(new Map()),
      getForOrder: jest.fn().mockResolvedValue(null),
      getReceiptHandoverArtefact: jest.fn().mockResolvedValue(null),
      checkOrders: jest.fn(),
      listSalesDocuments: jest.fn().mockResolvedValue({
        items: [],
        nextCursor: { invoice: null, fiscal: null },
      }),
    };
    const mockTestFixtureService: jest.Mocked<IOrderTestFixtureService> = {
      markPreRolloutEraForTesting: jest.fn().mockResolvedValue(true),
      assertTestFixturesAllowed: jest.fn(),
    };

    mockBundleProducts = {
      getVariantsByIds: jest.fn().mockResolvedValue([]),
      getProductsByIds: jest.fn().mockResolvedValue([]),
    };
    mockBundleDefinitions = { findCurrentByVariantIds: jest.fn().mockResolvedValue([]) };
    mockBundleMapping = { getInternalId: jest.fn().mockResolvedValue(null) };

    listOpenReturnOrderIds = jest.fn().mockResolvedValue([]);
    findOrderIdsNeedingAttention = jest.fn().mockResolvedValue([]);
    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        { provide: PRODUCTS_SERVICE_TOKEN, useValue: mockBundleProducts },
        { provide: IDENTIFIER_MAPPING_SERVICE_TOKEN, useValue: mockBundleMapping },
        { provide: BUNDLE_DEFINITION_SERVICE_TOKEN, useValue: mockBundleDefinitions },
        {
          provide: ORDER_RECORD_REPOSITORY_TOKEN,
          useValue: mockRepository,
        },
        {
          provide: ORDER_RECORD_SERVICE_TOKEN,
          useValue: mockOrderRecordService,
        },
        {
          provide: ORDER_DESTINATION_RETRY_SERVICE_TOKEN,
          useValue: mockRetryService,
        },
        {
          provide: INVOICE_SERVICE_TOKEN,
          useValue: mockInvoiceService,
        },
        {
          provide: FULFILLMENT_ROUTING_SERVICE_TOKEN,
          useValue: mockFulfillmentRouting,
        },
        {
          provide: BUYER_BLOCKLIST_SERVICE_TOKEN,
          useValue: { findByIds: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: ORDER_HOLD_SERVICE_TOKEN,
          useValue: mockHoldService,
        },
        {
          provide: ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
          useValue: mockProvisioningResume,
        },
        {
          provide: ORDER_ROUTING_RETRY_SERVICE_TOKEN,
          useValue: mockRoutingRetry,
        },
        {
          provide: SEND_ORDER_TO_PACKING_SERVICE_TOKEN,
          useValue: mockSendToPacking,
        },
        {
          provide: DELIVERY_RIDER_SERVICE_TOKEN,
          useValue: mockDeliveryRider,
        },
        {
          provide: SOURCE_FULFILLMENT_STATUS_SERVICE_TOKEN,
          useValue: mockSourceFulfillment,
        },
        {
          provide: RESERVATION_SHORTFALL_SERVICE_TOKEN,
          useValue: mockReservationShortfalls,
        },
        {
          provide: SALES_DOCUMENT_VIEW_SERVICE_TOKEN,
          useValue: mockSalesDocumentView,
        },
        {
          provide: ORDER_TEST_FIXTURE_SERVICE_TOKEN,
          useValue: mockTestFixtureService,
        },
        // #3528 / #2998 / #3532 — the three read seams the list and detail
        // routes gained on this branch. Neutral defaults: no tracking match,
        // no open returns, no tags — so every pre-existing expectation holds.
        {
          provide: SHIPMENT_QUERY_SERVICE_TOKEN,
          useValue: {
            list: jest.fn().mockResolvedValue({ items: [], total: 0 }),
            getOutboundByOrderIds,
          },
        },
        {
          provide: FULFILLMENT_WORK_QUERY_SERVICE_TOKEN,
          useValue: {
            summarizeWorkForOrders: jest.fn().mockResolvedValue(new Map()),
            ...fulfillmentWorkQuery,
          },
        },
        {
          provide: PROMOTION_APPLICATION_LOG_TOKEN,
          useValue: { findOrderIdsNeedingAttention },
        },
        {
          provide: RETURNS_SERVICE_TOKEN,
          useValue: {
            getOpenReturnSummariesForOrders: jest.fn().mockResolvedValue(new Map()),
            listOpenReturnOrderIds: listOpenReturnOrderIds,
          },
        },
        {
          provide: ORDER_TAG_SERVICE_TOKEN,
          useValue: {
            getForOrders: jest.fn().mockResolvedValue(new Map()),
            listForOrder: jest.fn().mockResolvedValue([]),
          },
        },
        // #3540 - no open amendment unless a test says so.
        {
          provide: ORDER_CHANGE_SERVICE_TOKEN,
          useValue: {
            findOrderIdsWithOpenAmendment: jest.fn().mockResolvedValue(new Set<string>()),
            listOperatorChangesByOrder: jest.fn().mockResolvedValue([]),
          },
        },
        {
          provide: ORDER_CANCELLATION_SERVICE_TOKEN,
          useValue: { cancelOrder: jest.fn(), confirmChange: jest.fn() },
        },
        {
          provide: ORDER_EDIT_SERVICE_TOKEN,
          useValue: { getEditsView: jest.fn().mockResolvedValue(null) },
        },
        {
          provide: ORDER_SOURCE_AMENDMENT_EFFECTS_SERVICE_TOKEN,
          useValue: { reconcile: jest.fn(), accept: jest.fn() },
        },
        {
          provide: FULFILLMENT_PARCEL_CLOSURE_NOTIFIER_TOKEN,
          useValue: { notifyParcelClosed: jest.fn(), relayRecordedClose: jest.fn() },
        },
        {
          provide: PAYMENT_WRITEBACK_SERVICE_TOKEN,
          useValue: {
            retry: jest.fn().mockResolvedValue(1),
            markHandled: jest.fn().mockResolvedValue(1),
          },
        },
        {
          provide: ORDER_REFUND_SERVICE_TOKEN,
          useValue: { getRefundSummariesForOrders: jest.fn().mockResolvedValue(new Map()) },
        },
      ],
    }).compile();

    controller = module.get<OrdersController>(OrdersController);
    paymentWritebackMock = module.get(PAYMENT_WRITEBACK_SERVICE_TOKEN);
    orderRefundsMock = module.get(ORDER_REFUND_SERVICE_TOKEN);
    repository = module.get(ORDER_RECORD_REPOSITORY_TOKEN);
    orderRecordService = module.get(ORDER_RECORD_SERVICE_TOKEN);
    retryService = module.get(ORDER_DESTINATION_RETRY_SERVICE_TOKEN);
    invoiceService = module.get(INVOICE_SERVICE_TOKEN);
    fulfillmentRouting = module.get(FULFILLMENT_ROUTING_SERVICE_TOKEN);
    deliveryRider = module.get(DELIVERY_RIDER_SERVICE_TOKEN);
    holdService = module.get(ORDER_HOLD_SERVICE_TOKEN);
    provisioningResume = module.get(ORDER_PROVISIONING_RESUME_SERVICE_TOKEN);
    routingRetry = module.get(ORDER_ROUTING_RETRY_SERVICE_TOKEN);
    salesDocumentView = module.get(SALES_DOCUMENT_VIEW_SERVICE_TOKEN);
    testFixtureService = module.get(ORDER_TEST_FIXTURE_SERVICE_TOKEN);
    fulfillmentWork = module.get(FULFILLMENT_WORK_QUERY_SERVICE_TOKEN);
    orderChanges = module.get(ORDER_CHANGE_SERVICE_TOKEN);
    orderCancellation = module.get(ORDER_CANCELLATION_SERVICE_TOKEN);
    sourceAmendment = module.get(ORDER_SOURCE_AMENDMENT_EFFECTS_SERVICE_TOKEN);
    parcelClosureNotifier = module.get(FULFILLMENT_PARCEL_CLOSURE_NOTIFIER_TOKEN);
  });

  describe('source change actions (#3961)', () => {
    const result = {
      outcome: 'held' as const,
      cause: 'box-holds-more' as const,
      lines: [{ orderLineId: 'li_1', from: 2, to: 1 }],
    };
    const answer = { outcome: result.outcome, cause: result.cause, lines: result.lines };

    beforeEach(() => {
      // The shared mock predates any route reading a single record by id.
      orderRecordService.getOrderRecord = jest.fn();
    });

    it('should run the same comparison ingestion runs on "Check again"', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue({} as never);
      sourceAmendment.reconcile.mockResolvedValue({ ...result, closedParcels: [] });

      await expect(controller.recheckSourceChange('ol_order_1')).resolves.toEqual(answer);
      expect(sourceAmendment.reconcile).toHaveBeenCalledWith({ internalOrderId: 'ol_order_1' });
      expect(parcelClosureNotifier.relayRecordedClose).not.toHaveBeenCalled();
    });

    it('should relay at once a box the applied change closed', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue({} as never);
      sourceAmendment.reconcile.mockResolvedValue({
        ...result,
        outcome: 'applied',
        cause: null,
        closedParcels: [{ workId: 'w1', closedAt: new Date() }],
      });

      await controller.recheckSourceChange('ol_order_1');

      expect(parcelClosureNotifier.relayRecordedClose).toHaveBeenCalledWith('w1');
    });

    it('should accept on behalf of the session user, never a body field', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue({} as never);
      sourceAmendment.accept.mockResolvedValue({
        ...result,
        outcome: 'accepted',
        cause: null,
        closedParcels: [],
      });

      await controller.acceptSourceChange('ol_order_1', { id: 'user-1' } as never);

      expect(sourceAmendment.accept).toHaveBeenCalledWith({
        internalOrderId: 'ol_order_1',
        actorUserId: 'user-1',
      });
    });

    it('should answer 404 for an unknown order without touching the order', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(null);

      await expect(controller.recheckSourceChange('missing')).rejects.toThrow(NotFoundException);
      expect(sourceAmendment.reconcile).not.toHaveBeenCalled();
    });
  });

  describe('listOrders', () => {
    it('should return paginated order records', async () => {
      repository.findMany.mockResolvedValue({ items: [mockOrder], total: 1 });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(result.limit).toBe(20);
      expect(result.offset).toBe(0);
      expect(result.items[0].internalOrderId).toBe('ol_order_001');
      expect(result.items[0].syncStatus).toHaveLength(1);
      expect(result.items[0].syncStatus[0].status).toBe('synced');
      expect(result.items[0].syncStatus[0].externalOrderId).toBe('PS-456');
    });

    describe('handledInOpenLinker (#3482)', () => {
      it('should read the packing stage once for the whole page and attach it per order', async () => {
        const other = orderRecordWith({ internalOrderId: 'ol_order_002' });
        repository.findMany.mockResolvedValue({ items: [mockOrder, other], total: 2 });
        fulfillmentWork.summarizeWorkForOrders.mockResolvedValue(
          new Map([
            [
              'ol_order_001',
              {
                stage: 'packing' as const,
                workCount: 1,
                assignment: 'single' as const,
                assignedToUserId: null,
              },
            ],
          ])
        );

        const result = await controller.listOrders({ limit: 20, offset: 0 });

        expect(fulfillmentWork.summarizeWorkForOrders).toHaveBeenCalledTimes(1);
        expect(fulfillmentWork.summarizeWorkForOrders).toHaveBeenCalledWith([
          'ol_order_001',
          'ol_order_002',
        ]);
        expect(result.items[0].handledInOpenLinker).toEqual({
          stage: 'packing',
          workCount: 1,
          assignment: 'single',
          assignedToUserId: null,
        });
        // Absent means "no live work found", never a "not routed" claim.
        expect(result.items[1].handledInOpenLinker).toBeUndefined();
      });

      it('should not fail the list, and should claim nothing, when the read throws', async () => {
        repository.findMany.mockResolvedValue({ items: [mockOrder], total: 1 });
        fulfillmentWork.summarizeWorkForOrders.mockRejectedValue(new Error('db down'));

        const result = await controller.listOrders({ limit: 20, offset: 0 });

        expect(result.items).toHaveLength(1);
        expect(result.items[0].handledInOpenLinker).toBeUndefined();
      });

      it('should skip the read entirely when the page is empty', async () => {
        repository.findMany.mockResolvedValue({ items: [], total: 0 });

        await controller.listOrders({ limit: 20, offset: 0 });

        expect(fulfillmentWork.summarizeWorkForOrders).not.toHaveBeenCalled();
      });
    });

    it('should forward ?waitingInOpenLinker and ?onPackBench to the repository filters (#3482)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({
        limit: 20,
        offset: 0,
        waitingInOpenLinker: true,
        onPackBench: false,
      });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ waitingInOpenLinker: true, onPackBench: false }),
        expect.anything()
      );
    });

    it('should pass filters to repository', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({
        sourceConnectionId: 'conn-001',
        syncStatus: 'failed',
        customerId: 'cust-001',
        createdFrom: '2026-01-01T00:00:00Z',
        createdTo: '2026-12-31T23:59:59Z',
        limit: 10,
        offset: 5,
      });

      expect(repository.findMany).toHaveBeenCalledWith(
        {
          sourceConnectionId: 'conn-001',
          syncStatus: 'failed',
          customerId: 'cust-001',
          createdFrom: new Date('2026-01-01T00:00:00Z'),
          createdTo: new Date('2026-12-31T23:59:59Z'),
        },
        { limit: 10, offset: 5 }
      );
    });

    it('passes the sort key and direction through to the repository (#944)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({ sort: 'total', dir: 'desc', limit: 20, offset: 0 });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ sort: 'total', dir: 'desc' }),
        { limit: 20, offset: 0 }
      );
    });

    it('should return empty list when no orders match', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items).toHaveLength(0);
      expect(result.total).toBe(0);
    });

    it('should serialize dates as ISO strings', async () => {
      repository.findMany.mockResolvedValue({ items: [mockOrder], total: 1 });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items[0].createdAt).toBe('2026-04-01T00:00:00.000Z');
      expect(result.items[0].updatedAt).toBe('2026-04-01T12:00:00.000Z');
      expect(result.items[0].syncStatus[0].syncedAt).toBe('2026-04-01T12:00:00.000Z');
    });

    it('should handle sync status with undefined optional fields', async () => {
      const orderWithMinimalSync = new OrderRecord(
        'ol_order_002',
        null,
        'conn-source-001',
        null,
        {},
        [{ destinationConnectionId: 'conn-dest-001', status: 'pending' }],
        'ready',
        new Date('2026-04-01T00:00:00Z'),
        new Date('2026-04-01T00:00:00Z')
      );
      repository.findMany.mockResolvedValue({ items: [orderWithMinimalSync], total: 1 });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items[0].syncStatus[0].syncedAt).toBeNull();
      expect(result.items[0].syncStatus[0].externalOrderId).toBeNull();
      expect(result.items[0].syncStatus[0].error).toBeNull();
    });

    it('maps syncAttempts to ISO timestamps and nullable fields', async () => {
      const orderWithAttempts = new OrderRecord(
        'ol_order_003',
        null,
        'conn-source-001',
        null,
        {},
        [{ destinationConnectionId: 'conn-dest-001', status: 'synced' }],
        'ready',
        new Date('2026-04-01T00:00:00Z'),
        new Date('2026-04-01T01:00:00Z'),
        [
          {
            destinationConnectionId: 'conn-dest-001',
            status: 'failed',
            attemptedAt: new Date('2026-04-01T00:30:00Z'),
            error: 'PL not active',
          },
          {
            destinationConnectionId: 'conn-dest-001',
            status: 'synced',
            attemptedAt: new Date('2026-04-01T01:00:00Z'),
            externalOrderId: 'PS-456',
          },
        ]
      );
      repository.findMany.mockResolvedValue({ items: [orderWithAttempts], total: 1 });

      const result = await controller.listOrders({ limit: 20, offset: 0 }, { id: 'u-2', role: 'operator' } as unknown as AuthenticatedUser);

      expect(result.items[0].syncAttempts).toHaveLength(2);
      expect(result.items[0].syncAttempts[0]).toEqual({
        destinationConnectionId: 'conn-dest-001',
        status: 'failed',
        attemptedAt: '2026-04-01T00:30:00.000Z',
        error: 'PL not active',
        externalOrderId: null,
        externalOrderNumber: null,
      });
      expect(result.items[0].syncAttempts[1].externalOrderId).toBe('PS-456');
      expect(result.items[0].syncAttempts[1].error).toBeNull();
    });

    it('exposes an empty syncAttempts array when none exist', async () => {
      repository.findMany.mockResolvedValue({ items: [mockOrder], total: 1 });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items[0].syncAttempts).toEqual([]);
    });

    it('should pass the health filter through to the repository (#929)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({ health: 'needs_attention', limit: 20, offset: 0 });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ health: 'needs_attention' }),
        { limit: 20, offset: 0 }
      );
    });

    // #2441 review I-1 / S-4 — `?cancelled=` and `?phase=` read the same
    // `cancelledAt IS NOT NULL` fact, so a contradictory pair can never match a row.
    it('should reject ?phase=cancelled combined with ?cancelled=false with a 400 (#2441)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await expect(
        controller.listOrders({ phase: 'cancelled', cancelled: false, limit: 20, offset: 0 })
      ).rejects.toThrow(BadRequestException);
      expect(repository.findMany).not.toHaveBeenCalled();
    });

    it('should reject ?cancelled=true combined with a non-cancelled phase with a 400 (#2441)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await expect(
        controller.listOrders({ phase: 'ready', cancelled: true, limit: 20, offset: 0 })
      ).rejects.toThrow(BadRequestException);
      expect(repository.findMany).not.toHaveBeenCalled();
    });

    it('should pass a compatible ?phase= / ?cancelled= pair straight through (#2441)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({ phase: 'ready', cancelled: false, limit: 20, offset: 0 });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ lifecyclePhase: 'ready', cancelled: false }),
        { limit: 20, offset: 0 }
      );
    });

    // #2441 review S-4 — `cancelled=true` was never exercised; the `IS NOT NULL`
    // branch of the repository's ternary was dead in test.
    it('should pass ?cancelled=true through to the repository on its own (#2441)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({ cancelled: true, limit: 20, offset: 0 });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ cancelled: true }),
        { limit: 20, offset: 0 }
      );
    });

    it('should apply ?phase= alongside pagination without disturbing it (#2441)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({ phase: 'in_transit', limit: 50, offset: 100 });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ lifecyclePhase: 'in_transit' }),
        { limit: 50, offset: 100 }
      );
    });

    it('should map ?attention= onto the omsAttention repository axis (#2353)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({ attention: true, limit: 20, offset: 0 });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ omsAttention: true }),
        { limit: 20, offset: 0 }
      );
    });

    it('should forward attention=false as a predicate rather than dropping it (#2353)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({ attention: false, limit: 20, offset: 0 });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ omsAttention: false }),
        { limit: 20, offset: 0 }
      );
    });

    it('should not filter on the OMS axis when ?attention= is omitted (#2353)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({ limit: 20, offset: 0 });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ omsAttention: undefined }),
        { limit: 20, offset: 0 }
      );
    });

    it('should map ?withGift= onto the repository, forwarding false as a predicate (#3940)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({ withGift: true, limit: 20, offset: 0 });
      await controller.listOrders({ withGift: false, limit: 20, offset: 0 });
      await controller.listOrders({ limit: 20, offset: 0 });

      expect(repository.findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ withGift: true }),
        {
          limit: 20,
          offset: 0,
        }
      );
      expect(repository.findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ withGift: false }),
        {
          limit: 20,
          offset: 0,
        }
      );
      expect(repository.findMany).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({ withGift: undefined }),
        {
          limit: 20,
          offset: 0,
        }
      );
    });

    it('should pass the dispatch-SLA sort and dueBefore filter through to the repository (#927)', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({
        sort: 'dispatchBy',
        dueBefore: '2026-06-01T12:00:00Z',
        limit: 20,
        offset: 0,
      });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          sort: 'dispatchBy',
          dueBefore: new Date('2026-06-01T12:00:00Z'),
        }),
        { limit: 20, offset: 0 }
      );
    });

    it('should serialize dispatchByAt as an ISO string, or null when absent (#927)', async () => {
      const orderWithDeadline = new OrderRecord(
        'ol_order_sla',
        null,
        'conn-source-001',
        null,
        {},
        [],
        'ready',
        new Date('2026-04-01T00:00:00Z'),
        new Date('2026-04-01T00:00:00Z'),
        [],
        new Date('2026-04-02T16:00:00Z')
      );
      repository.findMany.mockResolvedValue({ items: [orderWithDeadline, mockOrder], total: 2 });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items[0].dispatchByAt).toBe('2026-04-02T16:00:00.000Z');
      expect(result.items[1].dispatchByAt).toBeNull();
    });

    it('should serialize cancelledAt as an ISO string, or null when absent (#1984)', async () => {
      const cancelledOrder = new OrderRecord(
        'ol_order_cancelled',
        null,
        'conn-source-001',
        null,
        {},
        [],
        'ready',
        new Date('2026-04-01T00:00:00Z'),
        new Date('2026-04-01T00:00:00Z'),
        [],
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        new Date('2026-08-05T09:30:00Z')
      );
      repository.findMany.mockResolvedValue({ items: [cancelledOrder, mockOrder], total: 2 });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items[0].cancelledAt).toBe('2026-08-05T09:30:00.000Z');
      expect(result.items[1].cancelledAt).toBeNull();
    });

    it('should derive dispatchByEstimated from the snapshot dispatch window (#1776)', async () => {
      const estimatedOrder = new OrderRecord(
        'ol_order_est',
        null,
        'conn-source-001',
        null,
        {
          dispatchTime: {
            from: '2026-04-01T00:00:00Z',
            to: '2026-04-03T00:00:00Z',
            estimated: true,
          },
        },
        [],
        'ready',
        new Date('2026-04-01T00:00:00Z'),
        new Date('2026-04-01T00:00:00Z'),
        [],
        new Date('2026-04-03T00:00:00Z')
      );
      repository.findMany.mockResolvedValue({ items: [estimatedOrder, mockOrder], total: 2 });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      // Erli-style estimated window → true; authoritative/absent window → false.
      expect(result.items[0].dispatchByEstimated).toBe(true);
      expect(result.items[1].dispatchByEstimated).toBe(false);
    });

    it('should attach a batched deliveryResolution only to orders with a source delivery method (#1791)', async () => {
      const orderWithMethod = new OrderRecord(
        'ol_order_shipped',
        null,
        'conn-source-001',
        null,
        { shipping: { methodId: 'courier-standard' } },
        [],
        'ready',
        new Date('2026-04-01T00:00:00Z'),
        new Date('2026-04-01T00:00:00Z')
      );
      repository.findMany.mockResolvedValue({ items: [orderWithMethod, mockOrder], total: 2 });
      fulfillmentRouting.resolveBatch.mockResolvedValue([
        {
          processorKind: 'ol_managed_carrier',
          processorConnectionId: 'conn-inpost',
          source: 'rule',
          processorAvailable: true,
          parcelProfile: null,
          providerServiceId: null,
        },
      ]);

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(fulfillmentRouting.resolveBatch).toHaveBeenCalledWith([
        {
          sourceConnectionId: 'conn-source-001',
          sourceDeliveryMethodId: 'courier-standard',
          deliveryKind: 'courier',
        },
      ]);
      expect(result.items[0].deliveryResolution).toEqual({
        source: 'rule',
        processorKind: 'ol_managed_carrier',
        processorConnectionId: 'conn-inpost',
        processorAvailable: true,
        parcelProfile: null,
      });
      expect(result.items[1].deliveryResolution).toBeUndefined();
    });

    it('should skip resolveBatch entirely when no order in the page has a delivery method (#1791)', async () => {
      repository.findMany.mockResolvedValue({ items: [mockOrder], total: 1 });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(fulfillmentRouting.resolveBatch).not.toHaveBeenCalled();
      expect(result.items[0].deliveryResolution).toBeUndefined();
    });

    it('should attach a batched deliveryRider next to deliveryResolution, threading the routing source (#1792)', async () => {
      const orderWithMethod = new OrderRecord(
        'ol_order_rider',
        null,
        'conn-source-001',
        null,
        { shipping: { methodId: 'ai-inpost-1', methodName: 'Allegro Paczkomat InPost' } },
        [],
        'ready',
        new Date('2026-04-01T00:00:00Z'),
        new Date('2026-04-01T00:00:00Z')
      );
      repository.findMany.mockResolvedValue({ items: [orderWithMethod, mockOrder], total: 2 });
      fulfillmentRouting.resolveBatch.mockResolvedValue([
        {
          processorKind: 'omp_fulfilled',
          processorConnectionId: null,
          source: 'default',
          processorAvailable: true,
          parcelProfile: null,
          providerServiceId: null,
        },
      ]);
      deliveryRider.resolveBatch.mockResolvedValue([
        { rider: 'unmapped', candidateCarrier: { platformType: 'inpost', displayName: 'InPost' } },
      ]);

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(deliveryRider.resolveBatch).toHaveBeenCalledWith([
        {
          sourceConnectionId: 'conn-source-001',
          sourceDeliveryMethod: { name: 'Allegro Paczkomat InPost', typeId: 'ai-inpost-1' },
          resolutionSource: 'default',
          routedProcessorDisabled: false,
        },
      ]);
      expect(result.items[0].deliveryRider).toEqual({
        rider: 'unmapped',
        candidateCarrier: { platformType: 'inpost', displayName: 'InPost' },
      });
      // Typed source-method projection (#1791/#1792) for the #1794 deep link.
      expect(result.items[0].sourceDeliveryMethodId).toBe('ai-inpost-1');
      expect(result.items[0].sourceDeliveryMethodName).toBe('Allegro Paczkomat InPost');
      // No method on mockOrder → no rider attached; method fields null.
      expect(result.items[1].deliveryRider).toBeUndefined();
      expect(result.items[1].sourceDeliveryMethodId).toBeNull();
      expect(result.items[1].sourceDeliveryMethodName).toBeNull();
    });

    it('should omit candidateCarrier from the rider DTO when the rider is "none" (#1792)', async () => {
      const orderWithMethod = new OrderRecord(
        'ol_order_rider_none',
        null,
        'conn-source-001',
        null,
        { shipping: { methodId: 'courier-1', methodName: 'Kurier standardowy' } },
        [],
        'ready',
        new Date('2026-04-01T00:00:00Z'),
        new Date('2026-04-01T00:00:00Z')
      );
      repository.findMany.mockResolvedValue({ items: [orderWithMethod], total: 1 });
      fulfillmentRouting.resolveBatch.mockResolvedValue([
        {
          processorKind: 'omp_fulfilled',
          processorConnectionId: null,
          source: 'default',
          processorAvailable: true,
          parcelProfile: null,
          providerServiceId: null,
        },
      ]);
      deliveryRider.resolveBatch.mockResolvedValue([{ rider: 'none' }]);

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items[0].deliveryRider).toEqual({ rider: 'none' });
      expect(result.items[0].deliveryRider).not.toHaveProperty('candidateCarrier');
    });
  });

  describe('displayStatus and parcel (#4662)', () => {
    const viewer = { id: 'u-1', role: 'viewer' } as unknown as AuthenticatedUser;
    const operator = { id: 'u-2', role: 'operator' } as unknown as AuthenticatedUser;
    const refused = {
      id: 'ol_shipment_1',
      orderId: 'ol_order_001',
      status: 'failed',
      direction: 'outbound',
      providerCode: 'api.http-422',
      errorMessage: 'receiver.phone: invalid',
      trackingNumber: null,
      carrier: 'inpost',
      dispatchedAt: null,
      supersededAt: null,
      labelReason: null,
      replacesShipmentId: null,
      createdAt: new Date('2026-04-01T12:00:00Z'),
    } as unknown as Shipment;

    it('should read the shipments of a page once and carry the parcel that speaks', async () => {
      const second = orderRecordWith({ internalOrderId: 'ol_order_002' });
      repository.findMany.mockResolvedValue({ items: [mockOrder, second], total: 2 });
      getOutboundByOrderIds.mockResolvedValue(new Map([['ol_order_001', [refused]]]));

      const { items } = await controller.listOrders({}, operator);

      expect(getOutboundByOrderIds).toHaveBeenCalledTimes(1);
      expect(items[0].displayStatus).toEqual({ kind: 'bad', reason: 'label-refused-recipient' });
      expect(items[0].parcel).toMatchObject({
        shipmentId: 'ol_shipment_1',
        errorMessage: 'receiver.phone: invalid',
      });
      expect(items[1].displayStatus).toEqual({ kind: 'todo', reason: 'no-label' });
      expect(items[1].parcel).toBeNull();
    });

    it('should leave parcel out when the shipments could not be read', async () => {
      const labelled = orderRecordWith({ fulfillmentState: 'dispatched' });
      repository.findMany.mockResolvedValue({ items: [labelled], total: 1 });
      getOutboundByOrderIds.mockRejectedValue(new Error('down'));

      const { items } = await controller.listOrders({}, operator);

      expect(items[0]).not.toHaveProperty('parcel');
      expect(items[0].displayStatus).toEqual({ kind: 'sent', reason: 'parcel-unread' });
    });

    it.each([viewer, undefined])(
      'should not send the carrier text or the sync error to a reader (%#)',
      async (user) => {
        const failed = orderRecordWith({
          syncStatus: [
            { destinationConnectionId: 'conn-dest-001', status: 'failed', error: 'SQL at 10.0.0.1' },
          ],
        });
        repository.findMany.mockResolvedValue({ items: [failed], total: 1 });
        repository.findById.mockResolvedValue(failed);
        getOutboundByOrderIds.mockResolvedValue(new Map([['ol_order_001', [refused]]]));

        const list = await controller.listOrders({}, user);
        const detail = await controller.getOrder('ol_order_001', user);

        for (const body of [JSON.stringify(list), JSON.stringify(detail)]) {
          expect(body).not.toContain('receiver.phone');
          expect(body).not.toContain('10.0.0.1');
          expect(body).toContain('label-refused-recipient');
        }
      }
    );
  });

  describe('refundState (#4100)', () => {
    const refunded = orderRecordWith({
      internalOrderId: 'ol_order_001',
      totalAmount: 100,
      currency: 'PLN',
    });
    const summaries = (
      amount: string
    ): Map<string, { count: number; totalAmount: string; currency: string }> =>
      new Map([['ol_order_001', { count: 1, totalAmount: amount, currency: 'PLN' }]]);

    it('should carry a partial refundState on a list row from one batched read', async () => {
      repository.findMany.mockResolvedValue({ items: [refunded], total: 1 });
      orderRefundsMock.getRefundSummariesForOrders.mockResolvedValue(summaries('40.00'));

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(orderRefundsMock.getRefundSummariesForOrders).toHaveBeenCalledTimes(1);
      expect(orderRefundsMock.getRefundSummariesForOrders).toHaveBeenCalledWith(['ol_order_001']);
      expect(result.items[0].refundState).toEqual({
        state: 'partial',
        refundedAmount: '40.00',
        currency: 'PLN',
      });
    });

    it('should carry a full refundState on the detail read', async () => {
      repository.findById.mockResolvedValue(refunded);
      orderRefundsMock.getRefundSummariesForOrders.mockResolvedValue(summaries('100.00'));

      const result = await controller.getOrder('ol_order_001');

      expect(result.refundState).toEqual({
        state: 'full',
        refundedAmount: '100.00',
        currency: 'PLN',
      });
    });

    it('should leave refundState absent on both reads when nothing was refunded', async () => {
      repository.findMany.mockResolvedValue({ items: [refunded], total: 1 });
      repository.findById.mockResolvedValue(refunded);

      const list = await controller.listOrders({ limit: 20, offset: 0 });
      const detail = await controller.getOrder('ol_order_001');

      expect(list.items[0].refundState).toBeUndefined();
      expect(detail.refundState).toBeUndefined();
    });

    it('should not fail the list and should claim nothing when the refund read throws', async () => {
      repository.findMany.mockResolvedValue({ items: [refunded], total: 1 });
      orderRefundsMock.getRefundSummariesForOrders.mockRejectedValue(new Error('db down'));

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].refundState).toBeUndefined();
    });
  });

  describe('statusSummary', () => {
    it('should return per-health-bucket counts from the repository (#929)', async () => {
      repository.countByHealth.mockResolvedValue({
        total: 11,
        sourceDeleted: 0,
        awaitingMapping: 0,
        needsAttention: 1,
        synced: 1,
        awaitingDispatch: 9,
        salesDocumentBlocked: 0,
        taxRateConflict: 0,
        salesDocumentBlockedOldestAt: null,
        salesDocumentIssuedOnRequest: 0,
        omsAttention: 0,
        paymentNotSent: 0,
        destinationRoutingBlocked: 0,
        waitingInOpenLinker: 0,
        waitingInOpenLinkerOldestAt: null,
        onPackBench: 0,
        openReturn: 0,
        hasBuyerNote: 0,
        hasUnreadBuyerMessages: 0,
        withGift: 0,
        withBundle: 0,
        giftNotAdded: 0,
        giftShopRejected: 0,
        dueWithin24h: 0,
        bySource: {},
        byHoldReason: {},
        attention: { lateToShip: 0, stuck: 0, toHandle: 0 },
      });

      const result = await controller.statusSummary({});

      expect(result.total).toBe(11);
      expect(result.needsAttention).toBe(1);
      expect(result.awaitingDispatch).toBe(9);
    });

    it('should report the waiting and pack-bench counts with the oldest wait as ISO (#3482)', async () => {
      repository.countByHealth.mockResolvedValue({
        total: 5,
        sourceDeleted: 0,
        awaitingMapping: 0,
        needsAttention: 0,
        synced: 1,
        awaitingDispatch: 4,
        salesDocumentBlocked: 0,
        taxRateConflict: 0,
        salesDocumentBlockedOldestAt: null,
        salesDocumentIssuedOnRequest: 0,
        omsAttention: 0,
        paymentNotSent: 0,
        destinationRoutingBlocked: 0,
        waitingInOpenLinker: 3,
        waitingInOpenLinkerOldestAt: new Date('2026-10-23T07:00:00Z'),
        onPackBench: 14,
        openReturn: 0,
        hasBuyerNote: 0,
        hasUnreadBuyerMessages: 0,
        withGift: 0,
        withBundle: 0,
        giftNotAdded: 0,
        giftShopRejected: 0,
        dueWithin24h: 0,
        bySource: {},
        byHoldReason: {},
        attention: { lateToShip: 0, stuck: 0, toHandle: 0 },
      });

      const result = await controller.statusSummary({});

      expect(result.waitingInOpenLinker).toBe(3);
      expect(result.waitingInOpenLinkerOldestAt).toBe('2026-10-23T07:00:00.000Z');
      expect(result.onPackBench).toBe(14);
    });

    it('should forward only the scope subset (source/date) to the repository (#929)', async () => {
      repository.countByHealth.mockResolvedValue({
        total: 0,
        sourceDeleted: 0,
        awaitingMapping: 0,
        needsAttention: 0,
        synced: 0,
        awaitingDispatch: 0,
        salesDocumentBlocked: 0,
        taxRateConflict: 0,
        salesDocumentBlockedOldestAt: null,
        salesDocumentIssuedOnRequest: 0,
        omsAttention: 0,
        paymentNotSent: 0,
        destinationRoutingBlocked: 0,
        waitingInOpenLinker: 0,
        waitingInOpenLinkerOldestAt: null,
        onPackBench: 0,
        openReturn: 0,
        hasBuyerNote: 0,
        hasUnreadBuyerMessages: 0,
        withGift: 0,
        withBundle: 0,
        giftNotAdded: 0,
        giftShopRejected: 0,
        dueWithin24h: 0,
        bySource: {},
        byHoldReason: {},
        attention: { lateToShip: 0, stuck: 0, toHandle: 0 },
      });

      await controller.statusSummary({
        sourceConnectionId: 'conn-001',
        createdFrom: '2026-01-01T00:00:00Z',
      });

      expect(repository.countByHealth).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceConnectionId: 'conn-001',
          createdFrom: new Date('2026-01-01T00:00:00Z'),
        })
      );
    });

    it('should scope the summary to hidden orders when asked (#4289)', async () => {
      repository.countByHealth.mockResolvedValue({
        total: 0,
        sourceDeleted: 0,
        awaitingMapping: 0,
        needsAttention: 0,
        synced: 0,
        awaitingDispatch: 0,
        salesDocumentBlocked: 0,
        salesDocumentBlockedOldestAt: null,
        waitingInOpenLinker: 0,
        waitingInOpenLinkerOldestAt: null,
        taxRateConflict: 0,
        omsAttention: 0,
        reservationShortfalls: 0,
        openReturn: 0,
        giftNotAdded: 0,
        giftShopRejected: 0,
        dueWithin24h: 0,
        bySource: {},
        byHoldReason: {},
        attention: { lateToShip: 0, stuck: 0, toHandle: 0 },
      } as never);

      await controller.statusSummary({ hidden: true });

      expect(repository.countByHealth).toHaveBeenCalledWith(
        expect.objectContaining({ hidden: true })
      );
    });

    it('should pass the open-return id list to the repository and report the new counts (#4025)', async () => {
      listOpenReturnOrderIds.mockResolvedValue(['ol_order_a', 'ol_order_b']);
      repository.countByHealth.mockResolvedValue({
        total: 4,
        sourceDeleted: 0,
        awaitingMapping: 0,
        needsAttention: 0,
        synced: 1,
        awaitingDispatch: 3,
        salesDocumentBlocked: 0,
        taxRateConflict: 0,
        salesDocumentBlockedOldestAt: null,
        salesDocumentIssuedOnRequest: 0,
        omsAttention: 0,
        paymentNotSent: 0,
        destinationRoutingBlocked: 0,
        waitingInOpenLinker: 0,
        waitingInOpenLinkerOldestAt: null,
        onPackBench: 0,
        openReturn: 2,
        hasBuyerNote: 1,
        hasUnreadBuyerMessages: 0,
        withGift: 0,
        withBundle: 0,
        giftNotAdded: 0,
        giftShopRejected: 0,
        dueWithin24h: 3,
        bySource: { 'conn-001': 4 },
        byHoldReason: { 'fraud-review': 2 },
        attention: { lateToShip: 3, stuck: 0, toHandle: 2 },
      });

      const result = await controller.statusSummary({});

      expect(repository.countByHealth).toHaveBeenCalledWith(
        expect.objectContaining({ openReturnOrderIds: ['ol_order_a', 'ol_order_b'] })
      );
      expect(result.openReturn).toBe(2);
      expect(result.bySource).toEqual({ 'conn-001': 4 });
      expect(result.attention).toEqual({ lateToShip: 3, stuck: 0, toHandle: 2 });
    });

    it('should omit the open-return counts, not report 0, when the returns read fails (#4025)', async () => {
      listOpenReturnOrderIds.mockRejectedValue(new Error('returns down'));
      repository.countByHealth.mockResolvedValue({
        total: 0,
        sourceDeleted: 0,
        awaitingMapping: 0,
        needsAttention: 0,
        synced: 0,
        awaitingDispatch: 0,
        salesDocumentBlocked: 0,
        taxRateConflict: 0,
        salesDocumentBlockedOldestAt: null,
        salesDocumentIssuedOnRequest: 0,
        omsAttention: 0,
        paymentNotSent: 0,
        destinationRoutingBlocked: 0,
        waitingInOpenLinker: 0,
        waitingInOpenLinkerOldestAt: null,
        onPackBench: 0,
        openReturn: 0,
        hasBuyerNote: 0,
        hasUnreadBuyerMessages: 0,
        withGift: 0,
        withBundle: 0,
        giftNotAdded: 0,
        giftShopRejected: 0,
        dueWithin24h: 0,
        bySource: {},
        byHoldReason: {},
        attention: { lateToShip: 0, stuck: 0, toHandle: 0 },
      });

      const result = await controller.statusSummary({});

      expect(repository.countByHealth).toHaveBeenCalledWith(
        expect.objectContaining({ openReturnOrderIds: [] })
      );
      // Both counts built on the id list are unknown, so they are absent rather
      // than a 0 the operator would read as "no open returns".
      expect(result).not.toHaveProperty('openReturn');
      expect(result.attention).toEqual({ lateToShip: 0, stuck: 0 });
      expect(result.hasBuyerNote).toBe(0);
    });
  });

  describe('pipelineSummary (#4552)', () => {
    const summary = {
      new: 3,
      toPack: 2,
      packed: 1,
      shipped: 4,
      delivered: 5,
      failed: 1,
      dueToday: 2,
    };

    it('should pass the parsed window to the service and return its counts', async () => {
      orderRecordService.getOrderPipelineSummary.mockResolvedValue(summary);

      const result = await controller.pipelineSummary({
        from: '2026-08-12T22:00:00.000Z',
        to: '2026-08-13T22:00:00.000Z',
      });

      expect(result).toEqual(summary);
      expect(orderRecordService.getOrderPipelineSummary).toHaveBeenCalledWith({
        from: new Date('2026-08-12T22:00:00.000Z'),
        to: new Date('2026-08-13T22:00:00.000Z'),
      });
    });

    it('should leave both bounds to the service default when absent', async () => {
      orderRecordService.getOrderPipelineSummary.mockResolvedValue(summary);

      await controller.pipelineSummary({});

      expect(orderRecordService.getOrderPipelineSummary).toHaveBeenCalledWith({
        from: undefined,
        to: undefined,
      });
    });

    it('should refuse a window whose end is not after its start', async () => {
      await expect(
        controller.pipelineSummary({
          from: '2026-08-13T00:00:00.000Z',
          to: '2026-08-13T00:00:00.000Z',
        })
      ).rejects.toMatchObject({ status: 400, response: { code: 'ORDER_PIPELINE_RANGE_INVALID' } });
      expect(orderRecordService.getOrderPipelineSummary).not.toHaveBeenCalled();
    });

    it('should refuse a window wider than 7 days with ORDER_PIPELINE_RANGE_TOO_WIDE', async () => {
      await expect(
        controller.pipelineSummary({
          from: '2026-08-01T00:00:00.000Z',
          to: '2026-08-08T00:00:01.000Z',
        })
      ).rejects.toMatchObject({
        status: 400,
        response: { code: 'ORDER_PIPELINE_RANGE_TOO_WIDE', params: { maxDays: 7 } },
      });
      expect(orderRecordService.getOrderPipelineSummary).not.toHaveBeenCalled();
    });

    it('should accept a window of exactly 7 days', async () => {
      orderRecordService.getOrderPipelineSummary.mockResolvedValue(summary);

      await controller.pipelineSummary({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-08T00:00:00.000Z',
      });

      expect(orderRecordService.getOrderPipelineSummary).toHaveBeenCalled();
    });
  });

  describe('getOrder', () => {
    it('should list the bundle line components and flag an older composition (#3624)', async () => {
      const withBundle = Object.create(mockOrder, {
        bundleLines: {
          value: [
            {
              lineId: 'L1',
              bundleVariantId: 'v-set',
              version: 1,
              components: [
                { lineId: 'L1~c:v-a', variantId: 'v-a', productId: 'p-a', quantity: 2, perUnit: 2 },
                {
                  lineId: 'L1~c:v-b',
                  variantId: 'v-b',
                  productId: 'p-b',
                  quantity: 1,
                  perUnit: 1,
                  giftSlot: true,
                },
              ],
            },
          ],
        },
      }) as OrderRecord;
      repository.findById.mockResolvedValue(withBundle);
      mockBundleDefinitions.findCurrentByVariantIds.mockResolvedValue([
        { variantId: 'v-set', version: 2, components: [] },
      ]);
      mockBundleProducts.getVariantsByIds.mockResolvedValue([
        { id: 'v-a', productId: 'p-a', sku: 'A-1' },
        { id: 'v-b', productId: 'p-b', sku: 'B-1' },
      ]);
      mockBundleProducts.getProductsByIds.mockResolvedValue([
        { id: 'p-a', name: 'Kubek' },
        { id: 'p-b', name: 'Lyzeczka' },
      ]);

      const result = await controller.getOrder('ol_order_001');

      expect(result.bundleLines).toHaveLength(1);
      expect(result.bundleLines?.[0].olderComposition).toBe(true);
      expect(
        result.bundleLines?.[0].components.map((c) => [c.name, c.quantity, c.giftSlot])
      ).toEqual([
        ['Kubek', 2, undefined],
        ['Lyzeczka', 1, true],
      ]);
    });

    it('should name the product a held multipack offer maps to (#3624)', async () => {
      const held = Object.create(mockOrder, {
        recordStatus: { value: 'awaiting_mapping' },
        mappingFailureReason: {
          value: 'multipack without a bundle [multipack-without-bundle]: line sells 3 units',
        },
        rawMultipackLines: {
          value: [
            {
              itemId: 'L1',
              name: 'Kawa 3 opakowania',
              packQuantity: 3,
              productRef: { type: 'offer', externalId: 'OFFER-1' },
            },
          ],
        },
      }) as OrderRecord;
      repository.findById.mockResolvedValue(held);
      mockBundleMapping.getInternalId.mockResolvedValue('v-coffee');
      mockBundleProducts.getVariantsByIds.mockResolvedValue([
        { id: 'v-coffee', productId: 'p-coffee', sku: 'KAW-250-ETI' },
      ]);
      mockBundleProducts.getProductsByIds.mockResolvedValue([{ id: 'p-coffee', name: 'Kawa' }]);

      const result = await controller.getOrder('ol_order_001');

      expect(result.multipackHold).toEqual({
        lineId: 'L1',
        packQuantity: 3,
        lineName: 'Kawa 3 opakowania',
        variantId: 'v-coffee',
        productName: 'Kawa',
        sku: 'KAW-250-ETI',
      });
    });

    it('should surface every held multipack line, not only the first (#3520)', async () => {
      const held = Object.create(mockOrder, {
        recordStatus: { value: 'awaiting_mapping' },
        mappingFailureReason: {
          value: 'multipack without a bundle [multipack-without-bundle]: lines sell several units',
        },
        rawMultipackLines: {
          value: [
            {
              itemId: 'L1',
              name: 'A',
              packQuantity: 2,
              productRef: { type: 'offer', externalId: 'O1' },
            },
            {
              itemId: 'L2',
              name: 'B',
              packQuantity: 3,
              productRef: { type: 'offer', externalId: 'O2' },
            },
          ],
        },
      }) as OrderRecord;
      repository.findById.mockResolvedValue(held);
      mockBundleMapping.getInternalId.mockResolvedValue(null);

      const result = await controller.getOrder('ol_order_001');

      expect(result.multipackHolds?.map((h) => h.lineId)).toEqual(['L1', 'L2']);
      expect(result.multipackHold?.lineId).toBe('L1');
    });

    it('should leave bundleLines off an order without bundles (#3624)', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      const result = await controller.getOrder('ol_order_001');
      expect(result.bundleLines).toBeUndefined();
    });

    it('should return order record when found', async () => {
      repository.findById.mockResolvedValue(mockOrder);

      const result = await controller.getOrder('ol_order_001');

      expect(result.internalOrderId).toBe('ol_order_001');
      expect(result.customerId).toBe('ol_customer_001');
      expect(result.sourceConnectionId).toBe('conn-source-001');
      expect(result.orderSnapshot).toEqual({ externalOrderId: 'EXT-123', items: [] });
    });

    it('should carry the same handledInOpenLinker projection as the list row (#3482)', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      fulfillmentWork.summarizeWorkForOrders.mockResolvedValue(
        new Map([
          [
            'ol_order_001',
            {
              stage: 'packed' as const,
              workCount: 2,
              assignment: 'single' as const,
              assignedToUserId: null,
            },
          ],
        ])
      );

      const result = await controller.getOrder('ol_order_001');

      expect(result.handledInOpenLinker).toEqual({
        stage: 'packed',
        workCount: 2,
        assignment: 'single',
        assignedToUserId: null,
      });
    });

    it('should throw NotFoundException when order not found', async () => {
      repository.findById.mockResolvedValue(null);

      await expect(controller.getOrder('ol_order_999')).rejects.toThrow(NotFoundException);
    });

    it('should merge a neutral invoice projection into the snapshot when a record exists (#1224)', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      invoiceService.getLatestInvoiceForOrder.mockResolvedValue(
        new InvoiceRecord(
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
          new Date('2026-04-01T12:00:00Z')
        )
      );

      const result = await controller.getOrder('ol_order_001');

      expect(result.orderSnapshot.invoice).toEqual({
        invoiceId: 'rec-inv-1',
        documentType: 'invoice',
        status: 'issued',
        regulatoryStatus: 'accepted',
        clearanceReference: '5265877635-20250826-0100001AF629-AF',
        confirmationDocumentAvailable: true,
        // #2100 — the domain's own `blocksIssuanceElsewhere`, projected verbatim so
        // the FE suppresses a sales-document block on exactly the records the
        // backend gate refuses to write one for.
        blocksIssuanceElsewhere: true,
        // Tri-state, projected verbatim: `null` is "this provider does not
        // report catalogue linkage", which the fixture's record is.
        unlinkedCatalogueLines: null,
        // Four-state, projected verbatim, and `null` is the honest answer for
        // this fixture: the provider has no warehouse and was never asked. The
        // NUMBER is legitimately absent on three of the four outcomes, which is
        // why nothing downstream tests its nullability - only `'not-released'`
        // is a claim. See `warehouseReleaseBadge`.
        warehouseReleaseOutcome: null,
        warehouseReleaseNumber: null,
      });
    });

    it('should set confirmationDocumentAvailable false when the invoice is not yet cleared (#1224)', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      invoiceService.getLatestInvoiceForOrder.mockResolvedValue(
        new InvoiceRecord(
          'rec-inv-2',
          'conn-ksef-1',
          'ol_order_001',
          'ksef',
          'invoice',
          'issued',
          'SESSION:INVOICE',
          null,
          'submitted',
          null,
          null,
          null,
          new Date('2026-04-01T12:00:00Z'),
          null,
          new Date('2026-04-01T12:00:00Z'),
          new Date('2026-04-01T12:00:00Z')
        )
      );

      const result = await controller.getOrder('ol_order_001');

      expect(result.orderSnapshot.invoice).toMatchObject({
        invoiceId: 'rec-inv-2',
        regulatoryStatus: 'submitted',
        confirmationDocumentAvailable: false,
      });
    });

    it('should leave the snapshot untouched when no invoice record exists', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      invoiceService.getLatestInvoiceForOrder.mockResolvedValue(null);

      const result = await controller.getOrder('ol_order_001');

      expect(result.orderSnapshot).toEqual({ externalOrderId: 'EXT-123', items: [] });
    });

    it('should attach deliveryResolution when the order carries a source delivery method (#1791)', async () => {
      const orderWithMethod = new OrderRecord(
        'ol_order_shipped',
        null,
        'conn-source-001',
        null,
        { shipping: { methodId: 'courier-standard' } },
        [],
        'ready',
        new Date('2026-04-01T00:00:00Z'),
        new Date('2026-04-01T00:00:00Z')
      );
      repository.findById.mockResolvedValue(orderWithMethod);
      fulfillmentRouting.resolve.mockResolvedValue({
        processorKind: 'omp_fulfilled',
        processorConnectionId: null,
        source: 'default',
        processorAvailable: true,
        parcelProfile: null,
        providerServiceId: null,
      });

      const result = await controller.getOrder('ol_order_shipped');

      expect(fulfillmentRouting.resolve).toHaveBeenCalledWith({
        sourceConnectionId: 'conn-source-001',
        sourceDeliveryMethodId: 'courier-standard',
        deliveryKind: 'courier',
      });
      expect(result.deliveryResolution).toEqual({
        source: 'default',
        processorKind: 'omp_fulfilled',
        processorConnectionId: null,
        processorAvailable: true,
        parcelProfile: null,
      });
    });

    it('should leave deliveryResolution absent when the order carries no delivery method (#1791)', async () => {
      repository.findById.mockResolvedValue(mockOrder);

      const result = await controller.getOrder('ol_order_001');

      expect(fulfillmentRouting.resolve).not.toHaveBeenCalled();
      expect(result.deliveryResolution).toBeUndefined();
    });

    it('should attach the delivery rider on detail, built from the routing source + snapshot method (#1792)', async () => {
      const orderWithMethod = new OrderRecord(
        'ol_order_rider_detail',
        null,
        'conn-source-001',
        null,
        { shipping: { methodId: 'dpd-1', methodName: 'Kurier DPD' } },
        [],
        'ready',
        new Date('2026-04-01T00:00:00Z'),
        new Date('2026-04-01T00:00:00Z')
      );
      repository.findById.mockResolvedValue(orderWithMethod);
      fulfillmentRouting.resolve.mockResolvedValue({
        processorKind: 'omp_fulfilled',
        processorConnectionId: null,
        source: 'default',
        processorAvailable: true,
        parcelProfile: null,
        providerServiceId: null,
      });
      deliveryRider.resolve.mockResolvedValue({
        rider: 'not-connected',
        candidateCarrier: { platformType: 'dpd', displayName: 'DPD' },
      });

      const result = await controller.getOrder('ol_order_rider_detail');

      expect(deliveryRider.resolve).toHaveBeenCalledWith({
        sourceConnectionId: 'conn-source-001',
        sourceDeliveryMethod: { name: 'Kurier DPD', typeId: 'dpd-1' },
        resolutionSource: 'default',
        routedProcessorDisabled: false,
      });
      expect(result.deliveryRider).toEqual({
        rider: 'not-connected',
        candidateCarrier: { platformType: 'dpd', displayName: 'DPD' },
      });
    });

    it('should not compute a rider when the order carries no delivery method (#1792)', async () => {
      repository.findById.mockResolvedValue(mockOrder);

      const result = await controller.getOrder('ol_order_001');

      expect(deliveryRider.resolve).not.toHaveBeenCalled();
      expect(result.deliveryRider).toBeUndefined();
    });
  });

  describe('retryDestination', () => {
    const internalOrderId = 'ol_order_001';
    const connectionId = '0aa1c2e0-1234-4abc-8def-0123456789ab';

    it('should return job id and types on success (202)', async () => {
      retryService.retry.mockResolvedValue({
        jobId: 'job-new',
        jobType: 'marketplace.order.sync',
      });

      const result = await controller.retryDestination(internalOrderId, connectionId);

      expect(result).toEqual({
        internalOrderId,
        destinationConnectionId: connectionId,
        jobId: 'job-new',
        jobType: 'marketplace.order.sync',
      });
      expect(retryService.retry).toHaveBeenCalledWith({
        internalOrderId,
        destinationConnectionId: connectionId,
      });
    });

    it('should map OrderRecordNotFoundException to NotFoundException (404)', async () => {
      retryService.retry.mockRejectedValue(new OrderRecordNotFoundException(internalOrderId));

      await expect(
        controller.retryDestination(internalOrderId, connectionId)
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should map OrderDestinationNotFoundException to NotFoundException (404)', async () => {
      retryService.retry.mockRejectedValue(
        new OrderDestinationNotFoundException(internalOrderId, connectionId)
      );

      await expect(
        controller.retryDestination(internalOrderId, connectionId)
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should map OrderDestinationNotRetryableException to ConflictException (409)', async () => {
      retryService.retry.mockRejectedValue(
        new OrderDestinationNotRetryableException(internalOrderId, connectionId, 'synced')
      );

      await expect(
        controller.retryDestination(internalOrderId, connectionId)
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('should map MissingSourceExternalIdException to InternalServerErrorException (500)', async () => {
      retryService.retry.mockRejectedValue(
        new MissingSourceExternalIdException(internalOrderId, 'conn-source-001')
      );

      await expect(
        controller.retryDestination(internalOrderId, connectionId)
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    });
  });
  describe('packed (#2287)', () => {
    const actor = {
      id: 'user-op-001',
      email: 'op@example.com',
      role: 'operator',
    } as unknown as Parameters<typeof controller.markPacked>[1];

    const packedOrder = new OrderRecord(
      'ol_order_001',
      'ol_customer_001',
      'conn-source-001',
      'event-001',
      { externalOrderId: 'EXT-123', items: [] },
      [],
      'ready',
      new Date('2026-04-01T00:00:00Z'),
      new Date('2026-04-01T12:00:00Z'),
      [],
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      new Date('2026-04-02T09:30:00Z'),
      'user-op-001'
    );

    it('should pass the acting user id when marking packed', async () => {
      orderRecordService.markPacked.mockResolvedValue(packedOrder);

      const result = await controller.markPacked('ol_order_001', actor);

      expect(orderRecordService.markPacked).toHaveBeenCalledWith('ol_order_001', 'user-op-001');
      expect(result.packedAt).toBe('2026-04-02T09:30:00.000Z');
      expect(result.packedByUserId).toBe('user-op-001');
    });

    it('should project null packed fields for an unpacked order', async () => {
      orderRecordService.clearPacked.mockResolvedValue(mockOrder);

      const result = await controller.clearPacked('ol_order_001');

      expect(orderRecordService.clearPacked).toHaveBeenCalledWith('ol_order_001');
      expect(result.packedAt).toBeNull();
      expect(result.packedByUserId).toBeNull();
    });

    it('should map OrderRecordNotFoundException to NotFoundException when marking', async () => {
      orderRecordService.markPacked.mockRejectedValue(
        new OrderRecordNotFoundException('ol_order_missing')
      );

      await expect(controller.markPacked('ol_order_missing', actor)).rejects.toBeInstanceOf(
        NotFoundException
      );
    });

    it('should map OrderRecordNotFoundException to NotFoundException when clearing', async () => {
      orderRecordService.clearPacked.mockRejectedValue(
        new OrderRecordNotFoundException('ol_order_missing')
      );

      await expect(controller.clearPacked('ol_order_missing')).rejects.toBeInstanceOf(
        NotFoundException
      );
    });
  });
  describe('order holds (#2341)', () => {
    const USER = { id: 'user-1', username: 'op', role: 'admin' } as never;

    const heldAt = new Date('2026-08-20T10:00:00.000Z');
    const openHold = {
      id: 'hold-1',
      internalOrderId: 'ol_order_001',
      reason: 'operator',
      note: 'waiting on buyer',
      placedByUserId: 'user-1',
      placedByService: null,
      placedAt: heldAt,
      releasedAt: null,
      releasedByUserId: null,
      releaseNote: null,
      blocklistHits: [],
      createdAt: heldAt,
      updatedAt: heldAt,
    } as unknown as OrderHold;

    const releasedHold = {
      ...openHold,
      releasedAt: new Date('2026-08-21T10:00:00.000Z'),
      releasedByUserId: 'user-1',
    } as unknown as OrderHold;

    describe('placeHold', () => {
      it('should place a hold and project it when the order exists', async () => {
        repository.findById.mockResolvedValue(mockOrder);
        holdService.place.mockResolvedValue({
          hold: openHold,
          fact: { type: 'held', internalOrderId: 'ol_order_001', reason: 'operator' },
        } as never);

        const result = await controller.placeHold(
          'ol_order_001',
          { reason: 'operator', note: 'waiting on buyer' },
          USER
        );

        expect(result.hold.id).toBe('hold-1');
        expect(result.hold.placedAt).toBe('2026-08-20T10:00:00.000Z');
        expect(result.hold.releasedAt).toBeNull();
      });

      it('should stamp the acting user from the session, never the body', async () => {
        repository.findById.mockResolvedValue(mockOrder);
        holdService.place.mockResolvedValue({
          hold: openHold,
          fact: { type: 'held', internalOrderId: 'ol_order_001', reason: 'operator' },
        } as never);

        await controller.placeHold('ol_order_001', { reason: 'operator' }, USER);

        expect(holdService.place).toHaveBeenCalledWith(
          expect.objectContaining({ placedBy: { kind: 'user', userId: 'user-1' } })
        );
      });

      it('should throw NotFoundException when the order does not exist', async () => {
        repository.findById.mockResolvedValue(null);

        await expect(
          controller.placeHold('ol_order_missing', { reason: 'operator' }, USER)
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(holdService.place).not.toHaveBeenCalled();
      });

      it('should answer 409 with a distinguishable code when the order is already held', async () => {
        repository.findById.mockResolvedValue(mockOrder);
        holdService.place.mockRejectedValue(new OrderAlreadyOnHoldError('ol_order_001', 'hold-1'));

        await expect(
          controller.placeHold('ol_order_001', { reason: 'operator' }, USER)
        ).rejects.toMatchObject({
          response: expect.objectContaining({ error: 'ORDER_ALREADY_ON_HOLD' }),
        });
      });
    });

    describe('releaseHold', () => {
      beforeEach(() => {
        holdService.listHolds.mockResolvedValue([openHold]);
        holdService.release.mockResolvedValue({
          hold: releasedHold,
          fact: { type: 'released', internalOrderId: 'ol_order_001', reason: 'operator' },
        } as never);
      });

      it('should release the hold and report the provisioning resume', async () => {
        const result = await controller.releaseHold('ol_order_001', 'hold-1', {}, USER);

        expect(result.hold.releasedAt).toBe('2026-08-21T10:00:00.000Z');
        expect(result.provisioningResume).toEqual({
          status: 'enqueued',
          jobId: 'job-1',
          reason: null,
        });
        expect(provisioningResume.resume).toHaveBeenCalledWith('ol_order_001');
      });

      it('should 404 without attempting the release when the hold belongs to another order', async () => {
        holdService.listHolds.mockResolvedValue([]);

        await expect(
          controller.releaseHold('ol_order_001', 'hold-of-another-order', {}, USER)
        ).rejects.toBeInstanceOf(NotFoundException);
        // The refusal path must perform no side effect.
        expect(holdService.release).not.toHaveBeenCalled();
      });

      it('should answer 409 with a distinguishable code when the hold is already released', async () => {
        holdService.release.mockRejectedValue(
          new HoldAlreadyReleasedError('hold-1', new Date('2026-08-21T10:00:00.000Z'))
        );

        await expect(
          controller.releaseHold('ol_order_001', 'hold-1', {}, USER)
        ).rejects.toMatchObject({
          response: expect.objectContaining({ error: 'HOLD_ALREADY_RELEASED' }),
        });
      });

      it('should answer 400 when a note is required and missing', async () => {
        holdService.release.mockRejectedValue(
          new HoldReleaseNoteRequiredError('hold-1', 'automation')
        );

        await expect(
          controller.releaseHold('ol_order_001', 'hold-1', {}, USER)
        ).rejects.toBeInstanceOf(BadRequestException);
      });

      it('should still succeed, reporting the failure code, when the resume enqueue fails', async () => {
        provisioningResume.resume.mockResolvedValue({
          status: 'failed',
          reason: 'enqueue-failed',
        });

        const result = await controller.releaseHold('ol_order_001', 'hold-1', {}, USER);

        expect(result.hold.releasedAt).not.toBeNull();
        expect(result.provisioningResume).toEqual({
          status: 'failed',
          jobId: null,
          reason: 'enqueue-failed',
        });
      });

      it('should not fail the release when the resume service itself throws', async () => {
        provisioningResume.resume.mockRejectedValue(new Error('unmodelled'));

        const result = await controller.releaseHold('ol_order_001', 'hold-1', {}, USER);

        expect(result.hold.releasedAt).not.toBeNull();
        expect(result.provisioningResume.status).toBe('failed');
      });
    });

    describe('detail projection', () => {
      it('should attach holdHistory and derive activeHold from the same read', async () => {
        repository.findById.mockResolvedValue(mockOrder);
        holdService.listHolds.mockResolvedValue([openHold, releasedHold]);

        const dto = await controller.getOrder('ol_order_001');

        expect(dto.holdHistory).toHaveLength(2);
        expect(dto.activeHold?.id).toBe('hold-1');
        expect(holdService.listHolds).toHaveBeenCalledTimes(1);
      });

      it('should report activeHold as null when every hold is released', async () => {
        repository.findById.mockResolvedValue(mockOrder);
        holdService.listHolds.mockResolvedValue([releasedHold]);

        const dto = await controller.getOrder('ol_order_001');

        expect(dto.activeHold).toBeNull();
        expect(dto.holdHistory).toHaveLength(1);
      });

      it('should not resolve holds per row on the list read', async () => {
        repository.findMany.mockResolvedValue({ items: [mockOrder], total: 1 });
        holdService.listHolds.mockClear();

        await controller.listOrders({ limit: 20, offset: 0 });

        expect(holdService.listHolds).not.toHaveBeenCalled();
      });
    });
  });

  describe('sales-document projection (#2517, ADR-065)', () => {
    function view(overrides: Partial<SalesDocumentView> = {}): SalesDocumentView {
      return {
        orderId: 'ol_order_001',
        documentKind: null,
        document: null,
        blockReason: null,
        unresolvedReason: null,
        blockDetail: null,
        blockParams: null,
        otherRecords: [],
        matchedRule: null,
        afterIssueAttention: null,
        ...overrides,
      };
    }

    const identity = {
      recordId: 'inv-1',
      connectionId: 'conn-invoicing',
      providerType: 'ksef',
      documentNumber: 'FA/2026/08/0144',
      createdAt: '2026-08-01T08:00:00.000Z',
      completedAt: '2026-08-01T09:00:00.000Z',
      inFlightUntil: null,
    };

    it('should return an invoice on both axes, including an authority answer', async () => {
      salesDocumentView.getForOrder.mockResolvedValue(
        view({
          documentKind: 'invoice',
          document: {
            kind: 'invoice',
            documentType: 'VAT',
            status: 'issued',
            failureMode: null,
            failureCode: null,
            failureReason: null,
            regulatoryStatus: 'rejected',
            clearanceReference: null,
            identity,
          },
        })
      );

      const result = await controller.getOrderSalesDocument('ol_order_001');

      expect(result.documentKind).toBe('invoice');
      expect(result.document).toEqual({
        kind: 'invoice',
        documentType: 'VAT',
        status: 'issued',
        failureMode: null,
        failureCode: null,
        failureReason: null,
        // Issued AND rejected by the authority - the state a single flattened
        // enum could not express, and the one a resend acts on.
        regulatoryStatus: 'rejected',
        clearanceReference: null,
        identity,
      });
    });

    it('should return a fiscal receipt with no authority axis at all', async () => {
      salesDocumentView.getForOrder.mockResolvedValue(
        view({
          documentKind: 'fiscal-receipt',
          document: {
            kind: 'fiscal-receipt',
            status: 'registered',
            failureMode: null,
            failureReason: null,
            artefactCount: 0,
            artefacts: [],
            identity: { ...identity, recordId: 'fis-1', documentNumber: 'DOC/1' },
          },
        })
      );

      const result = await controller.getOrderSalesDocument('ol_order_001');

      expect(result.document?.kind).toBe('fiscal-receipt');
      expect(result.document && 'regulatoryStatus' in result.document).toBe(false);
      expect(result.document && 'clearanceReference' in result.document).toBe(false);
    });

    it('should return the persisted reasons verbatim for a held order', async () => {
      salesDocumentView.getForOrder.mockResolvedValue(
        view({
          documentKind: 'invoice',
          blockReason: 'missing-tax-rate',
          blockDetail: '2 lines carry no tax rate',
          blockParams: null,
        })
      );

      const result = await controller.getOrderSalesDocument('ol_order_001');

      expect(result.blockReason).toBe('missing-tax-rate');
      expect(result.blockDetail).toBe('2 lines carry no tax rate');
      expect(result.document).toBeNull();
      // Routing DID decide; the order is held, not unconfigured.
      expect(result.documentKind).toBe('invoice');
    });

    it('should carry the routing trace for a single order, and omit it when the view has none (#4489)', async () => {
      salesDocumentView.getForOrder.mockResolvedValue(
        view({
          documentKind: 'invoice',
          trace: {
            decision: { kind: 'route', documentKind: 'invoice', connectionId: 'conn-ksef', ruleId: 'rule-1' },
            tier: 'rule',
            restOfWorldSkipped: true,
            rules: [
              {
                ruleId: 'rule-1',
                scope: 'country',
                inForce: true,
                matched: true,
                conditions: [{ index: 0, field: 'buyerHasTaxId', result: 'yes' }],
              },
            ],
          },
        })
      );

      const result = await controller.getOrderSalesDocument('ol_order_001');

      expect(result.trace).toEqual({
        decision: { kind: 'route', documentKind: 'invoice', connectionId: 'conn-ksef', ruleId: 'rule-1' },
        tier: 'rule',
        restOfWorldSkipped: true,
        rules: [
          {
            ruleId: 'rule-1',
            scope: 'country',
            inForce: true,
            matched: true,
            conditions: [{ index: 0, field: 'buyerHasTaxId', result: 'yes' }],
          },
        ],
      });

      salesDocumentView.getForOrder.mockResolvedValue(view({ documentKind: 'invoice', trace: null }));
      expect((await controller.getOrderSalesDocument('ol_order_001')).trace).toBeNull();
    });

    it('should report a null kind plus the routing reason for an unresolved order', async () => {
      salesDocumentView.getForOrder.mockResolvedValue(
        view({
          blockReason: 'unresolved-routing',
          unresolvedReason: 'ambiguous-connection-no-primary',
          blockDetail: '2 invoicing connections, none marked primary',
          blockParams: null,
        })
      );

      const result = await controller.getOrderSalesDocument('ol_order_001');

      expect(result.documentKind).toBeNull();
      expect(result.blockReason).toBe('unresolved-routing');
      expect(result.unresolvedReason).toBe('ambiguous-connection-no-primary');
    });

    it('should report a duplicate held on a second connection', async () => {
      salesDocumentView.getForOrder.mockResolvedValue(
        view({
          documentKind: 'invoice',
          otherRecords: [
            {
              recordId: 'inv-other',
              connectionId: 'conn-other',
              kind: 'invoice',
              blocksFurtherIssuance: true,
            },
          ],
        })
      );

      const result = await controller.getOrderSalesDocument('ol_order_001');

      expect(result.otherRecords).toEqual([
        {
          recordId: 'inv-other',
          connectionId: 'conn-other',
          kind: 'invoice',
          blocksFurtherIssuance: true,
        },
      ]);
    });

    it('should 404 when no order record exists', async () => {
      salesDocumentView.getForOrder.mockResolvedValue(null);

      await expect(controller.getOrderSalesDocument('ol_order_missing')).rejects.toThrow(
        NotFoundException
      );
    });

    it('should carry the SAME shape on a list row as the endpoint serves', async () => {
      const projection = view({ documentKind: 'invoice', blockReason: 'trigger-model-manual' });
      repository.findMany.mockResolvedValue({ items: [mockOrder], total: 1 });
      salesDocumentView.getForOrders.mockResolvedValue(new Map([['ol_order_001', projection]]));
      salesDocumentView.getForOrder.mockResolvedValue(projection);

      const [list, endpoint] = await Promise.all([
        controller.listOrders({ limit: 20, offset: 0 }),
        controller.getOrderSalesDocument('ol_order_001'),
      ]);

      expect(list.items[0].salesDocument).toEqual(endpoint);
    });

    it('should batch the list projection into one read for the whole page', async () => {
      repository.findMany.mockResolvedValue({ items: [mockOrder, mockOrder], total: 2 });

      await controller.listOrders({ limit: 20, offset: 0 });

      expect(salesDocumentView.getForOrders).toHaveBeenCalledTimes(1);
      expect(salesDocumentView.getForOrder).not.toHaveBeenCalled();
    });

    it('should carry the projection on the detail read too', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      salesDocumentView.getForOrder.mockResolvedValue(view({ documentKind: 'fiscal-receipt' }));

      const result = await controller.getOrder('ol_order_001');

      expect(result.salesDocument?.documentKind).toBe('fiscal-receipt');
    });
  });

  describe('the two-stage read (#2944)', () => {
    it('reads the page ALONE and omits total when withTotal=false', async () => {
      repository.findManyRows.mockResolvedValue([]);

      const result = await controller.listOrders({ withTotal: false, limit: 5, offset: 40 });

      expect(repository.findManyRows).toHaveBeenCalledTimes(1);
      // The page WINDOW, not only the filters (#2957 review round 6, I5). Every
      // `withTotal=false` assertion in the repo passed `offset: 0`, so
      // `{ limit, offset }` -> `{ limit, offset: 0 }` survived the whole suite -
      // page 2 showing page 1's rows under a correct total, with Next enabled.
      expect(repository.findManyRows.mock.calls[0][1]).toStrictEqual({ limit: 5, offset: 40 });
      expect(repository.findMany).not.toHaveBeenCalled();
      expect('total' in result).toBe(false);
      expect(result.total).toBeUndefined();
    });

    it('maps the DTO to filters with ONE function, so list and count cannot drift', async () => {
      repository.findManyRows.mockResolvedValue([]);
      repository.countMany.mockResolvedValue(9);
      const query = {
        health: 'needs_attention' as const,
        syncStatus: 'failed' as const,
        hold: 'fraud-review' as const,
        attention: true,
        phase: 'held' as const,
      };

      await controller.listOrders({ ...query, withTotal: false, limit: 20, offset: 0 });
      await controller.countOrders({ ...query });

      const listFilters = repository.findManyRows.mock.calls[0][0];
      const countFilters = repository.countMany.mock.calls[0][0];
      expect(countFilters).toEqual(listFilters);
      // And the renames are actually applied, not merely equal to each other.
      expect(countFilters).toMatchObject({
        lifecyclePhase: 'held',
        omsAttention: true,
        activeHoldReason: 'fraud-review',
      });
    });

    it('ACCEPTS sort and dir on the count rather than 400-ing on them', async () => {
      // They travel inside this list's filter object, so a client reusing one
      // query builder sends them to the count too. Refusing them would 400 the
      // orders total on every request carrying the default triage sort - which
      // is every request the list page makes.
      repository.countMany.mockResolvedValue(9);

      await expect(
        controller.countOrders({ sort: 'dispatchBy', dir: 'asc', health: 'synced' })
      ).resolves.toEqual({ total: 9 });
    });

    it('refuses a contradictory cancelled/phase pair on the COUNT too', async () => {
      // The same guard the list applies, through the same shared function. If
      // only the list refused, the count would answer a number for a pair that
      // can never match a row.
      await expect(
        controller.countOrders({ cancelled: false, phase: 'cancelled' })
      ).rejects.toThrow(/contradicts/);
      expect(repository.countMany).not.toHaveBeenCalled();
    });
  });

  describe('open amendment -> amending phase (#3540)', () => {
    it('should derive the amending phase on the detail read when an order change is open', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      orderChanges.findOrderIdsWithOpenAmendment.mockResolvedValue(new Set(['ol_order_001']));

      const result = await controller.getOrder('ol_order_001');

      expect(result.lifecyclePhase).toBe('amending');
    });

    it('should not derive amending when no order change is open', async () => {
      repository.findById.mockResolvedValue(mockOrder);

      const result = await controller.getOrder('ol_order_001');

      expect(result.lifecyclePhase).not.toBe('amending');
    });

    it('should batch the amendment read once for a whole list page', async () => {
      repository.findMany.mockResolvedValue({ items: [mockOrder], total: 1 });
      orderChanges.findOrderIdsWithOpenAmendment.mockResolvedValue(new Set(['ol_order_001']));

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(orderChanges.findOrderIdsWithOpenAmendment).toHaveBeenCalledTimes(1);
      expect(orderChanges.findOrderIdsWithOpenAmendment).toHaveBeenCalledWith(['ol_order_001']);
      expect(result.items[0].lifecyclePhase).toBe('amending');
    });
  });

  describe('listOrderChanges (#3540)', () => {
    const change = (overrides: Record<string, unknown>) =>
      ({
        id: 'change-1',
        internalOrderId: 'ol_order_001',
        kind: 'order.cancel_request',
        status: 'requested',
        payload: { reason: 'buyer-request', note: 'Called us' },
        requestedAt: new Date('2026-09-25T11:02:00.000Z'),
        terminalisedAt: null,
        declinedReason: null,
        ...overrides,
      }) as never;

    it('should answer 404 for an unknown order', async () => {
      repository.findById.mockResolvedValue(null);

      await expect(controller.listOrderChanges('missing')).rejects.toThrow(NotFoundException);
      expect(orderChanges.listOperatorChangesByOrder).not.toHaveBeenCalled();
    });

    it('should project a pending cancel request with its reason and note', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      orderChanges.listOperatorChangesByOrder.mockResolvedValue([
        { change: change({}), open: true },
      ]);

      const [row] = await controller.listOrderChanges('ol_order_001');

      expect(row).toMatchObject({
        id: 'change-1',
        kind: 'order.cancel_request',
        open: true,
        confirmedAt: null,
        payload: {
          cancelRequest: { reason: 'buyer-request', note: 'Called us' },
          correction: null,
          discountCorrection: null,
          discountRefund: null,
        },
      });
    });

    it('should project a confirmed correction with its lines and document number', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      orderChanges.listOperatorChangesByOrder.mockResolvedValue([
        {
          change: change({
            id: 'change-2',
            kind: 'order.cancel_correction',
            status: 'confirmed',
            terminalisedAt: new Date('2026-09-25T12:00:00.000Z'),
            payload: {
              invoiceRecordId: 'inv_1',
              documentNumber: 'FV/1',
              currency: 'PLN',
              reason: 'Order cancelled (buyer-request)',
              lines: [{ originalLineNumber: 1, name: 'Mug', previousQuantity: 2, newQuantity: 0 }],
            },
          }),
          open: false,
        },
      ]);

      const [row] = await controller.listOrderChanges('ol_order_001');

      expect(row.confirmedAt).toBe('2026-09-25T12:00:00.000Z');
      expect(row.payload.cancelRequest).toBeNull();
      expect(row.payload.correction).toEqual({
        invoiceRecordId: 'inv_1',
        documentNumber: 'FV/1',
        currency: 'PLN',
        lines: [{ originalLineNumber: 1, name: 'Mug', previousQuantity: 2, newQuantity: 0 }],
      });
    });
  });

  describe('listOrderChanges discount proposals (#3543)', () => {
    const change = (overrides: Record<string, unknown>) =>
      ({
        id: 'change-d',
        internalOrderId: 'ol_order_001',
        status: 'requested',
        requestedAt: new Date('2026-09-25T11:02:00.000Z'),
        terminalisedAt: null,
        declinedReason: null,
        ...overrides,
      }) as never;

    it('should carry the repriced lines, document number and invoice id of a discount correction', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      const lines = [
        { originalLineNumber: 1, name: 'Mug', previousUnitPriceGross: 39, newUnitPriceGross: 36 },
      ];
      orderChanges.listOperatorChangesByOrder.mockResolvedValue([
        {
          change: change({
            kind: 'order.discount_correction',
            payload: { invoiceRecordId: 'inv_1', documentNumber: 'FV/1', currency: 'PLN', lines },
          }),
          open: true,
        },
      ]);

      const [row] = await controller.listOrderChanges('ol_order_001');

      expect(row.payload.discountCorrection).toEqual({
        invoiceRecordId: 'inv_1',
        documentNumber: 'FV/1',
        currency: 'PLN',
        lines,
      });
      expect(row.payload.correction).toBeNull();
      expect(row.payload.discountRefund).toBeNull();
    });

    it('should carry the amount and currency of a discount refund intent', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      orderChanges.listOperatorChangesByOrder.mockResolvedValue([
        {
          change: change({
            kind: 'order.discount_refund',
            payload: { amount: '15.00', currency: 'PLN' },
          }),
          open: true,
        },
      ]);

      const [row] = await controller.listOrderChanges('ol_order_001');

      expect(row.payload.discountRefund).toEqual({ amount: '15.00', currency: 'PLN' });
      expect(row.payload.discountCorrection).toBeNull();
    });
  });

  describe('cancelOrder (#3540)', () => {
    const USER = { id: 'user-1', username: 'op', role: 'admin' } as never;
    const cancelledResult = {
      status: 'cancelled' as const,
      changeId: 'change-1',
      cancelledAt: new Date('2026-09-30T10:00:00.000Z'),
      participants: [],
      otherParticipantsRelayFailed: false,
      voidedShipmentIds: [],
      cancelledWorkIds: [],
      stockRestoreEnqueued: true,
      correctionProposal: null,
      correctionUnavailableReason: null,
    };
    const response = { status: jest.fn() } as never as Response;

    beforeEach(() => {
      (response.status as jest.Mock).mockClear();
    });

    it('should 404 before touching the service when the order does not exist', async () => {
      repository.findById.mockResolvedValue(null);

      await expect(
        controller.cancelOrder('ol_order_missing', { reason: 'fraud' }, USER, response)
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(orderCancellation.cancelOrder).not.toHaveBeenCalled();
    });

    it('should stamp the actor from the session and send only the reason code and trimmed note', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      orderCancellation.cancelOrder.mockResolvedValue(cancelledResult);

      const result = await controller.cancelOrder(
        'ol_order_001',
        { reason: 'other', note: '  buyer phoned  ', acknowledgeAcceptedWork: true },
        USER,
        response
      );

      expect(orderCancellation.cancelOrder).toHaveBeenCalledWith({
        internalOrderId: 'ol_order_001',
        reason: 'other',
        note: 'buyer phoned',
        acknowledgeAcceptedWork: true,
        actorUserId: 'user-1',
      });
      expect(result.cancelledAt).toBe('2026-09-30T10:00:00.000Z');
      expect(response.status).not.toHaveBeenCalled();
    });

    it('should answer 202 when the channel has not answered', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      orderCancellation.cancelOrder.mockResolvedValue({
        ...cancelledResult,
        status: 'pending',
        cancelledAt: null,
      });

      const result = await controller.cancelOrder(
        'ol_order_001',
        { reason: 'fraud' },
        USER,
        response
      );

      expect(response.status).toHaveBeenCalledWith(202);
      expect(result.status).toBe('pending');
      expect(result.cancelledAt).toBeNull();
    });

    it.each([
      'ORDER_ALREADY_CANCELLED',
      'ORDER_ALREADY_SHIPPED',
      'ORDER_HAS_FISCAL_RECEIPT',
      'INVOICE_NOT_SETTLED',
      'ORDER_CANCEL_IN_FLIGHT',
      'ORDER_WORK_ACCEPTED_NEEDS_ACK',
      'ORDER_CANCEL_CONTENDED',
      'LABEL_NOT_VOIDABLE',
      'CHANNEL_REFUSED_CANCEL',
    ] as const)('should map a %s refusal to a 409 carrying that machine code', async (code) => {
      repository.findById.mockResolvedValue(mockOrder);
      orderCancellation.cancelOrder.mockRejectedValue(
        new OrderCancellationRefusedError(code, 'operator message')
      );

      const error = await controller
        .cancelOrder('ol_order_001', { reason: 'fraud' }, USER, response)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        error: code,
        message: 'operator message',
      });
    });

    it('should send the channel name as a param so the copy can name it', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      orderCancellation.cancelOrder.mockRejectedValue(
        new OrderCancellationRefusedError('CHANNEL_CANNOT_CANCEL_PAID_ORDER', 'operator message', {
          channel: 'Test Channel',
        })
      );

      const error = await controller
        .cancelOrder('ol_order_001', { reason: 'fraud' }, USER, response)
        .catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        error: 'CHANNEL_CANNOT_CANCEL_PAID_ORDER',
        params: { channel: 'Test Channel' },
      });
    });

    it('should map a missing note for other to 400', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      orderCancellation.cancelOrder.mockRejectedValue(new OrderCancellationNoteRequiredError());

      await expect(
        controller.cancelOrder('ol_order_001', { reason: 'other' }, USER, response)
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('confirmChange (#3540)', () => {
    it('should validate changeId as a uuid so a malformed id answers 400 (no case id, runner R)', () => {
      const args = Reflect.getMetadata(
        '__routeArguments__',
        OrdersController,
        'confirmChange'
      ) as Record<string, { data?: string; pipes?: unknown[] }>;
      const changeArg = Object.values(args).find((a) => a.data === 'changeId');

      expect(changeArg?.pipes).toContain(ParseUUIDPipe);
    });

    const USER = { id: 'user-1', username: 'op', role: 'admin' } as never;
    it('should pass the order, change and session actor to the service', async () => {
      orderCancellation.confirmChange.mockResolvedValue({
        changeId: 'change-9',
        kind: 'order.cancel_correction',
        status: 'confirmed',
        invoiceRecordId: 'inv-2',
        invoiceStatus: 'issued',
        documentNumber: 'FK/1',
        refundRecordId: null,
      });

      const result = await controller.confirmChange('ol_order_001', 'change-9', {}, USER);

      expect(orderCancellation.confirmChange).toHaveBeenCalledWith({
        internalOrderId: 'ol_order_001',
        changeId: 'change-9',
        actorUserId: 'user-1',
        acknowledgeAboveCeiling: false,
      });
      expect(result.status).toBe('confirmed');
    });

    it('should forward acknowledgeAboveCeiling from the body (#3543)', async () => {
      orderCancellation.confirmChange.mockResolvedValue({
        changeId: 'change-9',
        kind: 'order.discount_refund',
        status: 'confirmed',
        invoiceRecordId: null,
        invoiceStatus: null,
        documentNumber: null,
        refundRecordId: 'refund-1',
      });

      await controller.confirmChange(
        'ol_order_001',
        'change-9',
        { acknowledgeAboveCeiling: true },
        USER
      );

      expect(orderCancellation.confirmChange).toHaveBeenCalledWith(
        expect.objectContaining({ acknowledgeAboveCeiling: true })
      );
    });

    it('should map an exceeded refund ceiling to 409 refund_ceiling_exceeded with the figures (#3543)', async () => {
      orderCancellation.confirmChange.mockRejectedValue(
        new RefundCeilingExceededException('ol_order_001', '50.00', '45.00', '12.50', 'PLN')
      );

      await expect(controller.confirmChange('ol_order_001', 'x', {}, USER)).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'refund_ceiling_exceeded',
          ceiling: '50.00',
          alreadyRefunded: '45.00',
          requested: '12.50',
          currency: 'PLN',
        }),
      });
    });

    it('should map a contended refund write to 409 refund_record_contended (E-31)', async () => {
      orderCancellation.confirmChange.mockRejectedValue(
        new RefundRecordContendedException('ol_order_001')
      );

      await expect(controller.confirmChange('ol_order_001', 'x', {}, USER)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'refund_record_contended' }),
        status: 409,
      });
    });

    it('should map an unanswered refund lock to 503 refund_lock_unavailable (R-16)', async () => {
      orderCancellation.confirmChange.mockRejectedValue(
        new RefundLockUnavailableException('ol_order_001')
      );

      await expect(controller.confirmChange('ol_order_001', 'x', {}, USER)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'refund_lock_unavailable' }),
        status: 503,
      });
    });

    it('should map a foreign or unknown change to 404', async () => {
      orderCancellation.confirmChange.mockRejectedValue(
        new OrderCancellationNotFoundError('nope', { orderId: 'ol_order_1' })
      );

      await expect(controller.confirmChange('ol_order_001', 'x', {}, USER)).rejects.toBeInstanceOf(
        NotFoundException
      );
    });

    it('should map an already-confirmed change to 409 with its code', async () => {
      orderCancellation.confirmChange.mockRejectedValue(
        new OrderCancellationRefusedError('CHANGE_ALREADY_CONFIRMED', 'done')
      );

      await expect(controller.confirmChange('ol_order_001', 'x', {}, USER)).rejects.toMatchObject({
        response: expect.objectContaining({ error: 'CHANGE_ALREADY_CONFIRMED' }),
      });
    });

    it('should map a provider failure to 422 CORRECTION_FAILED', async () => {
      orderCancellation.confirmChange.mockRejectedValue(
        new CancelCorrectionFailedError('provider said no', 'provider-rejected')
      );

      await expect(controller.confirmChange('ol_order_001', 'x', {}, USER)).rejects.toMatchObject({
        response: expect.objectContaining({ error: 'CORRECTION_FAILED' }),
      });
    });
  });

  describe('operator edits on the DTO (#3542)', () => {
    it('should flag an edited order on the list row and read no edit history for it', async () => {
      repository.findMany.mockResolvedValue({
        items: [
          orderRecordWith({
            orderEdits: { v: 1, rev: 1, address: { address1: 'New 1', city: 'Warsaw' } } as never,
          }),
        ],
        total: 1,
      });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items[0].editedInOpenLinker).toBe(true);
      expect(result.items[0]).not.toHaveProperty('edits');
    });

    it('should flag a list row whose line edit no longer matches a channel line (line ids change)', async () => {
      repository.findMany.mockResolvedValue({
        items: [
          orderRecordWith({
            orderEdits: {
              v: 1,
              rev: 1,
              lines: {
                'no-such-line': {
                  changeId: 'c',
                  editedAt: '2026-10-26T10:00:00.000Z',
                  editedBy: null,
                  quantity: 1,
                },
              },
            } as never,
          }),
        ],
        total: 1,
      });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items[0].editsNeedAttention).toBe(true);
    });

    it('should report an unedited order as not edited', async () => {
      repository.findMany.mockResolvedValue({ items: [mockOrder], total: 1 });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items[0].editedInOpenLinker).toBe(false);
      expect(result.items[0].editsNeedAttention).toBe(false);
    });

    it('should attach the edits view on the detail read only', async () => {
      const view = {
        editedAt: '2026-10-26T10:00:00.000Z',
        lines: [],
        unmatchedLineEdits: [],
        history: [],
      };
      const editService = (controller as unknown as { orderEdit: { getEditsView: jest.Mock } })
        .orderEdit;
      editService.getEditsView.mockResolvedValue(view);
      repository.findById.mockResolvedValue(mockOrder);

      const dto = await controller.getOrder('ol_order_001');

      expect(dto.edits).toBe(view);
    });
  });

  describe('buyer tax id on the DTO (#3180)', () => {
    it('is absent from every LIST row, even when the column carries a value', async () => {
      // Data minimisation, not query cost: the column is already loaded, so
      // projecting it would be free — and it is the first buyer-identifying
      // value on this DTO, on the hottest order read, with no list consumer.
      // `toBeUndefined` alone would pass on a DTO that carried the key with an
      // undefined value, so assert the key itself is missing.
      repository.findMany.mockResolvedValue({
        items: [orderRecordWith({ buyerTaxId: '5213796333' })],
        total: 1,
      });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items[0]).not.toHaveProperty('buyerTaxId');
    });

    it('projects the id verbatim when the column carries a value', async () => {
      repository.findById.mockResolvedValue(orderRecordWith({ buyerTaxId: '5213796333' }));

      const result = await controller.getOrder('ol_order_001');

      expect(result.buyerTaxId).toBe('5213796333');
    });

    it('projects null (asserted-none) as null, never as the present state', async () => {
      // The column's `''` sentinel decodes to the domain `null` via
      // `buyerTaxIdState` — this constructs the RAW column as a real read
      // from the repository would, rather than the already-decoded value,
      // so the test actually exercises the decode step.
      repository.findById.mockResolvedValue(orderRecordWith({ buyerTaxId: '' }));

      const result = await controller.getOrder('ol_order_001');

      expect(result.buyerTaxId).toBeNull();
    });

    it('reads unknown (undefined) when the column is NULL — never IS NOT NULL semantics', async () => {
      repository.findById.mockResolvedValue(orderRecordWith({ buyerTaxId: null }));

      const result = await controller.getOrder('ol_order_001');

      // `undefined` here, and the key drops off the wire entirely once
      // `JSON.stringify` runs over HTTP — the middle "asserted-none" state
      // above is what a bare `IS NOT NULL` on the raw column would
      // misidentify as this one.
      expect(result.buyerTaxId).toBeUndefined();
    });
  });

  describe('buyer note on the DTO (#3538)', () => {
    const actor = {
      id: 'user-op-001',
      email: 'op@example.com',
      role: 'operator',
    } as unknown as Parameters<typeof controller.markBuyerNoteRead>[1];

    it('keeps the note text off every LIST row but carries the flag and the scalars', async () => {
      repository.findMany.mockResolvedValue({
        items: [
          orderRecordWith({
            buyerNote: 'No receipt in the box',
            hasBuyerNote: true,
            shippingCountry: 'PL',
            billingCountry: 'DE',
            buyerOrderCount: 2,
          }),
        ],
        total: 1,
      });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items[0]).not.toHaveProperty('buyerNote');
      expect(result.items[0]).not.toHaveProperty('buyerNoteAcknowledgements');
      expect(result.items[0]).toMatchObject({
        hasBuyerNote: true,
        shippingCountry: 'PL',
        billingCountry: 'DE',
        buyerOrderCount: 2,
      });
    });

    it('carries a state and a one-line preview on every list row, and keeps the full text off it', async () => {
      const long = `\n  ${'x'.repeat(200)}\nsecond line`;
      repository.findMany.mockResolvedValue({
        items: [
          orderRecordWith({ buyerNote: long, hasBuyerNote: true }),
          orderRecordWith({ buyerNote: '', hasBuyerNote: false }),
          orderRecordWith({ buyerNote: null, hasBuyerNote: false }),
          orderRecordWith({ buyerNote: null, hasBuyerNote: true }),
        ],
        total: 4,
      });

      const { items } = await controller.listOrders({ limit: 20, offset: 0 });

      expect(items.map((i) => i.buyerNoteState)).toEqual(['present', 'none', 'unknown', 'present']);
      expect(items[0].buyerNotePreview).toBe('x'.repeat(120));
      expect(items[1].buyerNotePreview).toBeNull();
      expect(items[2].buyerNotePreview).toBeNull();
      // Flagged but text not stored (hash-only mode): present, nothing to preview.
      expect(items[3].buyerNotePreview).toBeNull();
      expect(items[0]).not.toHaveProperty('buyerNote');
    });

    it('projects the three note states on the detail read', async () => {
      repository.findById.mockResolvedValue(orderRecordWith({ buyerNote: 'Leave at the door' }));
      expect((await controller.getOrder('ol_order_001')).buyerNote).toBe('Leave at the door');

      repository.findById.mockResolvedValue(orderRecordWith({ buyerNote: '' }));
      expect((await controller.getOrder('ol_order_001')).buyerNote).toBeNull();

      repository.findById.mockResolvedValue(orderRecordWith({ buyerNote: null }));
      expect((await controller.getOrder('ol_order_001')).buyerNote).toBeUndefined();
    });

    it('projects when the note text changed, and null when it never did (N-22)', async () => {
      repository.findById.mockResolvedValue(
        orderRecordWith({ buyerNoteChangedAt: new Date('2026-10-02T10:00:00Z') })
      );
      expect((await controller.getOrder('ol_order_001')).buyerNoteChangedAt).toBe(
        '2026-10-02T10:00:00.000Z'
      );

      repository.findById.mockResolvedValue(orderRecordWith({ buyerNoteChangedAt: null }));
      expect((await controller.getOrder('ol_order_001')).buyerNoteChangedAt).toBeNull();
    });

    it('projects the read marker and the per-parcel acknowledgements on the detail read', async () => {
      repository.findById.mockResolvedValue(
        orderRecordWith({
          buyerNoteReadAt: new Date('2026-10-01T08:00:00Z'),
          buyerNoteReadByUserId: 'user-1',
        })
      );
      fulfillmentWorkQuery.listBuyerNoteAcknowledgements.mockResolvedValue([
        {
          workId: 'work-1',
          acknowledgedAt: new Date('2026-10-01T09:00:00Z'),
          acknowledgedByUserId: 'packer-1',
        },
      ]);

      const result = await controller.getOrder('ol_order_001');

      expect(result.buyerNoteReadAt).toBe('2026-10-01T08:00:00.000Z');
      expect(result.buyerNoteReadByUserId).toBe('user-1');
      expect(result.buyerNoteAcknowledgements).toEqual([
        {
          workId: 'work-1',
          acknowledgedAt: '2026-10-01T09:00:00.000Z',
          acknowledgedByUserId: 'packer-1',
        },
      ]);
    });

    it('should carry the read marker on list rows when listing orders (B-3)', async () => {
      repository.findMany.mockResolvedValue({
        items: [
          orderRecordWith({
            hasBuyerNote: true,
            buyerNoteReadAt: new Date('2026-10-01T08:00:00Z'),
          }),
        ],
        total: 1,
      });

      const result = await controller.listOrders({ limit: 20, offset: 0 });

      expect(result.items[0].buyerNoteReadAt).toBe('2026-10-01T08:00:00.000Z');
    });

    it('sets the gift flag through the service and projects it (#4368)', async () => {
      orderRecordService.setGiftOrder.mockResolvedValue(orderRecordWith({ isGiftOrder: true }));

      const result = await controller.setGiftOrder('ol_order_001', { isGiftOrder: true });

      expect(orderRecordService.setGiftOrder).toHaveBeenCalledWith('ol_order_001', true);
      expect(result.isGiftOrder).toBe(true);
    });

    it('answers 404 when setting the gift flag of an unknown order (#4368)', async () => {
      orderRecordService.setGiftOrder.mockRejectedValue(new OrderRecordNotFoundException('missing'));

      await expect(controller.setGiftOrder('missing', { isGiftOrder: true })).rejects.toBeInstanceOf(
        NotFoundException
      );
    });

    it('marks the note read as the acting user and projects the marker', async () => {
      orderRecordService.markBuyerNoteRead.mockResolvedValue(
        orderRecordWith({
          buyerNoteReadAt: new Date('2026-10-01T08:00:00Z'),
          buyerNoteReadByUserId: 'user-op-001',
        })
      );

      const result = await controller.markBuyerNoteRead('ol_order_001', actor);

      expect(orderRecordService.markBuyerNoteRead).toHaveBeenCalledWith(
        'ol_order_001',
        'user-op-001'
      );
      expect(result.buyerNoteReadAt).toBe('2026-10-01T08:00:00.000Z');
      expect(result.buyerNoteReadByUserId).toBe('user-op-001');
    });

    it('answers 404 when marking the note of an unknown order', async () => {
      orderRecordService.markBuyerNoteRead.mockRejectedValue(
        new OrderRecordNotFoundException('missing')
      );

      await expect(controller.markBuyerNoteRead('missing', actor)).rejects.toBeInstanceOf(
        NotFoundException
      );
    });

    it('returns the marker the service set on the mark-read response (B-9)', async () => {
      orderRecordService.markBuyerNoteRead.mockResolvedValue(
        orderRecordWith({
          hasBuyerNote: true,
          buyerNoteReadAt: new Date('2026-10-02T08:00:00Z'),
          buyerNoteReadByUserId: 'user-op-001',
        })
      );

      const result = await controller.markBuyerNoteRead('ol_order_001', actor);

      expect(result.buyerNoteReadAt).toBe('2026-10-02T08:00:00.000Z');
      expect(result.buyerNoteReadByUserId).toBe('user-op-001');
    });

    it('answers 409 NO_BUYER_NOTE when the order has no note to mark read (B-8)', async () => {
      orderRecordService.markBuyerNoteRead.mockRejectedValue(
        new NoBuyerNoteException('ol_order_001')
      );

      await expect(controller.markBuyerNoteRead('ol_order_001', actor)).rejects.toMatchObject({
        response: { error: 'NO_BUYER_NOTE' },
      });
    });

    it('still serves the order detail when the acknowledgements cannot load (B-10)', async () => {
      repository.findById.mockResolvedValue(orderRecordWith({ hasBuyerNote: true }));
      fulfillmentWorkQuery.listBuyerNoteAcknowledgements.mockRejectedValue(new Error('db down'));

      const result = await controller.getOrder('ol_order_001');

      expect(result.buyerNoteAcknowledgements).toBeNull();
    });

    it('resolves the gift-not-added ids for ?giftNotAdded and passes them to the repository', async () => {
      findOrderIdsNeedingAttention.mockResolvedValue(['ol_order_gift']);
      repository.findMany.mockResolvedValue({ items: [], total: 0 });
      await controller.listOrders({ limit: 20, offset: 0, giftNotAdded: true });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ giftNotAdded: true, giftNotAddedOrderIds: ['ol_order_gift'] }),
        expect.anything()
      );
    });

    it('falls back to an empty id list when the promotion log cannot be read', async () => {
      findOrderIdsNeedingAttention.mockRejectedValue(new Error('down'));
      repository.findMany.mockResolvedValue({ items: [], total: 0 });
      await controller.listOrders({ limit: 20, offset: 0, giftNotAdded: true });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ giftNotAdded: true, giftNotAddedOrderIds: [] }),
        expect.anything()
      );
    });

    it('passes ?hasBuyerNote through to the repository filters', async () => {
      repository.findMany.mockResolvedValue({ items: [], total: 0 });

      await controller.listOrders({ limit: 20, offset: 0, hasBuyerNote: true });

      expect(repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ hasBuyerNote: true }),
        expect.anything()
      );
    });
  });

  describe('markPreRolloutEra (#2855, TEST-FIXTURE-ONLY)', () => {
    const USER = { id: 'user-1', username: 'op', role: 'admin' } as never;

    it('checks the env gate BEFORE reading the order, and refuses fast when closed', async () => {
      testFixtureService.assertTestFixturesAllowed.mockImplementation(() => {
        throw new TestFixturesDisabledException();
      });

      await expect(controller.markPreRolloutEra('ol_order_001', USER)).rejects.toMatchObject({
        response: expect.objectContaining({ error: 'TEST_FIXTURES_DISABLED' }),
      });
      expect(repository.findById).not.toHaveBeenCalled();
      expect(testFixtureService.markPreRolloutEraForTesting).not.toHaveBeenCalled();
    });

    it('404s without calling the service when the order does not exist', async () => {
      repository.findById.mockResolvedValue(null);

      await expect(controller.markPreRolloutEra('ol_order_missing', USER)).rejects.toBeInstanceOf(
        NotFoundException
      );
      expect(testFixtureService.markPreRolloutEraForTesting).not.toHaveBeenCalled();
    });

    it('returns { applied } from the service when the order exists, threading the actor', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      testFixtureService.markPreRolloutEraForTesting.mockResolvedValue(true);

      await expect(controller.markPreRolloutEra('ol_order_001', USER)).resolves.toEqual({
        applied: true,
      });
      expect(testFixtureService.markPreRolloutEraForTesting).toHaveBeenCalledWith(
        'ol_order_001',
        'user-1'
      );
    });

    it('maps TestFixturesDisabledException to a 403 with a machine-readable code', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      testFixtureService.markPreRolloutEraForTesting.mockRejectedValue(
        new TestFixturesDisabledException()
      );

      await expect(controller.markPreRolloutEra('ol_order_001', USER)).rejects.toMatchObject({
        response: expect.objectContaining({ error: 'TEST_FIXTURES_DISABLED' }),
      });
    });

    it('re-throws an unmodelled error rather than swallowing it', async () => {
      repository.findById.mockResolvedValue(mockOrder);
      testFixtureService.markPreRolloutEraForTesting.mockRejectedValue(new Error('boom'));

      await expect(controller.markPreRolloutEra('ol_order_001', USER)).rejects.toThrow('boom');
    });
  });

  describe('retryRouting (#3558)', () => {
    it('should return the enqueued job id', async () => {
      routingRetry.retryRouting.mockResolvedValue({ status: 'enqueued', jobId: 'job-1' });

      await expect(controller.retryRouting('ol_order_001')).resolves.toEqual({
        internalOrderId: 'ol_order_001',
        jobId: 'job-1',
      });
      expect(routingRetry.retryRouting).toHaveBeenCalledWith('ol_order_001');
    });

    it('should answer 404 for an unknown order', async () => {
      routingRetry.retryRouting.mockResolvedValue({ status: 'order-not-found' });

      await expect(controller.retryRouting('ol_order_001')).rejects.toBeInstanceOf(
        NotFoundException
      );
    });

    it.each([
      ['not-held', 'ROUTING_RETRY_NOT_HELD'],
      ['not-retryable', 'ROUTING_RETRY_NOT_RETRYABLE'],
      ['no-router', 'ROUTING_RETRY_NO_ROUTER'],
    ])('should answer 409 with the error code for %s', async (reason, error) => {
      routingRetry.retryRouting.mockResolvedValue({ status: 'refused', reason });

      await expect(controller.retryRouting('ol_order_001')).rejects.toMatchObject({
        response: expect.objectContaining({ statusCode: 409, error }),
        status: 409,
      });
    });

    it('should answer 503 when the job could not be queued', async () => {
      routingRetry.retryRouting.mockResolvedValue({ status: 'enqueue-failed' });

      await expect(controller.retryRouting('ol_order_001')).rejects.toMatchObject({ status: 503 });
    });
  });

  describe('sendToPacking (#4463)', () => {
    const USER = { id: 'user-1', username: 'op', role: 'operator' } as never;

    it('should return the outcome as a 200 body', async () => {
      mockSendToPacking.send.mockResolvedValue({
        status: 'routed',
        workIds: ['w1'],
        locationNames: ['Main warehouse'],
      });

      await expect(controller.sendToPacking('ol_order_001', USER)).resolves.toEqual({
        orderId: 'ol_order_001',
        outcome: 'routed',
        workIds: ['w1'],
        locationNames: ['Main warehouse'],
      });
      expect(mockSendToPacking.send).toHaveBeenCalledWith('ol_order_001', {
        takeOverFromShop: false,
        actorUserId: 'user-1',
      });
    });

    it('should pass the operator\'s take-over of a shop order through', async () => {
      mockSendToPacking.send.mockResolvedValue({ status: 'already-routed' });

      await controller.sendToPacking('ol_order_001', USER, { takeOverFromShop: true });

      // Who took it over is recorded with the override.
      expect(mockSendToPacking.send).toHaveBeenCalledWith('ol_order_001', {
        takeOverFromShop: true,
        actorUserId: 'user-1',
      });
    });

    it('should answer a refusal with its reason, not an error', async () => {
      mockSendToPacking.send.mockResolvedValue({
        status: 'refused',
        reason: 'order-shipped',
      });

      await expect(controller.sendToPacking('ol_order_001', USER)).resolves.toEqual({
        orderId: 'ol_order_001',
        outcome: 'refused',
        reason: 'order-shipped',
      });
    });

    it('should answer 404 for an unknown order', async () => {
      mockSendToPacking.send.mockResolvedValue({ status: 'order-not-found' });

      await expect(controller.sendToPacking('ol_order_001', USER)).rejects.toBeInstanceOf(
        NotFoundException
      );
    });
  });

  // #3963 - operator actions on a payment that did not reach a shop.
  describe('payment writeback actions', () => {
    it('should queue the writes again and report how many', async () => {
      paymentWritebackMock.retry.mockResolvedValue(2);

      await expect(
        controller.retryPaymentWriteback({ internalOrderIds: ['ol_order_001'] })
      ).resolves.toEqual({
        enqueued: 2,
      });
      expect(paymentWritebackMock.retry).toHaveBeenCalledWith(['ol_order_001']);
    });

    it('should mark the orders handled and report how many changed', async () => {
      paymentWritebackMock.markHandled.mockResolvedValue(1);

      await expect(
        controller.markPaymentWritebackHandled({ internalOrderIds: ['ol_order_001'] })
      ).resolves.toEqual({ updated: 1 });
    });
  });
});
