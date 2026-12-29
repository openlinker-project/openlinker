/**
 * Return Writes Controller — unit tests (#2376)
 *
 * Covers the two acceptance criteria a controller can own — a blocked restock
 * answers 2xx carrying quantity/sku/connection name, and the actor is never
 * taken from the body — plus the refund route's three-way outcome, which is the
 * one place this controller makes a decision rather than delegating.
 *
 * Mocks the service INTERFACES directly (the `returns.controller.spec.ts` style)
 * rather than booting a Nest module: the guards are declarative metadata and are
 * asserted as such.
 *
 * @module apps/api/src/returns/http
 */
import 'reflect-metadata';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../auth/auth.types';
import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import {
  DuplicateRefundRecordException,
  RefundAmountPrecisionException,
  RefundCeilingExceededException,
  RefundRecordContendedException,
} from '@openlinker/core/orders';
import {
  describeCorrectionDeliveryStatus,
  RETURN_REFUND_LOCK_TTL_MS,
  ReturnLineNotFoundError,
  ReturnNotFoundError,
} from '@openlinker/core/returns';
import { ReturnWritesController } from './return-writes.controller';

const USER: AuthenticatedUser = { id: 'user-7' } as AuthenticatedUser;
const RETURN_ID = 'ol_return_1';
const LINE_ID = 'rl-1';

function buildLine(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: LINE_ID,
    quantityAdvised: 3,
    quantityReceived: 2,
    quantityRestocked: 0,
    quantityScrapped: 0,
    custodyState: 'received',
    moneyState: 'not_refundable',
    disposition: null,
    receivedAt: new Date('2026-08-01T10:00:00.000Z'),
    disposedAt: null,
    ...overrides,
  };
}

describe('ReturnWritesController', () => {
  let returns: Record<string, jest.Mock>;
  let custody: Record<string, jest.Mock>;
  let authorizeService: Record<string, jest.Mock>;
  let refunds: Record<string, jest.Mock>;
  let proposals: Record<string, jest.Mock>;
  let orderRefunds: Record<string, jest.Mock>;
  let orderRecords: Record<string, jest.Mock>;
  let controller: ReturnWritesController;

  beforeEach(() => {
    returns = {
      recordReturn: jest.fn(),
      matchOrphanToOrder: jest.fn(),
      // The nested-route check. Default: the line belongs to the return.
      getReturn: jest.fn().mockResolvedValue({ id: RETURN_ID, lines: [{ id: LINE_ID }] }),
    };
    custody = {
      receiveLine: jest.fn(),
      disposeLine: jest.fn(),
      markStockHandledManually: jest.fn(),
    };
    authorizeService = { authorize: jest.fn() };
    refunds = { triggerRefund: jest.fn() };
    proposals = { buildProposal: jest.fn(), previewProposal: jest.fn() };
    orderRefunds = {
      recordRefund: jest.fn(),
      getRefundSummariesForOrders: jest.fn(),
      runUnderOrderRefundLock: jest.fn((_orderId: string, work: () => Promise<unknown>) => work()),
    };
    orderRecords = { getOrderRecord: jest.fn() };

    controller = new ReturnWritesController(
      returns as never,
      custody as never,
      authorizeService as never,
      refunds as never,
      proposals as never,
      orderRefunds as never,
      orderRecords as never
    );
  });

  describe('guards', () => {
    const writeRoutes = [
      'record',
      'authorize',
      'matchOrder',
      'markStockHandled',
      'confirmRefund',
      'recordCorrectionProposal',
    ] as const;

    it.each(writeRoutes)('should guard %s with the write roles', (route) => {
      const roles = Reflect.getMetadata(
        ROLES_KEY,
        (ReturnWritesController.prototype as unknown as Record<string, object>)[route]
      );

      // The AC: a read-only role is refused on every write. No new permission
      // value is introduced — this is the existing model the decline route uses.
      expect(roles).toEqual(['admin', 'operator']);
    });

    it.each(['receiveLine', 'adviseExtra', 'addLine', 'setAsideLine', 'disposeLine'] as const)(
      'should let the bench receive a parcel through %s, and a viewer still not (#4624 E3)',
      (route) => {
        const roles = Reflect.getMetadata(
          ROLES_KEY,
          (ReturnWritesController.prototype as unknown as Record<string, object>)[route]
        );

        expect(roles).toEqual(['admin', 'operator', 'packer']);
      }
    );

    it('should exclude a packer from the correction-proposal preview', () => {
      // A read, but a FISCAL one, and reachable: the DTO carries an invoice id,
      // its document number, a currency and a per-line tax rate, and a return id
      // is one `listReturns` away for the same session. #2413's principle is
      // that the bench reaches a parcel through its work and is excluded from
      // every register; this is that register one context over. Narrowed from
      // `@AnyRole()` by the #2905 review — `viewer` keeps it, `packer` does not.
      const roles = Reflect.getMetadata(
        ROLES_KEY,
        (ReturnWritesController.prototype as unknown as Record<string, object>)
          .previewCorrectionProposal
      );

      expect(roles).toEqual(['admin', 'operator', 'viewer']);
    });
  });

  describe('dispose', () => {
    it('should answer 2xx carrying restockBlocked with quantity, sku and connection name', async () => {
      custody.disposeLine.mockResolvedValue({
        line: buildLine({ quantityRestocked: 0 }),
        event: { id: 'evt-1' },
        restockBlocked: {
          eventId: 'evt-1',
          quantity: 2,
          sku: 'W-1',
          reason: 'master-refused',
          detail: 'PrestaShop said no',
          connectionId: 'conn-1',
          connectionName: 'Main shop',
          state: 'blocked',
        },
      });

      const result = await controller.disposeLine(
        RETURN_ID,
        LINE_ID,
        { quantity: 2, disposition: 'restock' },
        USER
      );

      // The AC: the disposition succeeded and is recorded; only the master write
      // failed — so this is a body, never an error.
      expect(result.restockBlocked).toEqual(
        expect.objectContaining({ quantity: 2, sku: 'W-1', connectionName: 'Main shop' })
      );
      expect(result.eventId).toBe('evt-1');
      // And the counter did NOT move — nothing may report these units restocked.
      expect(result.line.quantityRestocked).toBe(0);
    });

    describe('bundle line (#3933)', () => {
      const order = {
        orderItems: [{ id: 'l1', price: 100, unitPriceGross: 120, quantity: 1 }],
        taxTreatment: null,
        lineExpansion: {
          definitions: [
            {
              variantId: 'bundle',
              components: [
                { variantId: 'v-a', productId: 'p-a', quantity: 2 },
                { variantId: 'v-b', productId: 'p-b', quantity: 1 },
              ],
            },
          ],
        },
        componentsOfLine: jest.fn().mockReturnValue([
          { componentLineId: 'l1~c:v-a', perUnit: 2 },
          { componentLineId: 'l1~c:v-b', perUnit: 1 },
        ]),
      };

      beforeEach(() => {
        returns.getReturn.mockResolvedValue({
          id: RETURN_ID,
          internalOrderId: 'ol_order_1',
          lines: [{ id: LINE_ID, resolvedOrderLineId: 'l1' }],
        });
        orderRecords.getOrderRecord.mockResolvedValue(order);
        custody.disposeLine.mockResolvedValue({
          line: buildLine(),
          event: { id: 'e' },
          restockBlocked: null,
          restockBlockedComponents: [],
        });
      });

      it('should hand the composition to the service from the order, with the gross price paid', async () => {
        await controller.disposeLine(
          RETURN_ID,
          LINE_ID,
          { quantity: 1, disposition: 'restock', returnedVariantIds: ['v-b'] },
          USER
        );

        expect(custody.disposeLine).toHaveBeenCalledWith(
          LINE_ID,
          expect.objectContaining({
            bundle: {
              paidPerUnitGross: 120,
              components: [
                { productId: 'p-a', variantId: 'v-a', perUnit: 2 },
                { productId: 'p-b', variantId: 'v-b', perUnit: 1 },
              ],
              returnedVariantIds: ['v-b'],
            },
          })
        );
      });

      it('should refuse a component selection on a line that is not a bundle', async () => {
        order.componentsOfLine.mockReturnValueOnce([]);

        await expect(
          controller.disposeLine(
            RETURN_ID,
            LINE_ID,
            { quantity: 1, disposition: 'restock', returnedVariantIds: ['v-b'] },
            USER
          )
        ).rejects.toMatchObject({ reason: 'bad-selection' });
        expect(custody.disposeLine).not.toHaveBeenCalled();
      });

      it('should sum the formula hint over partially returned sets and apply nothing', async () => {
        custody.listReturnedBundleComponents = jest
          .fn()
          .mockResolvedValue([{ returnLineId: LINE_ID, units: 1, returnedVariantIds: ['v-b'] }]);
        custody.previewBundleReturn = jest.fn().mockResolvedValue({
          keptAtStandaloneRefundHintGross: 25,
          hintInputs: { paidForSetGross: 64.99, keptStandaloneGross: 39.99 },
        });

        const result = await controller.bundleRefundHint(RETURN_ID);

        expect(result).toEqual({
          applicable: true,
          hintGross: 25,
          paidForSetGross: 64.99,
          keptStandaloneGross: 39.99,
        });
        expect(refunds.triggerRefund).not.toHaveBeenCalled();
      });

      it('should load the return and the order once however many bundle lines it has', async () => {
        returns.getReturn.mockResolvedValue({
          id: RETURN_ID,
          internalOrderId: 'ol_order_1',
          lines: [
            { id: LINE_ID, resolvedOrderLineId: 'l1' },
            { id: 'line-2', resolvedOrderLineId: 'l1' },
          ],
        });
        orderRecords.getOrderRecord.mockResolvedValue(order);
        custody.listReturnedBundleComponents = jest.fn().mockResolvedValue([
          { returnLineId: LINE_ID, units: 1, returnedVariantIds: ['v-b'] },
          { returnLineId: 'line-2', units: 1, returnedVariantIds: ['v-b'] },
        ]);
        custody.previewBundleReturn = jest.fn().mockResolvedValue({
          keptAtStandaloneRefundHintGross: 25,
          hintInputs: { paidForSetGross: 64.99, keptStandaloneGross: 39.99 },
        });
        returns.getReturn.mockClear();
        orderRecords.getOrderRecord.mockClear();

        await controller.bundleRefundHint(RETURN_ID);

        expect(returns.getReturn).toHaveBeenCalledTimes(1);
        expect(orderRecords.getOrderRecord).toHaveBeenCalledTimes(1);
        expect(custody.previewBundleReturn).toHaveBeenCalledTimes(2);
      });

      it('should report the hint as not applicable when no set came back partially', async () => {
        custody.listReturnedBundleComponents = jest.fn().mockResolvedValue([]);

        await expect(controller.bundleRefundHint(RETURN_ID)).resolves.toMatchObject({
          applicable: false,
          hintGross: null,
        });
      });

      it('should preview the split and the hint without writing', async () => {
        custody.previewBundleReturn = jest.fn().mockResolvedValue({
          components: [],
          splitRefusal: null,
          splitRefusalVariantIds: [],
          returnedShareGross: 40,
          keptAtStandaloneRefundHintGross: 40,
        });

        const result = await controller.previewBundleReturn(RETURN_ID, LINE_ID, {
          returnedVariantIds: 'v-b',
          quantity: 1,
        });

        expect(result).toMatchObject({ isBundle: true, allegroRefundHintGross: 40 });
        expect(custody.disposeLine).not.toHaveBeenCalled();
      });
    });

    it('should report null restockBlocked on an applied disposition', async () => {
      custody.disposeLine.mockResolvedValue({
        line: buildLine({ quantityScrapped: 2, disposition: 'scrap' }),
        event: { id: 'evt-2' },
        restockBlocked: null,
      });

      const result = await controller.disposeLine(
        RETURN_ID,
        LINE_ID,
        { quantity: 2, disposition: 'scrap' },
        USER
      );

      expect(result.restockBlocked).toBeNull();
    });

    it('should take the actor from the token, never the body', async () => {
      custody.disposeLine.mockResolvedValue({
        line: buildLine(),
        event: { id: 'e' },
        restockBlocked: null,
      });

      await controller.disposeLine(
        RETURN_ID,
        LINE_ID,
        { quantity: 1, disposition: 'scrap' },
        USER
      );

      expect(custody.disposeLine).toHaveBeenCalledWith(
        LINE_ID,
        expect.objectContaining({ actorUserId: 'user-7' })
      );
    });
  });

  describe('the nested route verifies its nesting', () => {
    it('should refuse a line that belongs to a DIFFERENT return', async () => {
      returns.getReturn.mockResolvedValue({ id: RETURN_ID, lines: [{ id: 'someone-elses-line' }] });

      // The custody service keys on `lineId` alone, so without this check the
      // write would succeed against another return's line and the URL would be
      // a lie the audit trail then records.
      await expect(
        controller.receiveLine(RETURN_ID, LINE_ID, { quantity: 1 }, USER)
      ).rejects.toBeInstanceOf(ReturnLineNotFoundError);

      expect(custody.receiveLine).not.toHaveBeenCalled();
    });

    it('should refuse an unknown return', async () => {
      returns.getReturn.mockResolvedValue(null);

      await expect(
        controller.disposeLine(RETURN_ID, LINE_ID, { quantity: 1, disposition: 'scrap' }, USER)
      ).rejects.toBeInstanceOf(ReturnNotFoundError);

      expect(custody.disposeLine).not.toHaveBeenCalled();
    });

    it('should check BEFORE the write on all three per-line routes', async () => {
      returns.getReturn.mockResolvedValue({ id: RETURN_ID, lines: [] });

      await expect(
        controller.markStockHandled(RETURN_ID, LINE_ID, {}, USER)
      ).rejects.toBeInstanceOf(ReturnLineNotFoundError);

      expect(custody.markStockHandledManually).not.toHaveBeenCalled();
    });
  });

  describe('confirmRefund', () => {
    const body = { amount: '19.99', currency: 'PLN', reason: 'other' as const };

    it('should write the linked RefundRecord and report no money moved for an out-of-band refund', async () => {
      refunds.triggerRefund.mockResolvedValue({
        moneyState: 'triggered',
        claimedLineIds: ['b', 'a'],
        providerMessage: null,
        refundCeiling: { status: 'unknown', reason: 'order-total-unknown' } as const,
        refundRecordIntent: {
          returnId: RETURN_ID,
          internalOrderId: 'ol_order_1',
          amount: '19.99',
          currency: 'PLN',
          reason: 'other',
          note: null,
          executedBy: 'operator_out_of_band',
          recordedAt: new Date('2026-08-02T00:00:00.000Z'),
          providerRefundId: null,
        },
      });
      orderRefunds.recordRefund.mockResolvedValue({ id: 'refund-1' });

      const result = await controller.confirmRefund(RETURN_ID, body, USER);

      // Recorded only: the operator refunded out of band, OpenLinker sent nothing (#4194).
      expect(result.moneyMoved).toBe(false);
      expect(result.refundRecordWritten).toBe(true);
      expect(result.refundRecordId).toBe('refund-1');
      // Deterministic per attempt, and order-independent, so one attempt cannot
      // insert twice and inflate the order's refund total.
      expect(orderRefunds.recordRefund).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: `return:${RETURN_ID}:a+b` }),
        expect.anything()
      );
    });

    it('should report money moved when a refund executor performed the refund', async () => {
      refunds.triggerRefund.mockResolvedValue({
        moneyState: 'triggered',
        claimedLineIds: ['b', 'a'],
        providerMessage: null,
        refundCeiling: { status: 'unknown', reason: 'order-total-unknown' } as const,
        refundRecordIntent: {
          returnId: RETURN_ID,
          internalOrderId: 'ol_order_1',
          amount: '19.99',
          currency: 'PLN',
          reason: 'other',
          note: null,
          executedBy: 'refund_executor',
          recordedAt: new Date('2026-08-02T00:00:00.000Z'),
          providerRefundId: null,
        },
      });
      orderRefunds.recordRefund.mockResolvedValue({ id: 'refund-1' });

      const result = await controller.confirmRefund(RETURN_ID, body, USER);

      expect(result.moneyMoved).toBe(true);
      expect(result.refundRecordWritten).toBe(true);
      expect(result.refundRecordId).toBe('refund-1');
      // Deterministic per attempt, and order-independent, so one attempt cannot
      // insert twice and inflate the order's refund total.
      expect(orderRefunds.recordRefund).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: `return:${RETURN_ID}:a+b` }),
        expect.anything()
      );
    });

    it('should key a channel-made refund the way the channel refund list does, and accept that record', async () => {
      refunds.triggerRefund.mockResolvedValue({
        moneyState: 'refunded',
        claimedLineIds: ['a'],
        providerMessage: null,
        refundCeiling: { status: 'unknown', reason: 'order-total-unknown' } as const,
        refundRecordIntent: {
          returnId: RETURN_ID,
          internalOrderId: 'ol_order_1',
          amount: '19.99',
          currency: 'PLN',
          reason: 'other',
          note: null,
          executedBy: 'refund_executor',
          recordedAt: new Date('2026-08-02T00:00:00.000Z'),
          providerRefundId: 'rf-9',
          sourceConnectionId: 'conn-1',
        },
      });
      orderRefunds.recordRefund.mockRejectedValue(new DuplicateRefundRecordException('ol_order_1', 'observed:conn-1:rf-9'));

      const result = await controller.confirmRefund(RETURN_ID, body, USER);

      expect(orderRefunds.recordRefund).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: 'observed:conn-1:rf-9' }),
        expect.anything()
      );
      expect(result).toMatchObject({ moneyMoved: true, refundRecordWritten: true, refundRecordError: null });
    });

    it('should answer 409 refund_ceiling_exceeded when the service refuses the excess', async () => {
      returns.getReturn.mockResolvedValue({
        id: RETURN_ID,
        internalOrderId: 'ol_order_1',
        lines: [{ id: LINE_ID }],
      });
      orderRecords.getOrderRecord.mockResolvedValue({
        totalAmount: 100,
        currency: 'PLN',
        taxTreatment: null,
        totalTaxTreatment: null,
      });
      orderRefunds.getRefundSummariesForOrders.mockResolvedValue(
        new Map([['ol_order_1', { count: 1, totalAmount: '100.00', currency: 'PLN' }]])
      );
      refunds.triggerRefund.mockRejectedValue(
        new RefundCeilingExceededException('ol_order_1', '100.00', '100.00', '19.99', 'PLN')
      );

      const error = await controller.confirmRefund(RETURN_ID, body, USER).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'refund_ceiling_exceeded',
      });
      expect(refunds.triggerRefund).toHaveBeenCalledWith(
        RETURN_ID,
        expect.objectContaining({
          acknowledgeAboveCeiling: false,
          refundCeilingContext: expect.objectContaining({
            alreadyRefunded: { count: 1, totalAmount: '100.00', currency: 'PLN' },
          }),
        })
      );
    });

    it('should forward acknowledgeAboveCeiling to both the trigger and the record write', async () => {
      refunds.triggerRefund.mockResolvedValue({
        moneyState: 'triggered',
        claimedLineIds: ['a'],
        providerMessage: null,
        refundCeiling: { status: 'unknown', reason: 'order-total-unknown' } as const,
        refundRecordIntent: {
          returnId: RETURN_ID,
          internalOrderId: 'ol_order_1',
          amount: '19.99',
          currency: 'PLN',
          reason: 'other',
          note: null,
          executedBy: 'operator_out_of_band',
          recordedAt: new Date('2026-08-02T00:00:00.000Z'),
          providerRefundId: null,
        },
      });
      orderRefunds.recordRefund.mockResolvedValue({ id: 'refund-1' });

      await controller.confirmRefund(RETURN_ID, { ...body, acknowledgeAboveCeiling: true }, USER);

      expect(refunds.triggerRefund).toHaveBeenCalledWith(
        RETURN_ID,
        expect.objectContaining({ acknowledgeAboveCeiling: true })
      );
      expect(orderRefunds.recordRefund).toHaveBeenCalledWith(
        expect.objectContaining({ acknowledgeAboveCeiling: true }),
        expect.anything()
      );
    });

    it('should hold the order lock across the trigger and the record write and not re-acquire it (B-1)', async () => {
      returns.getReturn.mockResolvedValue({
        id: RETURN_ID,
        internalOrderId: 'ol_order_1',
        lines: [{ id: LINE_ID }],
      });
      orderRecords.getOrderRecord.mockResolvedValue({
        totalAmount: 100,
        currency: 'PLN',
        taxTreatment: null,
        totalTaxTreatment: null,
      });
      orderRefunds.getRefundSummariesForOrders.mockResolvedValue(new Map());
      refunds.triggerRefund.mockResolvedValue({
        moneyState: 'triggered',
        claimedLineIds: ['a'],
        providerMessage: null,
        refundCeiling: { status: 'unknown', reason: 'order-total-unknown' } as const,
        refundRecordIntent: {
          returnId: RETURN_ID,
          internalOrderId: 'ol_order_1',
          amount: '19.99',
          currency: 'PLN',
          reason: 'other',
          note: null,
          executedBy: 'operator_out_of_band',
          recordedAt: new Date(),
          providerRefundId: null,
        },
      });
      orderRefunds.recordRefund.mockResolvedValue({ id: 'refund-1' });

      await controller.confirmRefund(RETURN_ID, body, USER);

      expect(orderRefunds.runUnderOrderRefundLock).toHaveBeenCalledWith(
        'ol_order_1',
        expect.any(Function),
        { lockTtlMs: RETURN_REFUND_LOCK_TTL_MS }
      );
      expect(orderRefunds.recordRefund).toHaveBeenCalledWith(expect.anything(), {
        orderLockHeld: true,
      });
    });

    it('should answer 409 refund_record_contended when the order lock is held by a peer (B-1)', async () => {
      returns.getReturn.mockResolvedValue({
        id: RETURN_ID,
        internalOrderId: 'ol_order_1',
        lines: [{ id: LINE_ID }],
      });
      orderRecords.getOrderRecord.mockResolvedValue(null);
      orderRefunds.getRefundSummariesForOrders.mockResolvedValue(new Map());
      orderRefunds.runUnderOrderRefundLock.mockRejectedValue(
        new RefundRecordContendedException('ol_order_1')
      );

      const error = await controller.confirmRefund(RETURN_ID, body, USER).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect(refunds.triggerRefund).not.toHaveBeenCalled();
    });

    it('should refuse with 503 refund_ceiling_unavailable before money moves when the context read fails (B-2)', async () => {
      returns.getReturn.mockResolvedValue({
        id: RETURN_ID,
        internalOrderId: 'ol_order_1',
        lines: [{ id: LINE_ID }],
      });
      orderRecords.getOrderRecord.mockRejectedValue(new Error('db down'));
      orderRefunds.getRefundSummariesForOrders.mockResolvedValue(new Map());

      const error = await controller.confirmRefund(RETURN_ID, body, USER).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as ServiceUnavailableException).getResponse()).toMatchObject({
        code: 'refund_ceiling_unavailable',
      });
      expect(refunds.triggerRefund).not.toHaveBeenCalled();
    });

    it('should answer 400 when the amount has more decimals than the currency allows (R-18)', async () => {
      refunds.triggerRefund.mockRejectedValue(
        new RefundAmountPrecisionException('19.99', 'JPY', 0)
      );

      const error = await controller
        .confirmRefund(RETURN_ID, { ...body, currency: 'JPY' }, USER)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
    });

    it('should report the ceiling verdict on the confirm response, including an unknown one (#3289)', async () => {
      refunds.triggerRefund.mockResolvedValue({
        moneyState: 'denied',
        claimedLineIds: [],
        providerMessage: null,
        refundRecordIntent: null,
        refundCeiling: { status: 'unknown', reason: 'currency-differs' },
      });

      const unknown = await controller.confirmRefund(RETURN_ID, body, USER);
      expect(unknown.refundCeiling).toEqual({ status: 'unknown', reason: 'currency-differs' });

      refunds.triggerRefund.mockResolvedValue({
        moneyState: 'denied',
        claimedLineIds: [],
        providerMessage: null,
        refundRecordIntent: null,
        refundCeiling: {
          status: 'within',
          ceiling: '100.00',
          alreadyRefunded: '0.00',
          requested: '19.99',
          currency: 'PLN',
        },
      });
      const within = await controller.confirmRefund(RETURN_ID, body, USER);
      expect(within.refundCeiling).toEqual({
        status: 'within',
        ceiling: '100.00',
        alreadyRefunded: '0.00',
        requested: '19.99',
        currency: 'PLN',
      });
    });

    it('should report moneyMoved:false without writing when no money moved', async () => {
      refunds.triggerRefund.mockResolvedValue({
        moneyState: 'denied',
        claimedLineIds: [],
        providerMessage: 'Source refused',
        refundCeiling: { status: 'unknown', reason: 'order-total-unknown' } as const,
        refundRecordIntent: null,
      });

      const result = await controller.confirmRefund(RETURN_ID, body, USER);

      expect(result.moneyMoved).toBe(false);
      expect(result.refundRecordWritten).toBe(false);
      expect(result.refundRecordError).toBeNull();
      expect(orderRefunds.recordRefund).not.toHaveBeenCalled();
    });

    it('should answer 2xx when the record write fails, because the money state already settled', async () => {
      refunds.triggerRefund.mockResolvedValue({
        moneyState: 'triggered',
        claimedLineIds: ['a'],
        providerMessage: null,
        refundCeiling: { status: 'unknown', reason: 'order-total-unknown' } as const,
        refundRecordIntent: {
          returnId: RETURN_ID,
          internalOrderId: 'ol_order_1',
          amount: '19.99',
          currency: 'PLN',
          reason: 'other',
          note: null,
          executedBy: 'operator_out_of_band',
          recordedAt: new Date(),
          providerRefundId: null,
        },
      });
      orderRefunds.recordRefund.mockRejectedValue(new Error('connection reset'));

      const result = await controller.confirmRefund(RETURN_ID, body, USER);

      // Propagating would claim the refund failed when it did not — and the
      // operator's retry would then answer 409 `already-attempted`.
      expect(result.moneyMoved).toBe(false);
      expect(result.refundRecordWritten).toBe(false);
      expect(result.refundRecordError).toBe('connection reset');
      expect(result.moneyState).toBe('triggered');
    });

    it('should never roll the money state back on a failed record write', async () => {
      refunds.triggerRefund.mockResolvedValue({
        moneyState: 'triggered',
        claimedLineIds: ['a'],
        providerMessage: null,
        refundCeiling: { status: 'unknown', reason: 'order-total-unknown' } as const,
        refundRecordIntent: {
          returnId: RETURN_ID,
          internalOrderId: 'o',
          amount: '1.00',
          currency: 'PLN',
          reason: 'other',
          note: null,
          executedBy: 'operator_out_of_band',
          recordedAt: new Date(),
          providerRefundId: null,
        },
      });
      orderRefunds.recordRefund.mockRejectedValue(new Error('boom'));

      await controller.confirmRefund(RETURN_ID, body, USER);

      // There is no compensating call, and there must not be: "recorded but
      // still refundable" is the worse of the two survivable failures.
      expect(refunds.triggerRefund).toHaveBeenCalledTimes(1);
    });
  });

  describe('correction proposal', () => {
    const proposalResult = {
      outcome: 'proposed' as const,
      changeId: 'chg-1',
      opened: true,
      proposal: {
        returnId: RETURN_ID,
        internalOrderId: 'ol_order_1',
        invoiceRecordId: 'inv-1',
        invoiceConnectionId: 'conn-inv',
        invoiceDocumentNumber: 'FV/1/2026',
        currency: 'PLN',
        lines: [
          {
            returnLineId: LINE_ID,
            lineIndex: 0,
            name: 'Widget',
            sku: 'W-1',
            quantityDisposed: 2,
            status: 'ambiguous' as const,
            candidates: [
              { originalLineNumber: 1, name: 'Widget', quantity: 3, unitPriceGross: 100, taxRate: '23' },
              { originalLineNumber: 2, name: 'Widget', quantity: 3, unitPriceGross: 100, taxRate: '23' },
            ],
            selectedOriginalLineNumber: null,
            newQuantity: null,
            noMatchReason: null,
            candidatesPriceOrRateDiffer: false,
          },
        ],
        delivery: {
          status: 'creditable' as const,
          candidates: [{ originalLineNumber: 3, name: 'Dostawa', quantity: 1, unitPriceGross: 12.3, taxRate: '23' }],
        },
      },
    };

    it('should carry the delivery charge with its explanation from the core helper (#3290)', async () => {
      proposals.previewProposal.mockResolvedValue({ ...proposalResult, changeId: null, opened: false });
      const result = await controller.previewCorrectionProposal(RETURN_ID);
      expect(result.proposal?.delivery).toEqual({
        status: 'creditable',
        explanation: describeCorrectionDeliveryStatus('creditable'),
        candidates: [{ originalLineNumber: 3, name: 'Dostawa', quantity: 1, unitPriceGross: 12.3, taxRate: '23' }],
      });
    });

    it('should preview without recording', async () => {
      proposals.previewProposal.mockResolvedValue({
        ...proposalResult,
        changeId: null,
        opened: false,
      });

      const result = await controller.previewCorrectionProposal(RETURN_ID);

      expect(proposals.previewProposal).toHaveBeenCalledWith(RETURN_ID);
      expect(proposals.buildProposal).not.toHaveBeenCalled();
      expect(result.changeId).toBeNull();
    });

    it('should list EVERY candidate and select none on an ambiguous line', async () => {
      proposals.buildProposal.mockResolvedValue(proposalResult);

      const result = await controller.recordCorrectionProposal(RETURN_ID, USER);

      const [line] = result.proposal?.lines ?? [];
      expect(line.status).toBe('ambiguous');
      expect(line.candidates).toHaveLength(2);
      expect(line.selectedOriginalLineNumber).toBeNull();
    });

    it('should resolve a no-match explanation from the core helper', async () => {
      proposals.buildProposal.mockResolvedValue({
        ...proposalResult,
        outcome: 'nothing-correctable' as const,
        changeId: null,
        opened: false,
        proposal: {
          ...proposalResult.proposal,
          lines: [
            {
              ...proposalResult.proposal.lines[0],
              status: 'no-match' as const,
              candidates: [],
              noMatchReason: 'disposition-not-confirmed' as const,
            },
          ],
        },
      });

      const result = await controller.recordCorrectionProposal(RETURN_ID, USER);

      // Copy comes from `describeCorrectionNoMatchReason`, never re-authored
      // here — two copies would drift on the first reword.
      expect(result.proposal?.lines[0].noMatchExplanation).toContain('Attest');
    });

    it('should carry no explanation on a line that matched', async () => {
      proposals.buildProposal.mockResolvedValue(proposalResult);

      const result = await controller.recordCorrectionProposal(RETURN_ID, USER);

      expect(result.proposal?.lines[0].noMatchExplanation).toBeNull();
    });
  });

  describe('record / authorize / match', () => {
    it('should open an operator-authored return from the token actor', async () => {
      returns.recordReturn.mockResolvedValue({
        id: RETURN_ID,
        internalOrderId: 'ol_order_1',
        origin: 'operator_authored',
        openedAt: new Date('2026-08-01T00:00:00.000Z'),
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
      });

      const result = await controller.record(
        {
          internalOrderId: 'ol_order_1',
          sourceConnectionId: 'conn-1',
          lines: [{ reason: 'other', quantityAdvised: 1 }],
        },
        USER
      );

      expect(result.origin).toBe('operator_authored');
      expect(returns.recordReturn).toHaveBeenCalledWith(
        expect.objectContaining({ actorUserId: 'user-7' })
      );
    });

    it('should hand the service the lines an order edit removed (E-14)', async () => {
      orderRecords.getOrderRecord.mockResolvedValue({
        orderItems: [],
        orderSnapshot: { items: [{ id: 'l2', sku: 'B', name: 'Gadget' }] },
        channelSnapshot: {
          items: [
            { id: 'l1', sku: 'A', name: 'Widget' },
            { id: 'l2', sku: 'B', name: 'Gadget' },
          ],
        },
      });
      returns.recordReturn.mockResolvedValue({
        id: RETURN_ID,
        internalOrderId: 'ol_order_1',
        origin: 'operator_authored',
        openedAt: new Date(),
        createdAt: new Date(),
      });

      await controller.record(
        {
          internalOrderId: 'ol_order_1',
          sourceConnectionId: 'conn-1',
          lines: [{ reason: 'other', quantityAdvised: 1 }],
        },
        USER
      );

      expect(returns.recordReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          orderLines: {
            removedByEdit: [{ id: 'l1', sku: 'A', name: 'Widget' }],
            live: [{ id: 'l2', sku: 'B', name: 'Gadget' }],
          },
        })
      );
    });

    it('should report the authorize outcome verbatim', async () => {
      authorizeService.authorize.mockResolvedValue({
        outcome: 'already-authorized',
        changeId: 'chg-9',
        authorizedAt: new Date('2026-08-01T00:00:00.000Z'),
      });

      const result = await controller.authorize(RETURN_ID, USER);

      expect(result.outcome).toBe('already-authorized');
      expect(result.authorizedAt).toBe('2026-08-01T00:00:00.000Z');
    });

    it('should return the attributed order after a match', async () => {
      returns.matchOrphanToOrder.mockResolvedValue({
        id: RETURN_ID,
        internalOrderId: 'ol_order_9',
        matchedAt: new Date('2026-08-03T00:00:00.000Z'),
      });

      const result = await controller.matchOrder(RETURN_ID, { internalOrderId: 'ol_order_9' }, USER);

      expect(result.internalOrderId).toBe('ol_order_9');
      expect(result.matchedAt).toBe('2026-08-03T00:00:00.000Z');
    });
  });
});
