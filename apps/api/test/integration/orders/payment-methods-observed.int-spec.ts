/**
 * Observed source payment methods - integration test (#3774)
 *
 * Exercises the real `listObservedSourcePaymentMethods` (service -> repository)
 * (jsonb extraction + case-folding GROUP BY) against Testcontainers Postgres,
 * and since #3775 the label, the waiting count and the fill of a new map
 * entry: one predicate decides both which orders wait and which get filled.
 * Proven at a handful of rows per case; the query is bounded by the
 * `sourceConnectionId` index and the placement window, so it scans one
 * connection's rows, never the table.
 *
 * @module apps/api/test/integration/orders
 */
import type { IntegrationTestHarness } from '../setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from '../setup';
import { createTestOrderRecord } from '../fixtures/order.fixtures';
import type { IOrderRecordService } from '@openlinker/core/orders';
import { ORDER_RECORD_SERVICE_TOKEN } from '@openlinker/core/orders';
import { InvoiceRecordOrmEntity } from '@openlinker/core/invoicing/orm-entities';
import { OrderRecordOrmEntity } from '@openlinker/core/orders/orm-entities';

const CONNECTION_A = '11111111-1111-4111-8111-111111111111';
const CONNECTION_B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SINCE = new Date('2026-06-01T00:00:00Z');
const INSIDE = new Date('2026-07-01T00:00:00Z');
const OUTSIDE = new Date('2026-01-01T00:00:00Z');

describe('Observed source payment methods (integration)', () => {
  let harness: IntegrationTestHarness;
  let repository: IOrderRecordService;

  beforeAll(async () => {
    harness = await getTestHarness();
    repository = harness.getApp().get<IOrderRecordService>(ORDER_RECORD_SERVICE_TOKEN);
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  const seed = async (
    connectionId: string,
    sourcePaymentMethod: string | undefined,
    placedAt: Date = INSIDE
  ): Promise<void> => {
    await createTestOrderRecord(harness.getDataSource(), {
      sourceConnectionId: connectionId,
      placedAt,
      orderSnapshot: {
        items: [],
        ...(sourcePaymentMethod !== undefined && { sourcePaymentMethod }),
      },
    });
  };

  it('should group case and whitespace variants into one normalised row', async () => {
    await seed(CONNECTION_A, 'PayU');
    await seed(CONNECTION_A, 'payu');
    await seed(CONNECTION_A, '  PAYU ');

    const rows = await repository.listObservedSourcePaymentMethods(CONNECTION_A, SINCE, 100);

    expect(rows).toHaveLength(1);
    expect(rows[0].sourcePaymentMethod).toBe('payu');
    expect(rows[0].orderCount).toBe(3);
    expect(rows[0].lastSeenAt).toBeInstanceOf(Date);
  });

  it('should exclude orders outside the window, without the key, blank, or on another connection', async () => {
    await seed(CONNECTION_A, 'inside');
    await seed(CONNECTION_A, 'outside', OUTSIDE);
    await seed(CONNECTION_A, undefined);
    await seed(CONNECTION_A, '   ');
    await seed(CONNECTION_B, 'other-connection');

    const rows = await repository.listObservedSourcePaymentMethods(CONNECTION_A, SINCE, 100);

    expect(rows.map((r) => r.sourcePaymentMethod)).toEqual(['inside']);
  });

  it('should order by count descending (ties by identifier) and honour the cap', async () => {
    await seed(CONNECTION_A, 'rare');
    await seed(CONNECTION_A, 'common');
    await seed(CONNECTION_A, 'common');
    await seed(CONNECTION_A, 'alpha');

    const all = await repository.listObservedSourcePaymentMethods(CONNECTION_A, SINCE, 100);
    expect(all.map((r) => [r.sourcePaymentMethod, r.orderCount])).toEqual([
      ['common', 2],
      ['alpha', 1],
      ['rare', 1],
    ]);

    const capped = await repository.listObservedSourcePaymentMethods(CONNECTION_A, SINCE, 2);
    expect(capped.map((r) => r.sourcePaymentMethod)).toEqual(['common', 'alpha']);
  });

  describe('label, waiting count and fill (#3775)', () => {
    interface SeedOrder {
      sourcePaymentMethod?: string;
      sourcePaymentMethodLabel?: string;
      paymentMethod?: string | null;
      recordStatus?: string;
      cancelledAt?: Date | null;
      placedAt?: Date;
      snapshot?: Record<string, unknown>;
    }

    const seedOrder = async (order: SeedOrder = {}): Promise<string> => {
      const paymentMethod = order.paymentMethod === undefined ? 'unknown' : order.paymentMethod;
      const saved = await createTestOrderRecord(harness.getDataSource(), {
        sourceConnectionId: CONNECTION_A,
        placedAt: order.placedAt ?? INSIDE,
        paymentMethod,
        recordStatus: order.recordStatus ?? 'ready',
        cancelledAt: order.cancelledAt ?? null,
        orderSnapshot: {
          items: [],
          sourcePaymentMethod: order.sourcePaymentMethod ?? 'przelew',
          ...(order.sourcePaymentMethodLabel !== undefined && {
            sourcePaymentMethodLabel: order.sourcePaymentMethodLabel,
          }),
          ...(paymentMethod !== null && { paymentMethod }),
          ...order.snapshot,
        },
      });
      return saved.internalOrderId;
    };

    const seedShipment = async (orderId: string, status: string): Promise<void> => {
      await harness.getDataSource().query(
        `INSERT INTO shipments
           ("id", "orderId", "connectionId", "direction", "shippingMethod", "status", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, 'outbound', 'kurier', $4, now(), now())`,
        [`ol_shipment_${orderId}`, orderId, CONNECTION_B, status]
      );
    };

    const seedIssuedInvoice = async (orderId: string): Promise<void> => {
      const repo = harness.getDataSource().getRepository(InvoiceRecordOrmEntity);
      await repo.save(
        repo.create({
          connectionId: CONNECTION_B,
          orderId,
          providerType: 'subiekt-gt',
          documentType: 'invoice',
          status: 'issued',
          providerInvoiceId: null,
          providerInvoiceNumber: null,
          regulatoryStatus: 'not-applicable',
          clearanceReference: null,
          idempotencyKey: null,
          pdfUrl: null,
          issuedAt: null,
          errorMessage: null,
        })
      );
    };

    const readOrder = (internalOrderId: string): Promise<OrderRecordOrmEntity> =>
      harness.getDataSource().getRepository(OrderRecordOrmEntity).findOneByOrFail({ internalOrderId });

    it('should name a payment by its newest non-blank label, and leave it null without one', async () => {
      await seedOrder({ sourcePaymentMethodLabel: 'Old name', placedAt: new Date('2026-06-10T00:00:00Z') });
      await seedOrder({ sourcePaymentMethodLabel: 'New name', placedAt: new Date('2026-07-10T00:00:00Z') });
      await seedOrder({ sourcePaymentMethodLabel: '  ', placedAt: new Date('2026-07-20T00:00:00Z') });
      await seedOrder({ sourcePaymentMethod: 'blik' });

      const rows = await repository.listObservedSourcePaymentMethods(CONNECTION_A, SINCE, 100);

      expect(rows.find((r) => r.sourcePaymentMethod === 'przelew')?.label).toBe('New name');
      expect(rows.find((r) => r.sourcePaymentMethod === 'blik')?.label).toBeNull();
    });

    it('should count and fill only the orders no label, document, cancellation or mapping gap holds', async () => {
      const fillable = await seedOrder();
      const failedLabel = await seedOrder();
      await seedShipment(failedLabel, 'failed');
      const liveLabel = await seedOrder();
      await seedShipment(liveLabel, 'dispatched');
      const invoiced = await seedOrder();
      await seedIssuedInvoice(invoiced);
      const cancelled = await seedOrder({ cancelledAt: new Date('2026-07-02T00:00:00Z') });
      const awaitingMapping = await seedOrder({ recordStatus: 'awaiting_mapping' });
      const classified = await seedOrder({ paymentMethod: 'bank_transfer' });

      const [row] = await repository.listObservedSourcePaymentMethods(CONNECTION_A, SINCE, 100);
      expect(row.orderCount).toBe(7);
      expect(row.waitingCount).toBe(2);

      const filled = await repository.fillUnknownPaymentMethodForKey(CONNECTION_A, ' PRZELEW ', 'online');

      expect(filled).toBe(2);
      for (const id of [fillable, failedLabel]) {
        const order = await readOrder(id);
        expect(order.paymentMethod).toBe('online');
        expect(order.orderSnapshot).toMatchObject({ paymentMethod: 'online', sourcePaymentMethod: 'przelew' });
      }
      for (const id of [liveLabel, invoiced, cancelled, awaitingMapping]) {
        expect((await readOrder(id)).paymentMethod).toBe('unknown');
      }
      expect((await readOrder(classified)).paymentMethod).toBe('bank_transfer');
    });

    it('should write the COD facts ingestion would have written on a cash-on-delivery fill', async () => {
      const id = await seedOrder({ snapshot: { totals: { total: 123.45, currency: 'PLN' } } });

      const filled = await repository.fillUnknownPaymentMethodForKey(CONNECTION_A, 'przelew', 'cash_on_delivery');

      expect(filled).toBe(1);
      const order = await readOrder(id);
      expect(order.paymentMethod).toBe('cash_on_delivery');
      expect(order.orderSnapshot).toMatchObject({
        items: [],
        paymentMethod: 'cash_on_delivery',
        paymentStatus: 'cod',
        codToCollect: { amount: '123.45', currency: 'PLN' },
      });
    });

    it('should change nothing on a second fill, even with another method', async () => {
      const id = await seedOrder();
      expect(await repository.fillUnknownPaymentMethodForKey(CONNECTION_A, 'przelew', 'online')).toBe(1);
      const afterFirst = await readOrder(id);

      expect(await repository.fillUnknownPaymentMethodForKey(CONNECTION_A, 'przelew', 'online')).toBe(0);
      expect(await repository.fillUnknownPaymentMethodForKey(CONNECTION_A, 'przelew', 'bank_transfer')).toBe(0);

      const afterSecond = await readOrder(id);
      expect(afterSecond.paymentMethod).toBe('online');
      expect(afterSecond.orderSnapshot).toEqual(afterFirst.orderSnapshot);
      const [row] = await repository.listObservedSourcePaymentMethods(CONNECTION_A, SINCE, 100);
      expect(row.waitingCount).toBe(0);
    });
  });
});
