/**
 * Order Record Service Unit Tests
 *
 * Unit tests for OrderRecordService, verifying PII-aware snapshot handling,
 * order persistence, and sync status updates.
 *
 * @module libs/core/src/orders/application/services/__tests__
 */
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { OrderRecordService } from '../order-record.service';
import type { OrderRecordRepositoryPort } from '../../../domain/ports/order-record-repository.port';
import type { OrderCancellationSignalRepositoryPort } from '../../../domain/ports/order-cancellation-signal-repository.port';
import type { OrderLineItemRepositoryPort } from '../../../domain/ports/order-line-item-repository.port';
import type { OrderSyncStatus } from '../../../domain/entities/order-record.entity';
import { OrderRecord } from '../../../domain/entities/order-record.entity';
import type { Order } from '../../../domain/types/order.types';
import { OrderRecordNotFoundException } from '../../../domain/exceptions/order-record-not-found.exception';
import { NoBuyerNoteException } from '../../../domain/exceptions/no-buyer-note.exception';
import type { IncomingOrder } from '../../../domain/types/incoming-order.types';
import type { IOrderFxStampService } from '../../interfaces/order-fx-stamp.service.interface';
import type { IReportingCurrencySettingsService } from '@openlinker/core/currency';
import type { IAutomationTriggerEmissionService } from '@openlinker/core/automation';
import { AUTOMATION_TRIGGER_EMISSION_SERVICE_TOKEN } from '@openlinker/core/automation';
import { REPORTING_CURRENCY_SETTINGS_SERVICE_TOKEN } from '@openlinker/core/currency';
import {
  ORDER_FX_STAMP_SERVICE_TOKEN,
  ORDER_LINE_ITEM_REPOSITORY_TOKEN,
  ORDER_RECORD_REPOSITORY_TOKEN,
  ORDER_CANCELLATION_SIGNAL_REPOSITORY_TOKEN,
} from '../../../orders.tokens';

describe('OrderRecordService', () => {
  let service: OrderRecordService;
  // T5 emission is exercised in `order-record-packed.service.spec.ts`; here it is
  // an inert stub so the constructor stays honest without implying participation.
  const automationEmission = {
    emit: jest.fn().mockResolvedValue({
      firedRuleIds: [],
      alreadyFiredRuleIds: [],
      evaluatedRuleCount: 0,
    }),
  } as unknown as IAutomationTriggerEmissionService;
  let repository: jest.Mocked<OrderRecordRepositoryPort>;
  let fxStamp: jest.Mocked<IOrderFxStampService>;
  let lineItemRepository: jest.Mocked<OrderLineItemRepositoryPort>;
  let reportingCurrencySettings: jest.Mocked<IReportingCurrencySettingsService>;
  let cancellationSignalRepository: jest.Mocked<OrderCancellationSignalRepositoryPort>;

  const originalEnv = process.env.OL_STORE_PII;
  const originalPiiHashSalt = process.env.OL_PII_HASH_SALT;

  beforeEach(async () => {
    process.env.OL_PII_HASH_SALT = 'test-salt-for-hashing';
    repository = {
      isBuyerDataRedacted: jest.fn().mockResolvedValue(false),
      findById: jest.fn(),
      findByIds: jest.fn(),
      findActivityByConnection: jest.fn(),
      findEarliestOrderDateByConnection: jest.fn(),
      countOrdersByRoutingCountrySince: jest.fn(),
      getDeliveryCountryFacts: jest.fn(),
      listObservedSourcePaymentMethods: jest.fn(),
      listPaymentMethodFillCandidates: jest.fn(),
      fillUnknownPaymentMethod: jest.fn(),
      upsert: jest.fn(),
      upsertWithLineItems: jest.fn(),
      updateSyncStatus: jest.fn(),
      updateItemResolutionFailure: jest.fn(),
      markCancelled: jest.fn(),
      updateSalesDocumentBlock: jest.fn(),
      updateOmsAttention: jest.fn(),
      countOrdersWithOmsAttention: jest.fn(),
      getDailyOrderAggregates: jest.fn(),
      getHourlyOrderAggregates: jest.fn(),
      countPipeline: jest.fn(),
      getMedianOrderValue: jest.fn(),
      getNetMedianOrderValue: jest.fn(),
      findCurrencyMismatchOrders: jest.fn(),
      findCurrencyMismatchOrdersByConnection: jest.fn(),
      findProductMatchingErrorOrders: jest.fn(),
      findCurrencyMismatchOrderRefsAfter: jest.fn(),
      clearFxStampForRestatement: jest.fn(),
      countRemainingCurrencyMismatch: jest.fn(),
      markBuyerNoteRead: jest.fn(),
      setGiftOrder: jest.fn(),
      countEarlierOrdersForCustomer: jest.fn().mockResolvedValue(0),
    } as unknown as jest.Mocked<OrderRecordRepositoryPort>;

    // Defaults to `deferred`, which is the outcome that owes NO refresh - so
    // every pre-#2125 assertion about `findById` call counts keeps its original
    // meaning unless a test opts into a stamped outcome.
    fxStamp = {
      stamp: jest.fn().mockResolvedValue({
        kind: 'deferred',
        reason: 'rate provider unavailable',
        retryEnqueued: true,
      }),
      sweep: jest.fn(),
    } as unknown as jest.Mocked<IOrderFxStampService>;

    lineItemRepository = {
      findByOrderId: jest.fn(),
      getUnitsSoldByConnection: jest.fn(),
      getTopProductRanking: jest.fn(),
      getProductChannelBreakdown: jest.fn(),
      findProductRefsByOrderIds: jest.fn().mockResolvedValue(new Map()),
    } as unknown as jest.Mocked<OrderLineItemRepositoryPort>;

    reportingCurrencySettings = {
      resolve: jest.fn().mockResolvedValue('PLN'),
      getView: jest.fn(),
      setReportingCurrency: jest.fn(),
      listSelectableCurrencies: jest.fn(),
    } as unknown as jest.Mocked<IReportingCurrencySettingsService>;

    // #2069 — defaults to "no signal" so every pre-existing cancellation
    // assertion (`incoming.status === 'cancelled'`) keeps its original
    // meaning unless a test opts into a signal being present.
    cancellationSignalRepository = {
      record: jest.fn().mockResolvedValue(true),
      consume: jest.fn().mockResolvedValue(null),
    } as unknown as jest.Mocked<OrderCancellationSignalRepositoryPort>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrderRecordService,
        {
          provide: ORDER_RECORD_REPOSITORY_TOKEN,
          useValue: repository,
        },
        {
          provide: ORDER_FX_STAMP_SERVICE_TOKEN,
          useValue: fxStamp,
        },
        {
          provide: ORDER_LINE_ITEM_REPOSITORY_TOKEN,
          useValue: lineItemRepository,
        },
        {
          provide: AUTOMATION_TRIGGER_EMISSION_SERVICE_TOKEN,
          useValue: automationEmission,
        },
        {
          provide: REPORTING_CURRENCY_SETTINGS_SERVICE_TOKEN,
          useValue: reportingCurrencySettings,
        },
        {
          provide: ORDER_CANCELLATION_SIGNAL_REPOSITORY_TOKEN,
          useValue: cancellationSignalRepository,
        },
      ],
    }).compile();

    service = module.get<OrderRecordService>(OrderRecordService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    if (originalEnv) {
      process.env.OL_STORE_PII = originalEnv;
    } else {
      delete process.env.OL_STORE_PII;
    }
    if (originalPiiHashSalt) {
      process.env.OL_PII_HASH_SALT = originalPiiHashSalt;
    } else {
      delete process.env.OL_PII_HASH_SALT;
    }
  });

  const createMockOrder = (): Order => ({
    id: 'order-123',
    orderNumber: 'ORD-001',
    status: 'pending',
    customerId: 'customer-456',
    items: [
      {
        id: 'item-1',
        productId: 'product-1',
        variantId: 'variant-1',
        quantity: 2,
        price: 10.99,
        sku: 'SKU-001',
      },
    ],
    totals: {
      subtotal: 21.98,
      tax: 4.4,
      shipping: 5.0,
      total: 31.38,
      currency: 'USD',
    },
    shippingAddress: {
      firstName: 'John',
      lastName: 'Doe',
      company: 'Acme Corp',
      address1: '123 Main St',
      address2: 'Apt 4B',
      city: 'New York',
      state: 'NY',
      postalCode: '10001',
      country: 'US',
      phone: '+1234567890',
    },
    billingAddress: {
      firstName: 'John',
      lastName: 'Doe',
      address1: '123 Main St',
      city: 'New York',
      postalCode: '10001',
      country: 'US',
    },
    createdAt: new Date('2025-01-01T10:00:00Z'),
    updatedAt: new Date('2025-01-01T10:00:00Z'),
  });

  const createMockIncomingOrder = (): IncomingOrder => ({
    externalOrderId: 'ext-order-789',
    orderNumber: 'ORD-001',
    status: 'pending',
    customerExternalId: 'ext-customer-456',
    customerEmail: 'buyer@example.com',
    items: [
      {
        id: 'item-1',
        productRef: { type: 'offer', externalId: 'offer-abc' },
        quantity: 2,
        price: 10.99,
        sku: 'SKU-001',
      },
    ],
    totals: { subtotal: 21.98, tax: 4.4, shipping: 5.0, total: 31.38, currency: 'USD' },
    shippingAddress: {
      firstName: 'John',
      lastName: 'Doe',
      address1: '123 Main St',
      city: 'New York',
      postalCode: '10001',
      country: 'US',
    },
    createdAt: '2025-01-01T10:00:00Z',
    updatedAt: '2025-01-01T10:00:00Z',
  });

  describe('persistOrder - PII enabled', () => {
    beforeEach(() => {
      process.env.OL_STORE_PII = 'true';
      service = new OrderRecordService(
        repository,
        fxStamp,
        lineItemRepository,
        reportingCurrencySettings,
        automationEmission,
        cancellationSignalRepository
      );
    });

    it('should persist order with all PII fields when PII storage is enabled', async () => {
      const order = createMockOrder();
      const sourceConnectionId = 'source-connection-123';
      const sourceEventId = 'event-456';

      const expectedOrderRecord = new OrderRecord(
        order.id,
        order.customerId || null,
        sourceConnectionId,
        sourceEventId,
        expect.objectContaining({
          id: order.id,
          orderNumber: order.orderNumber,
          shippingAddress: order.shippingAddress,
          billingAddress: order.billingAddress,
        }),
        [],
        'ready',
        expect.any(Date),
        expect.any(Date)
      );

      repository.upsertWithLineItems.mockResolvedValue(expectedOrderRecord);

      const result = await service.persistOrder(order, sourceConnectionId, sourceEventId);

      expect(result).toBe(expectedOrderRecord);
      expect(repository.upsertWithLineItems).toHaveBeenCalledTimes(1);
      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot.shippingAddress).toEqual(order.shippingAddress);
      expect(callArg.orderSnapshot.billingAddress).toEqual(order.billingAddress);
      expect(callArg.recordStatus).toBe('ready');
    });

    it('should keep the delivery deadline on a re-sync and drop an unreadable one (#4663)', async () => {
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);
      const promised = { ...createMockOrder(), deliveryTime: { to: '2026-12-30T18:00:00+01:00' } };

      await service.persistOrder(promised, 'source-connection-123', 'event-456');
      await service.persistOrder(promised, 'source-connection-123', 'event-457');
      await service.persistOrder(
        { ...createMockOrder(), deliveryTime: { to: 'soon' } },
        'source-connection-123',
        'event-458'
      );

      const [first, second, third] = repository.upsertWithLineItems.mock.calls.map(
        ([record]) => record.orderSnapshot
      );
      expect(first.deliveryTime).toEqual({ to: '2026-12-30T17:00:00.000Z' });
      expect(second.deliveryTime).toEqual(first.deliveryTime);
      expect(third).not.toHaveProperty('deliveryTime');
    });

    it('should keep a re-imported order redacted once its buyer data was removed (#4178)', async () => {
      const order = createMockOrder();
      repository.isBuyerDataRedacted.mockResolvedValueOnce(true);
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      expect(repository.isBuyerDataRedacted).toHaveBeenCalledWith(order.id);
      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot.shippingAddress).toEqual(
        expect.objectContaining({ address1: '[REDACTED]', city: '[REDACTED]' }),
      );
      expect(callArg.orderSnapshot).not.toHaveProperty('customerEmail');
    });

    it('should keep cost out of the order snapshot and forward the candidates to the line derivation (#3588)', async () => {
      const order = createMockOrder();
      order.items[0].variantId = 'ol_variant_1';
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(
        order,
        'source-connection-123',
        'event-456',
        null,
        new Map([['ol_variant_1', { unitCostNet: '4.5000', currency: 'PLN' }]])
      );

      const [callArg, lineItems] = repository.upsertWithLineItems.mock.calls[0];
      const snapshotItems = (callArg.orderSnapshot as { items: Array<Record<string, unknown>> })
        .items;
      for (const item of snapshotItems) {
        expect(Object.keys(item).filter((k) => /cost/i.test(k))).toEqual([]);
      }
      expect(lineItems[0].cost).toEqual({
        costState: 'recorded',
        unitCostNet: '4.5000',
        unitCostCurrency: 'PLN',
      });
    });

    it('should serialise OrderItem.name and imageUrl into the snapshot when present', async () => {
      const order = createMockOrder();
      order.items[0].name = 'Widget';
      order.items[0].imageUrl = 'https://cdn.example/widget.jpg';

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      const snapshotItems = (callArg.orderSnapshot as { items: Array<Record<string, unknown>> })
        .items;
      expect(snapshotItems[0]).toMatchObject({
        id: 'item-1',
        name: 'Widget',
        imageUrl: 'https://cdn.example/widget.jpg',
      });
    });

    // #2054/#2254 regression. The snapshot projection is an allowlist and is the
    // WRITER half of the pair `orderFromReadySnapshot.readItems` reads back, so a
    // field missing here is lost at persistence time and every MANUAL issuance
    // path rehydrates a rate-less order. Found end to end against a live shop:
    // the analytics line-item row carried the rate while the snapshot did not.
    it('serialises the per-line tax rate, its source and its read time into the snapshot (#2254)', async () => {
      const order = createMockOrder();
      order.items[0].taxRate = '5';
      order.items[0].taxRateCountry = 'PL';
      order.items[0].taxSource = 'shop';
      order.items[0].taxRateReadAt = '2026-08-21T13:20:33.602Z';
      order.items[0].taxRateChannel = '23';

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      const snapshotItems = (callArg.orderSnapshot as { items: Array<Record<string, unknown>> })
        .items;
      expect(snapshotItems[0]).toMatchObject({
        taxRate: '5',
        taxRateCountry: 'PL',
        taxSource: 'shop',
        taxRateReadAt: '2026-08-21T13:20:33.602Z',
        taxRateChannel: '23',
      });
    });

    // #3365 regression, and the SECOND field this allowlist has lost. Same
    // shape as #2254 above, same way it was found - every unit test passed
    // while a live PrestaShop order reached the destination adapter with no
    // gross price and was refused for not reporting one it HAD reported.
    it('serialises the source-reported gross unit price into the snapshot (#3365)', async () => {
      const order = createMockOrder();
      order.items[0].unitPriceGross = 1843.77;

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      const snapshotItems = (callArg.orderSnapshot as { items: Array<Record<string, unknown>> })
        .items;
      expect(snapshotItems[0]).toMatchObject({ unitPriceGross: 1843.77 });
    });

    it('keeps the gross key absent when the source reported none (#3365)', async () => {
      const order = createMockOrder();
      expect(order.items[0].unitPriceGross).toBeUndefined();

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      const snapshotItems = (callArg.orderSnapshot as { items: Array<Record<string, unknown>> })
        .items;
      // Absent, never `undefined`: the document gate reads absence as "this
      // source does not report gross", and a present-but-empty key would have
      // to be re-checked by every consumer.
      expect('unitPriceGross' in snapshotItems[0]).toBe(false);
    });

    it('serialises gift and packQuantity into the snapshot, and keeps them absent otherwise (#3929)', async () => {
      const order = createMockOrder();
      order.items[0].gift = { source: 'channel', ruleRef: 'promo-1' };
      order.items[0].packQuantity = 3;
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const snapshotItems = (
        repository.upsertWithLineItems.mock.calls[0][0].orderSnapshot as {
          items: Array<Record<string, unknown>>;
        }
      ).items;
      expect(snapshotItems[0]).toMatchObject({
        gift: { source: 'channel', ruleRef: 'promo-1' },
        packQuantity: 3,
      });

      const plain = createMockOrder();
      await service.persistOrder(plain, 'source-connection-123', 'event-457');
      const plainItems = (
        repository.upsertWithLineItems.mock.calls[1][0].orderSnapshot as {
          items: Array<Record<string, unknown>>;
        }
      ).items;
      expect('gift' in plainItems[0]).toBe(false);
      expect('packQuantity' in plainItems[0]).toBe(false);
    });

    it('keeps every tax key absent when the order line carries no rate (#2254)', async () => {
      const order = createMockOrder();
      expect(order.items[0].taxRate).toBeUndefined();

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      const snapshotItems = (callArg.orderSnapshot as { items: Array<Record<string, unknown>> })
        .items;
      for (const key of ['taxRate', 'taxRateCountry', 'taxSource', 'taxRateReadAt', 'taxRateChannel']) {
        expect(snapshotItems[0]).not.toHaveProperty(key);
      }
    });

    it('should omit name and imageUrl from the snapshot when the OrderItem does not carry them', async () => {
      const order = createMockOrder();
      // createMockOrder() leaves name/imageUrl unset; this asserts conditional
      // serialisation in persistOrder keeps the keys absent rather than emitting
      // explicit `undefined` (the snapshot is a stable JSON contract).
      expect(order.items[0].name).toBeUndefined();
      expect(order.items[0].imageUrl).toBeUndefined();

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      const snapshotItems = (callArg.orderSnapshot as { items: Array<Record<string, unknown>> })
        .items;
      expect(snapshotItems[0]).not.toHaveProperty('name');
      expect(snapshotItems[0]).not.toHaveProperty('imageUrl');
    });

    it('should serialise Order.deliverySmart into the snapshot when present (#738)', async () => {
      const order = createMockOrder();
      order.deliverySmart = true;

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot['deliverySmart']).toBe(true);
    });

    it('should serialise Order.fulfilledBySource into the snapshot only when asserted (#3636)', async () => {
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      const asserted = createMockOrder();
      asserted.fulfilledBySource = true;
      await service.persistOrder(asserted, 'source-connection-123', 'event-456');
      expect(repository.upsertWithLineItems.mock.calls[0][0].orderSnapshot['fulfilledBySource']).toBe(
        true
      );

      await service.persistOrder(createMockOrder(), 'source-connection-123', 'event-456');
      expect(repository.upsertWithLineItems.mock.calls[1][0].orderSnapshot).not.toHaveProperty(
        'fulfilledBySource'
      );
    });

    it('should omit deliverySmart from the snapshot when the Order does not carry it (#738)', async () => {
      const order = createMockOrder();
      // createMockOrder() leaves deliverySmart unset — assert conditional
      // serialisation keeps the key absent rather than emitting `undefined`,
      // so consumers can distinguish "Smart not reported" from "Smart false".
      expect(order.deliverySmart).toBeUndefined();

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot).not.toHaveProperty('deliverySmart');
    });

    it('should keep the payment method in the snapshot and on the record (#3294)', async () => {
      const order = createMockOrder();
      order.paymentMethod = 'cash_on_delivery';

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot['paymentMethod']).toBe('cash_on_delivery');
      expect(callArg.paymentMethod).toBe('cash_on_delivery');
      expect(callArg.paymentMethodOrUnknown).toBe('cash_on_delivery');
    });

    it('should land the payment method in its own constructor slot, leaving the placeholders before it null (#3294)', async () => {
      // persistOrder reaches the positional constructor's last argument through
      // three null placeholders owned by other writers; a shifted slot would
      // still type-check, so this pins where each value lands.
      const order = createMockOrder();
      order.paymentMethod = 'bank_transfer';

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.paymentMethod).toBe('bank_transfer');
      expect(callArg.salesDocumentMatchedRuleId).toBeNull();
      expect(callArg.fulfillmentRoutingSkipReason).toBeNull();
      expect(callArg.fulfillmentBlock).toBeNull();
    });

    it.each([
      [true, true],
      [false, false],
      [undefined, null],
    ])('should persist buyerWantsInvoice %p as %p, leaving the slots before it at their defaults (#4437)', async (value, expected) => {
      const order = createMockOrder();
      if (value !== undefined) order.buyerWantsInvoice = value;

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.buyerWantsInvoice).toBe(expected);
      expect('buyerWantsInvoice' in callArg.orderSnapshot).toBe(value !== undefined);
      expect(callArg.isGiftOrder).toBe(false);
      expect(callArg.shippingNotice).toEqual({});
      expect(callArg.paymentWriteback).toEqual({});
      expect(callArg.hiddenAt).toBeNull();
    });

    it('should leave the payment method absent when the source reported none (#3294)', async () => {
      const order = createMockOrder();
      expect(order.paymentMethod).toBeUndefined();

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      // Absent from the snapshot (not `undefined`, not `'unknown'`) and null on
      // the record, which reads back as `unknown` without inventing a value.
      expect(callArg.orderSnapshot).not.toHaveProperty('paymentMethod');
      expect(callArg.paymentMethod).toBeNull();
      expect(callArg.paymentMethodOrUnknown).toBe('unknown');
    });

    it('should keep the source gateway id in the snapshot, verbatim (#3774)', async () => {
      const order = createMockOrder();
      order.sourcePaymentMethod = 'PayU';

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot['sourcePaymentMethod']).toBe('PayU');
    });

    it('should leave the source gateway id absent when the source reported none (#3774)', async () => {
      const order = createMockOrder();
      expect(order.sourcePaymentMethod).toBeUndefined();

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot).not.toHaveProperty('sourcePaymentMethod');
    });

    it('should warn, and still persist, when the payment facts contradict each other (#3294)', async () => {
      const warnSpy = jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
      const order = createMockOrder();
      order.paymentMethod = 'online';
      order.codToCollect = { amount: '10.00', currency: 'PLN' };

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      // Reported, never thrown: the order is the fact, the contradiction a defect.
      expect(repository.upsertWithLineItems).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('cod-amount-without-cod-method')
      );
    });

    it('should warn once per order and log repeats of the same contradiction at debug (#3294)', async () => {
      const warnSpy = jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
      const debugSpy = jest.spyOn(service['logger'], 'debug').mockImplementation(() => undefined);
      const order = createMockOrder();
      order.paymentMethod = 'online';
      order.codToCollect = { amount: '10.00', currency: 'PLN' };

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-1');
      await service.persistOrder(order, 'source-connection-123', 'event-2');

      const contradictionWarns = warnSpy.mock.calls.filter(([msg]) =>
        String(msg).includes('order_payment_facts_contradictory')
      );
      expect(contradictionWarns).toHaveLength(1);
      expect(debugSpy).toHaveBeenCalledWith(
        expect.stringContaining('order_payment_facts_contradictory')
      );
    });

    it('should stay quiet when the payment facts agree (#3294)', async () => {
      const warnSpy = jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
      const order = createMockOrder();
      order.paymentMethod = 'cash_on_delivery';
      order.paymentStatus = 'cod';
      order.codToCollect = { amount: '10.00', currency: 'PLN' };

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      expect(warnSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('order_payment_facts_contradictory')
      );
    });

    it('should keep an explicit unknown payment method as reported (#3294)', async () => {
      const order = createMockOrder();
      order.paymentMethod = 'unknown';

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot['paymentMethod']).toBe('unknown');
      expect(callArg.paymentMethodOrUnknown).toBe('unknown');
    });

    it('should denormalize the buyer tax id from the billing address (#2599)', async () => {
      const order = createMockOrder();
      order.billingAddress = { ...order.billingAddress!, taxId: '1234567890' };

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.buyerTaxId).toBe('1234567890');
    });

    it('should encode an asserted-none buyer tax id as the empty string, not NULL (#2599)', async () => {
      const order = createMockOrder();
      order.billingAddress = { ...order.billingAddress!, taxId: null };

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.buyerTaxId).toBe('');
    });

    it('should leave the buyer tax id NULL when no address asserted one (#2599)', async () => {
      const order = createMockOrder();
      expect(order.billingAddress?.taxId).toBeUndefined();

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.buyerTaxId).toBeNull();
    });

    it('should encode the three buyer note states and write hasBuyerNote (#3538)', async () => {
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      const withText = { ...createMockOrder(), buyerNote: '  No receipt in the box  ' };
      await service.persistOrder(withText, 'source-connection-123', 'event-1');
      const none = { ...createMockOrder(), buyerNote: null };
      await service.persistOrder(none, 'source-connection-123', 'event-2');
      const unknown = createMockOrder();
      await service.persistOrder(unknown, 'source-connection-123', 'event-3');

      const [textRecord, noneRecord, unknownRecord] = repository.upsertWithLineItems.mock.calls.map(
        ([record]) => record
      );
      expect(textRecord.buyerNote).toBe('No receipt in the box');
      expect(textRecord.hasBuyerNote).toBe(true);
      expect(noneRecord.buyerNote).toBe('');
      expect(noneRecord.hasBuyerNote).toBe(false);
      expect(unknownRecord.buyerNote).toBeNull();
      expect(unknownRecord.hasBuyerNote).toBe(false);
      expect(unknownRecord.buyerNoteState).toBeUndefined();
    });

    it('should never put the buyer note text into the snapshot (#3538)', async () => {
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(
        { ...createMockOrder(), buyerNote: 'call 123 456 789' },
        'source-connection-123',
        'event-1'
      );

      const [record] = repository.upsertWithLineItems.mock.calls[0];
      expect(JSON.stringify(record.orderSnapshot)).not.toContain('123 456 789');
    });

    it('should denormalize the upper-cased shipping and billing country (#3538)', async () => {
      const order = createMockOrder();
      order.shippingAddress = { ...order.shippingAddress!, country: ' pl ' };
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-1');

      const [record] = repository.upsertWithLineItems.mock.calls[0];
      expect(record.shippingCountry).toBe('PL');
      expect(record.billingCountry).toBe('US');
    });

    it('should leave a country unknown when its address is absent (#3538)', async () => {
      const order = createMockOrder();
      delete order.billingAddress;
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-1');

      const [record] = repository.upsertWithLineItems.mock.calls[0];
      expect(record.billingCountry).toBeNull();
    });

    it('should count the earlier orders of the resolved customer (#3538)', async () => {
      repository.countEarlierOrdersForCustomer.mockResolvedValue(3);
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(createMockOrder(), 'source-connection-123', 'event-1');

      const [record] = repository.upsertWithLineItems.mock.calls[0];
      expect(record.buyerOrderCount).toBe(3);
      expect(repository.countEarlierOrdersForCustomer).toHaveBeenCalledWith(
        'customer-456',
        'order-123',
        expect.any(Date)
      );
    });

    it('should count against the stored first-seen instant when the source has no placedAt (B-7)', async () => {
      const firstSeen = new Date('2026-01-01T00:00:00.000Z');
      repository.findById.mockResolvedValue({ createdAt: firstSeen } as OrderRecord);
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(createMockOrder(), 'source-connection-123', 'event-1');

      expect(repository.countEarlierOrdersForCustomer).toHaveBeenCalledWith(
        'customer-456',
        'order-123',
        firstSeen
      );
    });

    it('should leave the order count unknown for an order with no customer (#3538)', async () => {
      const order = { ...createMockOrder(), customerId: undefined };
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-1');

      const [record] = repository.upsertWithLineItems.mock.calls[0];
      expect(record.buyerOrderCount).toBeNull();
      expect(repository.countEarlierOrdersForCustomer).not.toHaveBeenCalled();
    });

    it('should keep the order when the earlier-order count fails (#3538)', async () => {
      repository.countEarlierOrdersForCustomer.mockRejectedValue(new Error('db down'));
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(createMockOrder(), 'source-connection-123', 'event-1');

      const [record] = repository.upsertWithLineItems.mock.calls[0];
      expect(record.buyerOrderCount).toBeNull();
    });

    it('should stamp the shipping-address hash from the un-redacted address (#2395)', async () => {
      const order = createMockOrder();
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.shippingAddressHash).toEqual(expect.any(String));
      expect(callArg.shippingAddressHash).not.toBe('');
    });

    it('should leave the shipping-address hash null when the order has no shipping address (#2395)', async () => {
      const order = createMockOrder();
      order.shippingAddress = undefined as never;
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.shippingAddressHash).toBeNull();
    });

    // The blank-hash guard ("a blank string is itself a shared grouping key") is
    // asserted where it actually protects routing rather than mocked into being
    // here: `routing-ship-to.types.spec.ts` covers it against `buildRoutingShipTo`,
    // which is the function that decides whether a hash is forwarded to a router.
    // Driving it from this suite needed a module mock of the shared config
    // barrel purely to make a real hash return whitespace, which is machinery in
    // service of a case the production hash cannot produce.

    it('should serialise Order.placedAt into the snapshot as an ISO string when present (#926)', async () => {
      const order = createMockOrder();
      order.placedAt = new Date('2026-05-31T16:00:00.000Z');

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot['placedAt']).toBe('2026-05-31T16:00:00.000Z');
    });

    it('should omit placedAt from the snapshot when the Order does not carry it (#926)', async () => {
      const order = createMockOrder();
      expect(order.placedAt).toBeUndefined();

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot).not.toHaveProperty('placedAt');
    });

    it('should serialise Order.customerEmail into the snapshot when present (#948)', async () => {
      const order = createMockOrder();
      order.customerEmail = 'buyer@example.com';

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot['customerEmail']).toBe('buyer@example.com');
    });

    it('should omit customerEmail from the snapshot when the Order does not carry it (#948)', async () => {
      const order = createMockOrder();
      expect(order.customerEmail).toBeUndefined();

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot).not.toHaveProperty('customerEmail');
    });

    it('should serialise Order.shipping and pickupPoint into the snapshot when present (#952)', async () => {
      const order = createMockOrder();
      order.shipping = { methodId: 'allegro-courier-1', methodName: 'Kurier DPD' };
      order.pickupPoint = { id: 'POZ08A', name: 'Paczkomat POZ08A' };

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot['shipping']).toEqual({
        methodId: 'allegro-courier-1',
        methodName: 'Kurier DPD',
      });
      expect(callArg.orderSnapshot['pickupPoint']).toEqual({
        id: 'POZ08A',
        name: 'Paczkomat POZ08A',
      });
    });

    it('should omit shipping and pickupPoint from the snapshot when the Order does not carry them (#952)', async () => {
      const order = createMockOrder();
      expect(order.shipping).toBeUndefined();
      expect(order.pickupPoint).toBeUndefined();

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot).not.toHaveProperty('shipping');
      expect(callArg.orderSnapshot).not.toHaveProperty('pickupPoint');
    });

    describe('order analytics read-model derivation (#1985)', () => {
      it('derives the 4 scalars from order.totals/placedAt onto the OrderRecord passed to upsertWithLineItems', async () => {
        const order = createMockOrder();
        order.placedAt = new Date('2026-05-31T16:00:00.000Z');
        order.totals.currency = 'PLN';
        order.totals.taxTreatment = 'inclusive';
        order.totals.total = 31.38;

        repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

        await service.persistOrder(order, 'source-connection-123', 'event-456');

        const [callArg] = repository.upsertWithLineItems.mock.calls[0];
        expect(callArg.placedAt).toEqual(new Date('2026-05-31T16:00:00.000Z'));
        expect(callArg.currency).toBe('PLN');
        expect(callArg.taxTreatment).toBe('inclusive');
        expect(callArg.totalAmount).toBe(31.38);
      });

      it('degrades taxTreatment/placedAt to null when the order does not carry them', async () => {
        const order = createMockOrder();
        expect(order.placedAt).toBeUndefined();
        expect(order.totals.taxTreatment).toBeUndefined();

        repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

        await service.persistOrder(order, 'source-connection-123', 'event-456');

        const [callArg] = repository.upsertWithLineItems.mock.calls[0];
        expect(callArg.placedAt).toBeNull();
        expect(callArg.taxTreatment).toBeNull();
      });

      it('derives one line item per order item and passes them as the 2nd argument', async () => {
        const order = createMockOrder();

        repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

        await service.persistOrder(order, 'source-connection-123', 'event-456');

        const [, lineItems] = repository.upsertWithLineItems.mock.calls[0];
        expect(lineItems).toEqual([
          {
            lineNumber: 0,
            productId: 'product-1',
            variantId: 'variant-1',
            quantity: 2,
            unitPrice: 10.99,
            sourceConnectionId: 'source-connection-123',
            placedAt: null,
            // #2250 - the snapshot line carried no rate, so the transcribed row
            // carries none. No default: a row that disagreed with the snapshot
            // it copies would be worse than an empty one.
            taxRate: null,
            taxSource: null,
            taxRateReadAt: null,
            // #3588 (D27) - no candidate was supplied, so the line is `not-recorded`, never zero.
            cost: { costState: 'not-recorded', unitCostNet: null, unitCostCurrency: null },
          },
        ]);
      });
    });
  });

  describe('persistOrder - PII disabled', () => {
    beforeEach(() => {
      process.env.OL_STORE_PII = 'false';
      service = new OrderRecordService(
        repository,
        fxStamp,
        lineItemRepository,
        reportingCurrencySettings,
        automationEmission,
        cancellationSignalRepository
      );
    });

    it('should store no buyer tax id at all when PII storage is disabled (#2599)', async () => {
      const order = createMockOrder();
      order.billingAddress = { ...order.billingAddress!, taxId: '1234567890' };

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.buyerTaxId).toBeNull();
      expect(callArg.orderSnapshot.billingAddress).not.toHaveProperty('taxId');
    });

    it('should not store the buyer note text but still write hasBuyerNote and the countries (#3538)', async () => {
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(
        { ...createMockOrder(), buyerNote: 'call me on 123 456 789' },
        'source-connection-123',
        'event-456'
      );

      const [record] = repository.upsertWithLineItems.mock.calls[0];
      expect(record.buyerNote).toBeNull();
      expect(record.hasBuyerNote).toBe(true);
      expect(record.shippingCountry).toBe('US');
    });

    it('should still stamp the shipping-address hash when PII storage is disabled (#2395)', async () => {
      // The whole point: `RoutingShipTo`'s degraded arm serves exactly this
      // deployment, so the hash must NOT be PII-gated the way `buyerTaxId` is.
      // It is also derived from the LIVE address, so it must not collapse to
      // the one-hash-per-country value that hashing the redacted snapshot
      // would produce - assert it differs between two distinct addresses in
      // the same country.
      const order = createMockOrder();
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');
      const first = repository.upsertWithLineItems.mock.calls[0][0].shippingAddressHash;
      expect(first).toEqual(expect.any(String));
      expect(first).not.toBe('');

      const other = createMockOrder();
      other.shippingAddress = {
        ...other.shippingAddress!,
        address1: 'Somewhere Else 999',
        city: 'Gdansk',
        postalCode: '80-001',
      };
      repository.upsertWithLineItems.mockClear();
      await service.persistOrder(other, 'source-connection-123', 'event-457');
      expect(repository.upsertWithLineItems.mock.calls[0][0].shippingAddressHash).not.toBe(first);
    });

    it('should persist order with sanitized addresses when PII storage is disabled', async () => {
      const order = createMockOrder();
      const sourceConnectionId = 'source-connection-123';
      const sourceEventId = 'event-456';

      const expectedOrderRecord = new OrderRecord(
        order.id,
        order.customerId || null,
        sourceConnectionId,
        sourceEventId,
        expect.objectContaining({
          id: order.id,
          orderNumber: order.orderNumber,
        }),
        [],
        'ready',
        expect.any(Date),
        expect.any(Date)
      );

      repository.upsertWithLineItems.mockResolvedValue(expectedOrderRecord);

      const result = await service.persistOrder(order, sourceConnectionId, sourceEventId);

      expect(result).toBe(expectedOrderRecord);
      expect(repository.upsertWithLineItems).toHaveBeenCalledTimes(1);
      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot.shippingAddress).toEqual({
        address1: '[REDACTED]',
        city: '[REDACTED]',
        postalCode: '[REDACTED]',
        country: 'US',
      });
      expect(callArg.orderSnapshot.billingAddress).toEqual({
        address1: '[REDACTED]',
        city: '[REDACTED]',
        postalCode: '[REDACTED]',
        country: 'US',
      });
    });

    it('should handle missing addresses gracefully', async () => {
      const order = createMockOrder();
      order.shippingAddress = undefined;
      order.billingAddress = undefined;

      const sourceConnectionId = 'source-connection-123';
      const sourceEventId = 'event-456';

      const expectedOrderRecord = new OrderRecord(
        order.id,
        order.customerId || null,
        sourceConnectionId,
        sourceEventId,
        expect.objectContaining({
          id: order.id,
        }),
        [],
        'ready',
        expect.any(Date),
        expect.any(Date)
      );

      repository.upsertWithLineItems.mockResolvedValue(expectedOrderRecord);

      const result = await service.persistOrder(order, sourceConnectionId, sourceEventId);

      expect(result).toBe(expectedOrderRecord);
      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot.shippingAddress).toBeUndefined();
      expect(callArg.orderSnapshot.billingAddress).toBeUndefined();
    });

    it('should omit customerEmail under hash-only PII mode even when present (#948)', async () => {
      const order = createMockOrder();
      order.customerEmail = 'buyer@example.com';

      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.orderSnapshot).not.toHaveProperty('customerEmail');
    });
  });

  describe('persistOrder — cancellation recorded via markCancelled (#1984)', () => {
    beforeEach(() => {
      process.env.OL_STORE_PII = 'true';
      service = new OrderRecordService(
        repository,
        fxStamp,
        lineItemRepository,
        reportingCurrencySettings,
        automationEmission,
        cancellationSignalRepository
      );
    });

    it('never constructs the OrderRecord passed to upsertWithLineItems() with a non-null cancelledAt, even for a cancelled order', async () => {
      // The domain OrderRecord built here always defaults cancelledAt to null
      // (persistOrder never threads order.status into the constructor) —
      // markCancelled (asserted in the next test) is the sole writer. This
      // guards against a future regression where someone "helpfully" starts
      // passing a derived cancelledAt into the constructor, which would let
      // upsertWithLineItems()'s full-object save() race markCancelled's atomic
      // COALESCE update — see the toOrm comment on OrderRecordRepository.
      const order = createMockOrder();
      order.status = 'cancelled';
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);
      repository.findById.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(order, 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.cancelledAt).toBeNull();
    });

    it('calls markCancelled with (approximately) now for a cancelled order, AFTER upsertWithLineItems', async () => {
      const order = createMockOrder();
      order.status = 'cancelled';
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);
      repository.findById.mockResolvedValue({} as OrderRecord);

      const before = new Date();
      await service.persistOrder(order, 'source-connection-123', 'event-456');
      const after = new Date();

      expect(repository.markCancelled).toHaveBeenCalledTimes(1);
      const [calledId, calledAt] = repository.markCancelled.mock.calls[0];
      expect(calledId).toBe(order.id);
      expect(calledAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(calledAt.getTime()).toBeLessThanOrEqual(after.getTime());
      const upsertOrder = repository.upsertWithLineItems.mock.invocationCallOrder[0];
      const markCancelledOrder = repository.markCancelled.mock.invocationCallOrder[0];
      expect(upsertOrder).toBeLessThan(markCancelledOrder);
    });

    it('returns the re-fetched record so the caller sees the recorded cancellation', async () => {
      const order = createMockOrder();
      order.status = 'cancelled';
      const refetched = { cancelledAt: new Date() } as unknown as OrderRecord;
      repository.upsertWithLineItems.mockResolvedValue({ cancelledAt: null } as unknown as OrderRecord);
      repository.markCancelled.mockResolvedValue(true);
      repository.findById.mockResolvedValue(refetched);

      const result = await service.persistOrder(order, 'source-connection-123', 'event-456');

      expect(result).toBe(refetched);
    });

    it('re-reads the record when markCancelled reports no transition (already stamped), because upsert never carries cancelledAt', async () => {
      const order = createMockOrder();
      order.status = 'cancelled';
      const saved = { cancelledAt: null } as unknown as OrderRecord;
      const stamped = { cancelledAt: new Date('2026-08-01T00:00:00Z') } as unknown as OrderRecord;
      repository.upsertWithLineItems.mockResolvedValue(saved);
      repository.markCancelled.mockResolvedValue(false);
      repository.findById.mockResolvedValue(stamped);

      const result = await service.persistOrder(order, 'source-connection-123', 'event-456');

      expect(result).toBe(stamped);
    });

    it('does not call markCancelled or re-fetch for a non-cancelled order', async () => {
      const order = createMockOrder();
      order.status = 'pending';
      order.placedAt = new Date('2026-01-01');
      const saved = {} as OrderRecord;
      repository.upsertWithLineItems.mockResolvedValue(saved);

      const result = await service.persistOrder(order, 'source-connection-123', 'event-456');

      expect(repository.markCancelled).not.toHaveBeenCalled();
      expect(repository.findById).not.toHaveBeenCalled();
      expect(result).toBe(saved);
    });
  });

  describe('persistOrder - fulfillment rollup left to updateFulfillmentState (#2101)', () => {
    beforeEach(() => {
      process.env.OL_STORE_PII = 'true';
      service = new OrderRecordService(
        repository,
        fxStamp,
        lineItemRepository,
        reportingCurrencySettings,
        automationEmission,
        cancellationSignalRepository
      );
    });

    it('never constructs the OrderRecord passed to upsertWithLineItems() with a fulfillment state', async () => {
      // No order source reports a fulfillment state, so the ingestion path must
      // leave the field at its null default. Passing a derived value here would
      // let the upsert's full-object save() reset the rollup the shipping
      // context committed out-of-band - see the toOrm comment in
      // OrderRecordRepository.
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(createMockOrder(), 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.fulfillmentState).toBeNull();
    });
  });

  describe('persist paths - destination sync state left to updateSyncStatus (#2140)', () => {
    beforeEach(() => {
      process.env.OL_STORE_PII = 'true';
      service = new OrderRecordService(
        repository,
        fxStamp,
        lineItemRepository,
        reportingCurrencySettings,
        automationEmission,
        cancellationSignalRepository
      );
    });

    it('never constructs the OrderRecord passed to upsertWithLineItems() with sync state', async () => {
      // No order source reports OL's own destination sync state. The empty
      // arrays here are the ingestion path declining to have an opinion; the
      // upsert then omits both columns so a re-ingestion cannot erase what
      // updateSyncStatus committed - see the toOrm comment in
      // OrderRecordRepository.
      repository.upsertWithLineItems.mockResolvedValue({} as OrderRecord);

      await service.persistOrder(createMockOrder(), 'source-connection-123', 'event-456');

      const [callArg] = repository.upsertWithLineItems.mock.calls[0];
      expect(callArg.syncStatus).toEqual([]);
      expect(callArg.syncAttempts).toEqual([]);
    });

    it('never constructs the snapshot OrderRecord with sync state either', async () => {
      repository.upsert.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(
        createMockIncomingOrder(),
        'ol_order_abc123',
        null,
        'source-connection-123',
        'event-456'
      );

      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.syncStatus).toEqual([]);
      expect(callArg.syncAttempts).toEqual([]);
    });
  });

  describe('persistIncomingSnapshot', () => {
    beforeEach(() => {
      process.env.OL_STORE_PII = 'true';
      service = new OrderRecordService(
        repository,
        fxStamp,
        lineItemRepository,
        reportingCurrencySettings,
        automationEmission,
        cancellationSignalRepository
      );
    });

    it('should persist incoming snapshot with awaiting_mapping status', async () => {
      const incoming = createMockIncomingOrder();
      const internalOrderId = 'ol_order_abc123';
      const customerId = 'ol_customer_xyz';
      const sourceConnectionId = 'conn-123';
      const sourceEventId = 'event-456';

      const expectedRecord = new OrderRecord(
        internalOrderId,
        customerId,
        sourceConnectionId,
        sourceEventId,
        expect.objectContaining({ externalOrderId: incoming.externalOrderId }),
        [],
        'awaiting_mapping',
        expect.any(Date),
        expect.any(Date)
      );

      repository.upsert.mockResolvedValue(expectedRecord);

      const result = await service.persistIncomingSnapshot(
        incoming,
        internalOrderId,
        customerId,
        sourceConnectionId,
        sourceEventId
      );

      expect(result).toBe(expectedRecord);
      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.recordStatus).toBe('awaiting_mapping');
      expect(callArg.orderSnapshot['externalOrderId']).toBe(incoming.externalOrderId);
      expect(callArg.orderSnapshot['items']).toEqual(incoming.items);
    });

    it('should pass incoming.placedAt through into the raw snapshot when present (#926)', async () => {
      const incoming = { ...createMockIncomingOrder(), placedAt: '2026-05-31T16:00:00.000Z' };

      repository.upsert.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-1', 'evt-1');

      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.orderSnapshot['placedAt']).toBe('2026-05-31T16:00:00.000Z');
    });

    it('should omit placedAt from the raw snapshot when incoming does not carry it (#926)', async () => {
      const incoming = createMockIncomingOrder();
      expect(incoming.placedAt).toBeUndefined();

      repository.upsert.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-1', 'evt-1');

      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.orderSnapshot).not.toHaveProperty('placedAt');
    });

    it('should sanitize addresses in snapshot when PII is disabled', async () => {
      process.env.OL_STORE_PII = 'false';
      service = new OrderRecordService(
        repository,
        fxStamp,
        lineItemRepository,
        reportingCurrencySettings,
        automationEmission,
        cancellationSignalRepository
      );

      const incoming = createMockIncomingOrder();
      const expectedRecord = new OrderRecord(
        'ol_order_abc',
        null,
        'conn-123',
        null,
        expect.objectContaining({}),
        [],
        'awaiting_mapping',
        expect.any(Date),
        expect.any(Date)
      );
      repository.upsert.mockResolvedValue(expectedRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.orderSnapshot['shippingAddress']).toEqual({
        address1: '[REDACTED]',
        city: '[REDACTED]',
        postalCode: '[REDACTED]',
        country: 'US',
      });
    });

    it('should serialise IncomingOrder.deliverySmart into the snapshot when present (#738)', async () => {
      const incoming = createMockIncomingOrder();
      incoming.deliverySmart = false;

      repository.upsert.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.orderSnapshot['deliverySmart']).toBe(false);
    });

    it('should serialise IncomingOrder.fulfilledBySource into the awaiting-mapping snapshot only when asserted (#3636)', async () => {
      repository.upsert.mockResolvedValue({} as OrderRecord);

      const asserted = createMockIncomingOrder();
      asserted.fulfilledBySource = true;
      await service.persistIncomingSnapshot(asserted, 'ol_order_abc', null, 'conn-123', null);
      expect(repository.upsert.mock.calls[0][0].orderSnapshot['fulfilledBySource']).toBe(true);

      await service.persistIncomingSnapshot(
        createMockIncomingOrder(),
        'ol_order_abc',
        null,
        'conn-123',
        null
      );
      expect(repository.upsert.mock.calls[1][0].orderSnapshot).not.toHaveProperty(
        'fulfilledBySource'
      );
    });

    it('should omit deliverySmart from the snapshot when IncomingOrder does not carry it (#738)', async () => {
      const incoming = createMockIncomingOrder();
      expect(incoming.deliverySmart).toBeUndefined();

      repository.upsert.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.orderSnapshot).not.toHaveProperty('deliverySmart');
    });

    it('should serialise IncomingOrder.customerEmail into the snapshot when present (#948)', async () => {
      const incoming = createMockIncomingOrder(); // carries customerEmail

      repository.upsert.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.orderSnapshot['customerEmail']).toBe('buyer@example.com');
    });

    it('should omit customerEmail from the snapshot when IncomingOrder does not carry it (#948)', async () => {
      const incoming = { ...createMockIncomingOrder(), customerEmail: undefined };

      repository.upsert.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.orderSnapshot).not.toHaveProperty('customerEmail');
    });

    it('should omit customerEmail from the snapshot under hash-only PII mode (#948)', async () => {
      process.env.OL_STORE_PII = 'false';
      service = new OrderRecordService(
        repository,
        fxStamp,
        lineItemRepository,
        reportingCurrencySettings,
        automationEmission,
        cancellationSignalRepository
      );

      const incoming = createMockIncomingOrder();
      repository.upsert.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.orderSnapshot).not.toHaveProperty('customerEmail');
    });

    it('should serialise IncomingOrder.shipping and pickupPoint into the snapshot when present (#952)', async () => {
      const incoming = {
        ...createMockIncomingOrder(),
        shipping: { methodId: 'allegro-courier-1', methodName: 'Kurier DPD' },
        pickupPoint: { id: 'POZ08A', name: 'Paczkomat POZ08A' },
      };

      repository.upsert.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.orderSnapshot['shipping']).toEqual({
        methodId: 'allegro-courier-1',
        methodName: 'Kurier DPD',
      });
      expect(callArg.orderSnapshot['pickupPoint']).toEqual({
        id: 'POZ08A',
        name: 'Paczkomat POZ08A',
      });
    });

    it('should omit shipping and pickupPoint from the snapshot when IncomingOrder does not carry them (#952)', async () => {
      const incoming = createMockIncomingOrder();
      expect(incoming.shipping).toBeUndefined();
      expect(incoming.pickupPoint).toBeUndefined();

      repository.upsert.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.orderSnapshot).not.toHaveProperty('shipping');
      expect(callArg.orderSnapshot).not.toHaveProperty('pickupPoint');
    });
  });

  describe('persistIncomingSnapshot — cancellation recorded via markCancelled (#1984)', () => {
    beforeEach(() => {
      process.env.OL_STORE_PII = 'true';
      service = new OrderRecordService(
        repository,
        fxStamp,
        lineItemRepository,
        reportingCurrencySettings,
        automationEmission,
        cancellationSignalRepository
      );
    });

    it('never constructs the OrderRecord passed to upsert() with a non-null cancelledAt, even for a cancelled order', async () => {
      const incoming = createMockIncomingOrder();
      incoming.status = 'cancelled';
      repository.upsert.mockResolvedValue({} as OrderRecord);
      repository.findById.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      const callArg = repository.upsert.mock.calls[0][0];
      expect(callArg.cancelledAt).toBeNull();
    });

    it('calls markCancelled AFTER upsert for a cancelled order whose items have not resolved yet', async () => {
      const incoming = createMockIncomingOrder();
      incoming.status = 'cancelled';
      repository.upsert.mockResolvedValue({} as OrderRecord);
      repository.findById.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      expect(repository.markCancelled).toHaveBeenCalledWith('ol_order_abc', expect.any(Date));
      const upsertOrder = repository.upsert.mock.invocationCallOrder[0];
      const markCancelledOrder = repository.markCancelled.mock.invocationCallOrder[0];
      expect(upsertOrder).toBeLessThan(markCancelledOrder);
    });

    it('does not call markCancelled for a non-cancelled order', async () => {
      const incoming = createMockIncomingOrder();
      incoming.status = 'pending';
      repository.upsert.mockResolvedValue({} as OrderRecord);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      expect(repository.markCancelled).not.toHaveBeenCalled();
    });
  });

  describe('persistIncomingSnapshot — consuming the early-cancellation signal (#2069)', () => {
    beforeEach(() => {
      process.env.OL_STORE_PII = 'true';
      service = new OrderRecordService(
        repository,
        fxStamp,
        lineItemRepository,
        reportingCurrencySettings,
        automationEmission,
        cancellationSignalRepository
      );
    });

    it('consumes the signal keyed on (sourceConnectionId, incoming.externalOrderId)', async () => {
      const incoming = createMockIncomingOrder();
      incoming.status = 'pending';
      repository.upsert.mockResolvedValue({} as OrderRecord);
      cancellationSignalRepository.consume.mockResolvedValue(null);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      expect(cancellationSignalRepository.consume).toHaveBeenCalledWith(
        'conn-123',
        incoming.externalOrderId
      );
    });

    it('marks the order cancelled with the SIGNAL instant (not now) when a signal exists and the incoming order is not itself reported cancelled', async () => {
      const incoming = createMockIncomingOrder();
      incoming.status = 'pending';
      const signalCancelledAt = new Date('2026-08-01T10:00:00.000Z');
      repository.upsert.mockResolvedValue({} as OrderRecord);
      repository.findById.mockResolvedValue({} as OrderRecord);
      cancellationSignalRepository.consume.mockResolvedValue(signalCancelledAt);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      expect(repository.markCancelled).toHaveBeenCalledWith('ol_order_abc', signalCancelledAt);
    });

    it('does not call markCancelled when no signal exists and the order is not cancelled (regression guard, byte-for-byte pre-#2069 behavior)', async () => {
      const incoming = createMockIncomingOrder();
      incoming.status = 'pending';
      repository.upsert.mockResolvedValue({} as OrderRecord);
      cancellationSignalRepository.consume.mockResolvedValue(null);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      expect(repository.markCancelled).not.toHaveBeenCalled();
    });

    it('calls markCancelled exactly once — never twice — when a signal exists AND incoming.status is already cancelled, preferring the signal instant', async () => {
      const incoming = createMockIncomingOrder();
      incoming.status = 'cancelled';
      const signalCancelledAt = new Date('2026-08-01T10:00:00.000Z');
      repository.upsert.mockResolvedValue({} as OrderRecord);
      repository.findById.mockResolvedValue({} as OrderRecord);
      cancellationSignalRepository.consume.mockResolvedValue(signalCancelledAt);

      await service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null);

      expect(repository.markCancelled).toHaveBeenCalledTimes(1);
      expect(repository.markCancelled).toHaveBeenCalledWith('ol_order_abc', signalCancelledAt);
    });

    it('runs consume() AFTER the snapshot upsert, so a failed upsert never consumes the signal', async () => {
      const incoming = createMockIncomingOrder();
      incoming.status = 'pending';
      repository.upsert.mockRejectedValue(new Error('db unavailable'));

      await expect(
        service.persistIncomingSnapshot(incoming, 'ol_order_abc', null, 'conn-123', null)
      ).rejects.toThrow('db unavailable');

      expect(cancellationSignalRepository.consume).not.toHaveBeenCalled();
    });
  });

  describe('recordEarlyCancellationSignal (#2069)', () => {
    beforeEach(() => {
      service = new OrderRecordService(
        repository,
        fxStamp,
        lineItemRepository,
        reportingCurrencySettings,
        automationEmission,
        cancellationSignalRepository
      );
    });

    it('delegates to the repository verbatim', async () => {
      const cancelledAt = new Date('2026-08-01T10:00:00.000Z');

      await service.recordEarlyCancellationSignal('conn-123', 'ext-order-1', cancelledAt);

      expect(cancellationSignalRepository.record).toHaveBeenCalledWith(
        'conn-123',
        'ext-order-1',
        cancelledAt
      );
    });
  });

  describe('updateSyncStatus', () => {
    const FROZEN_NOW = new Date('2026-04-30T11:22:33.000Z');

    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(FROZEN_NOW);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should pass through status and stamp attemptedAt with the current time', async () => {
      const internalOrderId = 'order-123';
      const destinationConnectionId = 'dest-connection-456';
      const status: OrderSyncStatus = {
        destinationConnectionId,
        status: 'synced',
        syncedAt: new Date('2026-04-30T11:22:33.000Z'),
        externalOrderId: 'external-order-789',
        externalOrderNumber: 'EXT-001',
      };

      repository.updateSyncStatus.mockResolvedValue();

      await service.updateSyncStatus(internalOrderId, destinationConnectionId, status);

      expect(repository.updateSyncStatus).toHaveBeenCalledWith(
        internalOrderId,
        destinationConnectionId,
        status,
        {
          destinationConnectionId,
          status: 'synced',
          attemptedAt: FROZEN_NOW,
          error: undefined,
          externalOrderId: 'external-order-789',
          externalOrderNumber: 'EXT-001',
        }
      );
    });

    it('should propagate the error onto the attempt for failed status', async () => {
      const internalOrderId = 'order-123';
      const destinationConnectionId = 'dest-connection-456';
      const status: OrderSyncStatus = {
        destinationConnectionId,
        status: 'failed',
        error: 'Sync failed: Connection timeout',
      };

      repository.updateSyncStatus.mockResolvedValue();

      await service.updateSyncStatus(internalOrderId, destinationConnectionId, status);

      expect(repository.updateSyncStatus).toHaveBeenCalledWith(
        internalOrderId,
        destinationConnectionId,
        status,
        expect.objectContaining({
          destinationConnectionId,
          status: 'failed',
          attemptedAt: FROZEN_NOW,
          error: 'Sync failed: Connection timeout',
        })
      );
    });
  });

  describe('getOrderRecord', () => {
    it('should retrieve order record by ID', async () => {
      const internalOrderId = 'order-123';
      const expectedRecord = new OrderRecord(
        internalOrderId,
        'customer-456',
        'source-connection-123',
        'event-456',
        { id: internalOrderId },
        [],
        'ready',
        new Date(),
        new Date()
      );

      repository.findById.mockResolvedValue(expectedRecord);

      const result = await service.getOrderRecord(internalOrderId);

      expect(result).toBe(expectedRecord);
      expect(repository.findById).toHaveBeenCalledWith(internalOrderId);
    });

    it('should return null when order record not found', async () => {
      const internalOrderId = 'non-existent-order';

      repository.findById.mockResolvedValue(null);

      const result = await service.getOrderRecord(internalOrderId);

      expect(result).toBeNull();
      expect(repository.findById).toHaveBeenCalledWith(internalOrderId);
    });
  });

  describe('findByIds (#1995)', () => {
    it('delegates to the repository as a pure passthrough', async () => {
      const records = [
        new OrderRecord(
          'order-123',
          'customer-456',
          'source-connection-123',
          'event-456',
          { id: 'order-123' },
          [],
          'ready',
          new Date(),
          new Date()
        ),
      ];
      repository.findByIds.mockResolvedValue(records);

      const result = await service.findByIds(['order-123', 'order-456']);

      expect(result).toBe(records);
      expect(repository.findByIds).toHaveBeenCalledWith(['order-123', 'order-456']);
    });
  });

  describe('getDeliveryCountryFacts (#3907)', () => {
    it('should delegate to the repository with the connection and window when called', async () => {
      const facts = [
        { country: 'PL', orders: 2, ratesSeen: ['23'], currency: 'PLN', example: null },
      ];
      repository.getDeliveryCountryFacts.mockResolvedValue(facts);
      const since = new Date('2026-07-31T10:00:00.000Z');

      const result = await service.getDeliveryCountryFacts('conn-1', since);

      expect(result).toBe(facts);
      expect(repository.getDeliveryCountryFacts).toHaveBeenCalledWith('conn-1', since);
    });
  });

  describe('discoverSalesDocumentMarkets (#2518, ADR-066)', () => {
    it('reports the window it applied and derives `since` from it', async () => {
      repository.countOrdersByRoutingCountrySince.mockResolvedValue([]);

      const result = await service.discoverSalesDocumentMarkets(
        new Date('2026-08-30T10:00:00.000Z'),
      );

      expect(result.windowDays).toBe(30);
      expect(result.since).toBe('2026-07-31T10:00:00.000Z');
      expect(repository.countOrdersByRoutingCountrySince).toHaveBeenCalledWith(
        new Date('2026-07-31T10:00:00.000Z'),
      );
    });

    it('returns configured and unconfigured markets alike, most orders first', async () => {
      repository.countOrdersByRoutingCountrySince.mockResolvedValue([
        { country: 'PL', orderCount: 47, waitingCount: 5 },
        { country: 'DE', orderCount: 12, waitingCount: 0 },
        { country: 'CZ', orderCount: 6, waitingCount: 2 },
      ]);

      const result = await service.discoverSalesDocumentMarkets(new Date());

      // No `configured` / `hasTemplate` flag: classification is the caller's
      // job, so this read cannot become a second source of truth for it.
      expect(result.markets).toEqual([
        { country: 'PL', orderCount: 47, waitingCount: 5 },
        { country: 'DE', orderCount: 12, waitingCount: 0 },
        { country: 'CZ', orderCount: 6, waitingCount: 2 },
      ]);
    });

    it('reports no markets on an instance with no orders in the window', async () => {
      repository.countOrdersByRoutingCountrySince.mockResolvedValue([]);

      const result = await service.discoverSalesDocumentMarkets(new Date());

      // A brand-new install is a legitimate state, not an error.
      expect(result.markets).toEqual([]);
    });

    it('issues ONE read, never one per country', async () => {
      repository.countOrdersByRoutingCountrySince.mockResolvedValue([
        { country: 'PL', orderCount: 47, waitingCount: 5 },
        { country: 'DE', orderCount: 12, waitingCount: 0 },
      ]);

      await service.discoverSalesDocumentMarkets(new Date());

      expect(repository.countOrdersByRoutingCountrySince).toHaveBeenCalledTimes(1);
    });

    it('writes nothing', async () => {
      repository.countOrdersByRoutingCountrySince.mockResolvedValue([]);

      await service.discoverSalesDocumentMarkets(new Date());

      // Discovery must never create routing on its own (ADR-066 decision 1).
      expect(repository.upsert).not.toHaveBeenCalled();
      expect(repository.upsertWithLineItems).not.toHaveBeenCalled();
      expect(repository.updateSalesDocumentBlock).not.toHaveBeenCalled();
    });
  });

  describe('fillUnknownPaymentMethodForKey (#3775)', () => {
    const candidate = {
      internalOrderId: 'ol_order_1',
      total: 129,
      currency: 'PLN',
      paymentStatus: null,
      hasCodToCollect: false,
    };

    it('should look the orders up by the normalised key and count only the rows it wrote', async () => {
      repository.listPaymentMethodFillCandidates.mockResolvedValue([
        candidate,
        { ...candidate, internalOrderId: 'ol_order_2' },
      ]);
      repository.fillUnknownPaymentMethod.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

      const filled = await service.fillUnknownPaymentMethodForKey('conn-1', ' PayU ', 'online');

      expect(filled).toBe(1);
      expect(repository.listPaymentMethodFillCandidates).toHaveBeenCalledWith(
        'conn-1',
        'payu',
        expect.any(Number)
      );
      expect(repository.fillUnknownPaymentMethod).toHaveBeenCalledWith('ol_order_1', 'online', {
        paymentMethod: 'online',
      });
    });

    it('should touch nothing for a blank key or for unknown', async () => {
      expect(await service.fillUnknownPaymentMethodForKey('conn-1', '  ', 'online')).toBe(0);
      expect(await service.fillUnknownPaymentMethodForKey('conn-1', 'payu', 'unknown')).toBe(0);
      expect(repository.listPaymentMethodFillCandidates).not.toHaveBeenCalled();
    });
  });

  describe('listObservedSourcePaymentMethods (#3774)', () => {
    it('delegates to the repository as a pure passthrough', async () => {
      const rows = [{ sourcePaymentMethod: 'payu', orderCount: 2, lastSeenAt: new Date(), label: null, waitingCount: 0 }];
      repository.listObservedSourcePaymentMethods.mockResolvedValue(rows);
      const since = new Date('2026-06-01T00:00:00.000Z');

      const result = await service.listObservedSourcePaymentMethods('conn-1', since, 100);

      expect(result).toBe(rows);
      expect(repository.listObservedSourcePaymentMethods).toHaveBeenCalledWith(
        'conn-1',
        since,
        100
      );
    });
  });

  describe('getEarliestOrderDateByConnection (#2083)', () => {
    it('delegates to the repository as a pure passthrough', async () => {
      const map = new Map([['conn-1', new Date('2026-01-01T00:00:00.000Z')]]);
      repository.findEarliestOrderDateByConnection.mockResolvedValue(map);

      const result = await service.getEarliestOrderDateByConnection(['conn-1', 'conn-2']);

      expect(result).toBe(map);
      expect(repository.findEarliestOrderDateByConnection).toHaveBeenCalledWith([
        'conn-1',
        'conn-2',
      ]);
    });
  });

  describe('markItemResolutionFailure (#1689)', () => {
    it('delegates to the repository as a narrow absolute-set — no read-modify-write', async () => {
      const internalOrderId = 'order-123';

      await service.markItemResolutionFailure(internalOrderId, {
        status: 'source_deleted',
        reason: 'variant ol_variant_b deleted at the master',
      });

      expect(repository.findById).not.toHaveBeenCalled();
      expect(repository.updateItemResolutionFailure).toHaveBeenCalledWith(internalOrderId, {
        status: 'source_deleted',
        reason: 'variant ol_variant_b deleted at the master',
      });
    });
  });

  describe('markCancelled (#1984)', () => {
    it('delegates to the repository as a pure passthrough', async () => {
      const internalOrderId = 'order-123';
      const cancelledAt = new Date('2026-08-11T09:00:00Z');

      await service.markCancelled(internalOrderId, cancelledAt);

      expect(repository.markCancelled).toHaveBeenCalledWith(internalOrderId, cancelledAt);
    });
  });

  describe('markSalesDocumentBlock (#2100)', () => {
    it('should pass the reported block straight through to the repository', async () => {
      const block = {
        reason: 'unresolved-routing',
        unresolvedReason: 'ambiguous-connection-no-primary',
        detail: '2 invoicing connections, none marked primary',
      } as const;

      await service.markSalesDocumentBlock('ol_order_abc', block, {
        action: 'set',
        matchedRuleId: null,
      });

      expect(repository.updateSalesDocumentBlock).toHaveBeenCalledWith('ol_order_abc', block, {
        action: 'set',
        matchedRuleId: null,
      });
    });

    it('should pass null through — the clear is the ordinary path, not an edge case', async () => {
      await service.markSalesDocumentBlock('ol_order_abc', null, {
        action: 'set',
        matchedRuleId: null,
      });

      expect(repository.updateSalesDocumentBlock).toHaveBeenCalledWith('ol_order_abc', null, {
        action: 'set',
        matchedRuleId: null,
      });
    });

    it('should not accumulate: repeated calls with the same reason are plain absolute-sets', async () => {
      const block = { reason: 'trigger-model-manual' } as const;
      const matchedRule = { action: 'set', matchedRuleId: null } as const;

      await service.markSalesDocumentBlock('ol_order_abc', block, matchedRule);
      await service.markSalesDocumentBlock('ol_order_abc', block, matchedRule);
      await service.markSalesDocumentBlock('ol_order_abc', block, matchedRule);

      // The gate is level-evaluated and fires on EVERY transition, so this method
      // is called repeatedly for one order. It must stay an absolute-set (one row,
      // one state) rather than anything append-shaped.
      expect(repository.updateSalesDocumentBlock).toHaveBeenCalledTimes(3);
      for (const call of repository.updateSalesDocumentBlock.mock.calls) {
        expect(call).toEqual(['ol_order_abc', block, matchedRule]);
      }
    });

    it('should pass the matched rule id through (#3186)', async () => {
      await service.markSalesDocumentBlock('ol_order_abc', null, {
        action: 'set',
        matchedRuleId: 'rule-1',
      });

      expect(repository.updateSalesDocumentBlock).toHaveBeenCalledWith('ol_order_abc', null, {
        action: 'set',
        matchedRuleId: 'rule-1',
      });
    });

    it('should forward a preserve instruction verbatim, never collapsing it to null (#3186 review)', async () => {
      // The manual-issue clear path decides the block alone. Collapsing this to
      // `null` would wipe the rule that chose the document kind on the default
      // `manual` trigger model, and the next transition would put it back.
      await service.markSalesDocumentBlock('ol_order_abc', null, { action: 'preserve' });

      expect(repository.updateSalesDocumentBlock).toHaveBeenCalledWith('ol_order_abc', null, {
        action: 'preserve',
      });
    });
  });

  describe('getSalesAndChannelAnalytics (#1987)', () => {
    const filters = {
      from: new Date('2026-08-01T00:00:00.000Z'),
      to: new Date('2026-08-08T00:00:00.000Z'),
    };

    it('composes the three raw reads + earliest-date lookup into the response', async () => {
      reportingCurrencySettings.resolve.mockResolvedValue('EUR');
      const dailyRows = [
        {
          day: new Date('2026-08-01T00:00:00.000Z'),
          sourceConnectionId: 'conn-a',
          orderCount: 2,
          revenue: 200,
          unconvertedCount: 0,
          unconvertedValue: 0,
          unconvertedCurrency: null,
          cancelledCount: 0,
          cancelledValue: 0,
          cancelledUnconvertedCount: 0,
          cancelledUnconvertedValue: 0,
          cancelledNetExcludedCount: 0,
          cancelledNetExcludedValue: 0,
          reportingCurrency: 'EUR',
          netRevenue: 150,
          netExcludedCount: 0,
          netExcludedValue: 0,
        },
      ];
      const unitsByConnection = new Map([['conn-a', { unitsSold: 5, unconvertedUnitsSold: 0 }]]);
      const earliestMap = new Map([['conn-a', new Date('2026-07-01T00:00:00.000Z')]]);

      repository.getDailyOrderAggregates.mockResolvedValue(dailyRows);
      repository.getMedianOrderValue.mockResolvedValue(90);
      repository.getNetMedianOrderValue.mockResolvedValue(80);
      lineItemRepository.getUnitsSoldByConnection.mockResolvedValue(unitsByConnection);
      repository.findEarliestOrderDateByConnection.mockResolvedValue(earliestMap);

      const result = await service.getSalesAndChannelAnalytics(filters);

      expect(repository.getDailyOrderAggregates).toHaveBeenCalledWith(filters, 'EUR', false);
      expect(repository.getMedianOrderValue).toHaveBeenCalledWith(filters, 'EUR');
      expect(repository.getNetMedianOrderValue).toHaveBeenCalledWith(filters, 'EUR', false);
      expect(lineItemRepository.getUnitsSoldByConnection).toHaveBeenCalledWith(filters, 'EUR');
      expect(repository.findEarliestOrderDateByConnection).toHaveBeenCalledWith(['conn-a']);
      expect(result.headline.revenue).toBe(200);
      expect(result.headline.medianOrderValue).toBe(90);
      expect(result.headline.netMedianOrderValue).toBe(80);
      expect(result.headline.netRevenue).toBe(150);
      expect(result.headline.unitsSold).toBe(5);
      expect(result.channels).toHaveLength(1);
      expect(result.channels[0].coverageComplete).toBe(true);
    });

    it('derives the earliest-date lookup scope from the connections present in dailyRows only', async () => {
      repository.getDailyOrderAggregates.mockResolvedValue([]);
      repository.getMedianOrderValue.mockResolvedValue(null);
      repository.getNetMedianOrderValue.mockResolvedValue(null);
      lineItemRepository.getUnitsSoldByConnection.mockResolvedValue(new Map());
      repository.findEarliestOrderDateByConnection.mockResolvedValue(new Map());

      const result = await service.getSalesAndChannelAnalytics(filters);

      expect(repository.findEarliestOrderDateByConnection).toHaveBeenCalledWith([]);
      expect(result.headline.revenue).toBe(0);
      expect(result.channels).toEqual([]);
    });
  });

  describe('getHourlySalesTrend (#4552)', () => {
    it('should zero-fill every UTC hour of the range around the stamped rows', async () => {
      reportingCurrencySettings.resolve.mockResolvedValue('EUR');
      repository.getHourlyOrderAggregates.mockResolvedValue([
        { hour: new Date('2026-08-01T10:00:00.000Z'), revenue: 120, orderCount: 3 },
      ]);
      const filters = {
        from: new Date('2026-08-01T09:30:00.000Z'),
        to: new Date('2026-08-01T12:00:00.000Z'),
      };

      const trend = await service.getHourlySalesTrend(filters);

      expect(repository.getHourlyOrderAggregates).toHaveBeenCalledWith(filters, 'EUR');
      expect(trend).toEqual([
        { hour: '2026-08-01T09:00:00.000Z', revenue: 0, orderCount: 0 },
        { hour: '2026-08-01T10:00:00.000Z', revenue: 120, orderCount: 3 },
        { hour: '2026-08-01T11:00:00.000Z', revenue: 0, orderCount: 0 },
      ]);
    });
  });

  describe('getOrderPipelineSummary (#4552)', () => {
    const summary = {
      new: 1,
      toPack: 2,
      packed: 3,
      shipped: 4,
      delivered: 5,
      failed: 6,
      dueToday: 7,
    };

    beforeEach(() => {
      repository.countPipeline.mockResolvedValue(summary);
    });

    it('should default to the current UTC day when no bound is given', async () => {
      const result = await service.getOrderPipelineSummary(
        {},
        new Date('2026-08-01T17:45:00.000Z')
      );

      expect(result).toBe(summary);
      expect(repository.countPipeline).toHaveBeenCalledWith({
        from: new Date('2026-08-01T00:00:00.000Z'),
        to: new Date('2026-08-02T00:00:00.000Z'),
      });
    });

    it('should pass an explicit window through unchanged', async () => {
      const from = new Date('2026-07-31T22:00:00.000Z');
      const to = new Date('2026-08-01T22:00:00.000Z');

      await service.getOrderPipelineSummary({ from, to });

      expect(repository.countPipeline).toHaveBeenCalledWith({ from, to });
    });

    it('should put the missing bound 24 hours from the given one', async () => {
      const from = new Date('2026-07-31T22:00:00.000Z');
      await service.getOrderPipelineSummary({ from });
      expect(repository.countPipeline).toHaveBeenLastCalledWith({
        from,
        to: new Date('2026-08-01T22:00:00.000Z'),
      });

      const to = new Date('2026-08-01T22:00:00.000Z');
      await service.getOrderPipelineSummary({ to });
      expect(repository.countPipeline).toHaveBeenLastCalledWith({ from, to });
    });
  });

  describe('getTopProducts (#1988)', () => {
    const filters = {
      from: new Date('2026-08-01T00:00:00.000Z'),
      to: new Date('2026-08-08T00:00:00.000Z'),
      sortBy: 'revenue' as const,
      limit: 20,
      offset: 0,
    };

    it('composes the ranking read + a breakdown read scoped to the ranked page only', async () => {
      const ranking = [
        {
          productId: 'p1',
          units: 10,
          revenue: 100,
          unconvertedRevenue: 0,
          unconvertedOrderCount: 0,
          currency: 'EUR',
          unconvertedCurrency: null,
          netRevenue: 80,
          netExcludedRevenue: 20,
          netExcludedLineCount: 1,
        },
        {
          productId: 'p2',
          units: 5,
          revenue: 50,
          unconvertedRevenue: 0,
          unconvertedOrderCount: 0,
          currency: 'EUR',
          unconvertedCurrency: null,
          netRevenue: 50,
          netExcludedRevenue: 0,
          netExcludedLineCount: 0,
        },
      ];
      const breakdown = [
        {
          productId: 'p1',
          sourceConnectionId: 'conn-a',
          units: 10,
          revenue: 100,
          unconvertedRevenue: 0,
          currency: 'EUR',
          unconvertedCurrency: null,
          netRevenue: 80,
          netExcludedRevenue: 20,
          netExcludedLineCount: 1,
        },
        {
          productId: 'p2',
          sourceConnectionId: 'conn-b',
          units: 5,
          revenue: 50,
          unconvertedRevenue: 0,
          currency: 'EUR',
          unconvertedCurrency: null,
          netRevenue: 50,
          netExcludedRevenue: 0,
          netExcludedLineCount: 0,
        },
      ];
      lineItemRepository.getTopProductRanking.mockResolvedValue({ rows: ranking, total: 2 });
      lineItemRepository.getProductChannelBreakdown.mockResolvedValue(breakdown);

      const result = await service.getTopProducts(filters);

      expect(lineItemRepository.getTopProductRanking).toHaveBeenCalledWith(filters, 'PLN', false);
      // Breakdown query MUST receive only the ranked page's product ids —
      // never re-derived from the full scoped set — to keep its cost bounded
      // by page size (#1988 correctness requirement).
      expect(lineItemRepository.getProductChannelBreakdown).toHaveBeenCalledWith(
        ['p1', 'p2'],
        filters,
        'PLN',
        false
      );
      expect(result.total).toBe(2);
      expect(result.items).toHaveLength(2);
      expect(result.items[0].channels).toEqual([breakdown[0]]);
      expect(result.items[1].channels).toEqual([breakdown[1]]);
    });

    it('does not call the breakdown read with product ids outside the ranked page', async () => {
      lineItemRepository.getTopProductRanking.mockResolvedValue({
        rows: [
          {
            productId: 'p1',
            units: 1,
            revenue: 1,
            unconvertedRevenue: 0,
            unconvertedOrderCount: 0,
            currency: 'EUR',
            unconvertedCurrency: null,
            netRevenue: 1,
            netExcludedRevenue: 0,
            netExcludedLineCount: 0,
          },
        ],
        total: 500,
      });
      lineItemRepository.getProductChannelBreakdown.mockResolvedValue([]);

      await service.getTopProducts(filters);

      expect(lineItemRepository.getProductChannelBreakdown).toHaveBeenCalledWith(
        ['p1'],
        filters,
        'PLN',
        false
      );
    });

    it('returns an empty page and zero total when nothing matches', async () => {
      lineItemRepository.getTopProductRanking.mockResolvedValue({ rows: [], total: 0 });
      lineItemRepository.getProductChannelBreakdown.mockResolvedValue([]);

      const result = await service.getTopProducts(filters);

      expect(lineItemRepository.getProductChannelBreakdown).toHaveBeenCalledWith(
        [],
        filters,
        'PLN',
        false
      );
      expect(result).toEqual({ items: [], total: 0 });
    });

    it('resolves the CURRENT reporting currency and never mixes a prior era into revenue (#2049/ADR-040 bugfix)', async () => {
      reportingCurrencySettings.resolve.mockResolvedValue('EUR');
      lineItemRepository.getTopProductRanking.mockResolvedValue({ rows: [], total: 0 });
      lineItemRepository.getProductChannelBreakdown.mockResolvedValue([]);

      await service.getTopProducts(filters);

      expect(reportingCurrencySettings.resolve).toHaveBeenCalled();
      expect(lineItemRepository.getTopProductRanking).toHaveBeenCalledWith(filters, 'EUR', false);
      expect(lineItemRepository.getProductChannelBreakdown).toHaveBeenCalledWith(
        [],
        filters,
        'EUR',
        false
      );
    });
  });

  describe('getCurrencyMismatchOrders (#2466 / #2799)', () => {
    it('is a thin pass-through to the repository read, forwarding args verbatim, when the page is empty', async () => {
      const salesFilters = {
        from: new Date('2026-08-01T00:00:00.000Z'),
        to: new Date('2026-08-08T00:00:00.000Z'),
      };
      const pagination = { limit: 10, offset: 0 };
      repository.findCurrencyMismatchOrders.mockResolvedValue({ items: [], total: 0 });

      const result = await service.getCurrencyMismatchOrders(salesFilters, 'EUR', pagination);

      expect(repository.findCurrencyMismatchOrders).toHaveBeenCalledWith(
        salesFilters,
        'EUR',
        pagination
      );
      expect(lineItemRepository.findProductRefsByOrderIds).not.toHaveBeenCalled();
      expect(result).toEqual({ items: [], total: 0 });
    });

    it('enriches each row with EVERY distinct product it touches via one batched lookup (#2799, corrected per #2799 review BLOCKING 1)', async () => {
      const salesFilters = {
        from: new Date('2026-08-01T00:00:00.000Z'),
        to: new Date('2026-08-08T00:00:00.000Z'),
      };
      const pagination = { limit: 10, offset: 0 };
      repository.findCurrencyMismatchOrders.mockResolvedValue({
        items: [
          {
            internalOrderId: 'order-1',
            sourceConnectionId: 'conn-a',
            nativeCurrency: 'PLN',
            stampedCurrency: null,
            stampedAt: null,
            lineProducts: [],
          },
          {
            internalOrderId: 'order-2',
            sourceConnectionId: 'conn-a',
            nativeCurrency: 'PLN',
            stampedCurrency: null,
            stampedAt: null,
            lineProducts: [],
          },
        ],
        total: 2,
      });
      lineItemRepository.findProductRefsByOrderIds.mockResolvedValue(
        new Map([
          [
            'order-1',
            [
              { productId: 'ol_product_1', variantId: 'ol_variant_1' },
              { productId: 'ol_product_2', variantId: null },
            ],
          ],
        ])
      );

      const result = await service.getCurrencyMismatchOrders(salesFilters, 'EUR', pagination);

      expect(lineItemRepository.findProductRefsByOrderIds).toHaveBeenCalledWith([
        'order-1',
        'order-2',
      ]);
      // A multi-product order's row carries EVERY product it touches, not
      // just the first — the exact regression #2799 review BLOCKING 1 caught.
      expect(result.items[0]).toEqual(
        expect.objectContaining({
          internalOrderId: 'order-1',
          lineProducts: [
            { productId: 'ol_product_1', variantId: 'ol_variant_1' },
            { productId: 'ol_product_2', variantId: null },
          ],
        })
      );
      // order-2 has no line items — the batched Map has no entry for it —
      // so it stays an empty array rather than throwing or fabricating one.
      expect(result.items[1]).toEqual(
        expect.objectContaining({ internalOrderId: 'order-2', lineProducts: [] })
      );
    });
  });

  describe('getCurrencyMismatchOrdersByConnection (#2713)', () => {
    it('is a thin pass-through to the repository read, forwarding args verbatim, with no enrichment', async () => {
      const salesFilters = {
        from: new Date('2026-08-01T00:00:00.000Z'),
        to: new Date('2026-08-08T00:00:00.000Z'),
      };
      const rows = [
        { sourceConnectionId: 'conn-a', affectedCount: 3 },
        { sourceConnectionId: 'conn-b', affectedCount: 1 },
      ];
      repository.findCurrencyMismatchOrdersByConnection.mockResolvedValue(rows);

      const result = await service.getCurrencyMismatchOrdersByConnection(salesFilters, 'EUR');

      expect(repository.findCurrencyMismatchOrdersByConnection).toHaveBeenCalledWith(
        salesFilters,
        'EUR'
      );
      expect(lineItemRepository.findProductRefsByOrderIds).not.toHaveBeenCalled();
      expect(result).toEqual(rows);
    });
  });

  describe('getProductMatchingErrorOrders (#2466)', () => {
    it('is a thin pass-through to the repository read, forwarding args verbatim', async () => {
      const healthFilters = { sourceConnectionId: 'conn-a' };
      const pagination = { limit: 10, offset: 0 };
      repository.findProductMatchingErrorOrders.mockResolvedValue({ items: [], total: 0 });

      const result = await service.getProductMatchingErrorOrders(healthFilters, pagination);

      expect(repository.findProductMatchingErrorOrders).toHaveBeenCalledWith(
        healthFilters,
        pagination
      );
      expect(result).toEqual({ items: [], total: 0 });
    });
  });

  describe('setGiftOrder (#4368)', () => {
    it('should set the flag and return the re-read record', async () => {
      const record = { internalOrderId: 'order-1', isGiftOrder: true } as OrderRecord;
      repository.setGiftOrder.mockResolvedValue(true);
      repository.findById.mockResolvedValue(record);

      const result = await service.setGiftOrder('order-1', true);

      expect(repository.setGiftOrder).toHaveBeenCalledWith('order-1', true);
      expect(result).toBe(record);
    });

    it('should throw when the order does not exist', async () => {
      repository.setGiftOrder.mockResolvedValue(false);

      await expect(service.setGiftOrder('missing', true)).rejects.toThrow(
        OrderRecordNotFoundException
      );
    });
  });

  describe('markBuyerNoteRead (#3538)', () => {
    it('should stamp the actor and return the re-read record', async () => {
      const record = { internalOrderId: 'order-1', hasBuyerNote: true } as OrderRecord;
      repository.markBuyerNoteRead.mockResolvedValue(true);
      repository.findById.mockResolvedValue(record);

      const result = await service.markBuyerNoteRead('order-1', 'user-1');

      expect(repository.markBuyerNoteRead).toHaveBeenCalledWith('order-1', expect.any(Date), 'user-1');
      expect(result).toBe(record);
    });

    it('should be idempotent: a replay returns the existing record without error', async () => {
      const record = { internalOrderId: 'order-1', hasBuyerNote: true } as OrderRecord;
      repository.markBuyerNoteRead.mockResolvedValue(false);
      repository.findById.mockResolvedValue(record);

      await expect(service.markBuyerNoteRead('order-1', 'user-2')).resolves.toBe(record);
    });

    it('should throw when the order does not exist', async () => {
      repository.markBuyerNoteRead.mockResolvedValue(false);
      repository.findById.mockResolvedValue(null);

      await expect(service.markBuyerNoteRead('missing', 'user-1')).rejects.toThrow(
        OrderRecordNotFoundException
      );
    });

    it('should refuse when the order carries no buyer note and write nothing (B-8)', async () => {
      repository.findById.mockResolvedValue({
        internalOrderId: 'order-1',
        hasBuyerNote: false,
      } as OrderRecord);

      await expect(service.markBuyerNoteRead('order-1', 'user-1')).rejects.toThrow(
        NoBuyerNoteException
      );
      expect(repository.markBuyerNoteRead).not.toHaveBeenCalled();
    });
  });
});
