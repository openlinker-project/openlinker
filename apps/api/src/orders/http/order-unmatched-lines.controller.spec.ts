/**
 * Order Unmatched Lines Controller Unit Tests (#4461)
 *
 * Pins the two things the controller owns: who may call each route, and the
 * HTTP status + stable code every refusal maps to.
 */
import { HttpException } from '@nestjs/common';
import {
  UnmatchedLineErrorCodeValues,
  UnmatchedLineWriteRefusedError,
  type IOrderUnmatchedLinesService,
  type UnmatchedLineErrorCode,
} from '@openlinker/core/orders';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../auth/auth.types';
import { OrderUnmatchedLinesController } from './order-unmatched-lines.controller';

const ORDER_ID = 'ol_order_1';
const USER = { id: 'user-1' } as unknown as AuthenticatedUser;

const EXPECTED: Record<UnmatchedLineErrorCode, { status: number; code: string }> = {
  'order-not-awaiting-mapping': { status: 409, code: 'ORDER_UNMATCHED_NOT_AWAITING' },
  'line-not-unmatched': { status: 409, code: 'ORDER_UNMATCHED_LINE_NOT_FOUND' },
  'line-has-no-offer': { status: 409, code: 'ORDER_UNMATCHED_LINE_HAS_NO_OFFER' },
  'offer-already-matched': { status: 409, code: 'ORDER_UNMATCHED_OFFER_ALREADY_MATCHED' },
  'variant-not-found': { status: 400, code: 'ORDER_UNMATCHED_VARIANT_NOT_FOUND' },
  'tax-rate-required': { status: 400, code: 'ORDER_UNMATCHED_TAX_RATE_REQUIRED' },
  'tax-rate-invalid': { status: 400, code: 'ORDER_UNMATCHED_TAX_RATE_INVALID' },
  'no-acceptance': { status: 409, code: 'ORDER_UNMATCHED_NO_ACCEPTANCE' },
  'document-exists': { status: 409, code: 'ORDER_UNMATCHED_DOCUMENT_EXISTS' },
};

describe('OrderUnmatchedLinesController', () => {
  let service: jest.Mocked<IOrderUnmatchedLinesService>;
  let controller: OrderUnmatchedLinesController;

  beforeEach(() => {
    service = {
      listUnmatchedLines: jest.fn().mockResolvedValue([]),
      listAcceptances: jest.fn().mockResolvedValue([]),
      matchOffer: jest.fn().mockResolvedValue({ resume: { status: 'enqueued' }, otherOrdersEnqueued: 2 }),
      acceptLines: jest.fn().mockResolvedValue({ resume: { status: 'enqueued' } }),
      undoAcceptance: jest.fn().mockResolvedValue({ resume: { status: 'skipped' } }),
    } as unknown as jest.Mocked<IOrderUnmatchedLinesService>;
    controller = new OrderUnmatchedLinesController(service);
  });

  const rolesOf = (method: keyof OrderUnmatchedLinesController): string[] =>
    [...(Reflect.getMetadata(ROLES_KEY, OrderUnmatchedLinesController.prototype[method]) as string[])].sort();

  describe('roles', () => {
    it('should let a viewer read the state it cannot change', () => {
      expect(rolesOf('list')).toEqual(['admin', 'operator', 'viewer']);
    });

    it.each(['match', 'accept', 'undo'] as const)('should keep the %s write to admin and operator', (method) => {
      expect(rolesOf(method)).toEqual(['admin', 'operator']);
    });
  });

  describe('refusals', () => {
    it('should map every refusal code the domain declares', () => {
      expect(Object.keys(EXPECTED).sort()).toEqual([...UnmatchedLineErrorCodeValues].sort());
    });

    it.each(Object.entries(EXPECTED))(
      'should answer %s with its status, code and order id',
      async (refusal, expected) => {
        service.undoAcceptance.mockRejectedValue(
          new UnmatchedLineWriteRefusedError(refusal as UnmatchedLineErrorCode, 'refused')
        );

        const error = await controller.undo(ORDER_ID).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(HttpException);
        expect((error as HttpException).getStatus()).toBe(expected.status);
        expect((error as HttpException).getResponse()).toEqual(
          expect.objectContaining({ code: expected.code, params: { orderId: ORDER_ID } })
        );
      }
    );

    it('should add the line id to the params when the refusal names a line', async () => {
      service.acceptLines.mockRejectedValue(
        new UnmatchedLineWriteRefusedError('tax-rate-required', 'pick one', 'line-1')
      );

      const error = await controller
        .accept(ORDER_ID, { lines: [{ lineId: 'line-1' }] }, USER)
        .catch((e: unknown) => e);

      expect((error as HttpException).getResponse()).toEqual(
        expect.objectContaining({ params: { orderId: ORDER_ID, lineId: 'line-1' } })
      );
    });

    it('should rethrow an error that is not a refusal unchanged', async () => {
      const boom = new Error('db down');
      service.matchOffer.mockRejectedValue(boom);

      await expect(controller.match(ORDER_ID, { lineId: 'line-1', variantId: 'var-1' })).rejects.toBe(boom);
    });
  });

  describe('writes', () => {
    it('should stamp the actor from the session and send a missing rate as null', async () => {
      await expect(
        controller.accept(ORDER_ID, { lines: [{ lineId: 'line-1' }, { lineId: 'line-2', taxRate: '8' }] }, USER)
      ).resolves.toEqual({ resume: 'enqueued' });

      expect(service.acceptLines).toHaveBeenCalledWith({
        internalOrderId: ORDER_ID,
        lines: [
          { lineId: 'line-1', taxRate: null },
          { lineId: 'line-2', taxRate: '8' },
        ],
        actorUserId: 'user-1',
      });
    });

    it('should report the re-sync outcome and the other orders re-synced on a match', async () => {
      await expect(controller.match(ORDER_ID, { lineId: 'line-1', variantId: 'var-1' })).resolves.toEqual({
        resume: 'enqueued',
        otherOrdersEnqueued: 2,
      });
    });

    it('should serialise acceptance dates on the read', async () => {
      const acceptedAt = new Date('2026-12-01T10:00:00.000Z');
      service.listAcceptances.mockResolvedValue([
        { internalOrderId: ORDER_ID, lineId: 'line-1', taxRate: null, acceptedByUserId: 'user-1', acceptedAt },
      ]);

      await expect(controller.list(ORDER_ID)).resolves.toEqual({
        lines: [],
        acceptances: [
          { lineId: 'line-1', taxRate: null, acceptedByUserId: 'user-1', acceptedAt: acceptedAt.toISOString() },
        ],
      });
    });
  });
});
