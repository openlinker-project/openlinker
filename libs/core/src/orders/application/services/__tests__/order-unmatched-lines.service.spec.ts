/**
 * Order Unmatched Lines Service - unit spec (#4461)
 */
import { MappingAlreadyExistsError } from '@openlinker/core/identifier-mapping';
import { OrderUnmatchedLinesService } from '../order-unmatched-lines.service';
import { UnmatchedLineWriteRefusedError } from '../../../domain/exceptions/unmatched-line.exceptions';

const ORDER_ID = 'ol_order_1';
const CONNECTION_ID = 'conn-allegro';

function order(overrides: Record<string, unknown> = {}): unknown {
  return {
    internalOrderId: ORDER_ID,
    sourceConnectionId: CONNECTION_ID,
    recordStatus: 'awaiting_mapping',
    channelSnapshot: {
      items: [
        {
          id: 'line-1',
          name: 'Perfume 75 ml',
          sku: 'off-1',
          quantity: 1,
          taxRate: '23',
          productRef: { type: 'offer', externalId: 'off-1' },
        },
        {
          id: 'line-2',
          name: 'Deodorant',
          sku: 'off-2',
          quantity: 2,
          productRef: { type: 'offer', externalId: 'off-2' },
        },
      ],
    },
    ...overrides,
  };
}

const missing = { resolved: false, kind: 'missing_mapping', reason: 'none', productRef: {} };

describe('OrderUnmatchedLinesService (#4461)', () => {
  let orderRecords: { findById: jest.Mock };
  let acceptances: { findByOrderId: jest.Mock; upsertMany: jest.Mock; deleteByOrderId: jest.Mock };
  let refResolver: { tryResolve: jest.Mock };
  let identifierMapping: { createMapping: jest.Mock };
  let products: { getVariant: jest.Mock };
  let resume: { resume: jest.Mock; resumeOrdersAwaitingOffer: jest.Mock };
  let invoices: { getLatestInvoiceForOrder: jest.Mock };
  let fiscal: { getByOrderId: jest.Mock };
  let service: OrderUnmatchedLinesService;

  beforeEach(() => {
    orderRecords = { findById: jest.fn().mockResolvedValue(order()) };
    acceptances = {
      findByOrderId: jest.fn().mockResolvedValue([]),
      upsertMany: jest.fn().mockResolvedValue(undefined),
      deleteByOrderId: jest.fn().mockResolvedValue(1),
    };
    // line-1 resolves to nothing, line-2 is matched.
    refResolver = {
      tryResolve: jest
        .fn()
        .mockImplementation((_c: string, ref: { externalId: string }) =>
          Promise.resolve(ref.externalId === 'off-1' ? missing : { resolved: true })
        ),
    };
    identifierMapping = { createMapping: jest.fn().mockResolvedValue(undefined) };
    products = { getVariant: jest.fn().mockResolvedValue({ id: 'var-1', isStale: false }) };
    resume = {
      resume: jest.fn().mockResolvedValue({ status: 'enqueued', jobId: 'j1', jobType: 'x' }),
      resumeOrdersAwaitingOffer: jest.fn().mockResolvedValue({ enqueued: 2 }),
    };
    invoices = { getLatestInvoiceForOrder: jest.fn().mockResolvedValue(null) };
    fiscal = { getByOrderId: jest.fn().mockResolvedValue([]) };
    service = new OrderUnmatchedLinesService(
      orderRecords as never,
      acceptances as never,
      refResolver as never,
      identifierMapping as never,
      products as never,
      resume as never,
      invoices as never,
      fiscal as never
    );
  });

  const refusal = async (promise: Promise<unknown>): Promise<string> => {
    const error = await promise.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnmatchedLineWriteRefusedError);
    return (error as UnmatchedLineWriteRefusedError).code;
  };

  describe('listUnmatchedLines', () => {
    it('should return only the lines that resolve to no product', async () => {
      await expect(service.listUnmatchedLines(ORDER_ID)).resolves.toEqual([
        {
          lineId: 'line-1',
          name: 'Perfume 75 ml',
          sku: 'off-1',
          quantity: 1,
          externalOfferId: 'off-1',
          channelTaxRate: '23',
        },
      ]);
    });

    it('should return nothing when the order is not awaiting a match', async () => {
      orderRecords.findById.mockResolvedValue(order({ recordStatus: 'ready' }));
      await expect(service.listUnmatchedLines(ORDER_ID)).resolves.toEqual([]);
    });
  });

  describe('matchOffer', () => {
    it('should save the offer mapping and re-sync this order and others on the offer', async () => {
      const result = await service.matchOffer({
        internalOrderId: ORDER_ID,
        lineId: 'line-1',
        variantId: 'var-1',
      });

      expect(identifierMapping.createMapping).toHaveBeenCalledWith('Offer', 'off-1', CONNECTION_ID, 'var-1');
      expect(resume.resume).toHaveBeenCalledWith(ORDER_ID);
      expect(resume.resumeOrdersAwaitingOffer).toHaveBeenCalledWith({
        connectionId: CONNECTION_ID,
        externalOfferId: 'off-1',
        excludeOrderId: ORDER_ID,
      });
      expect(result.otherOrdersEnqueued).toBe(2);
    });

    it('should accept a concurrent match to the same variant', async () => {
      identifierMapping.createMapping.mockRejectedValue(
        new MappingAlreadyExistsError('Offer', 'off-1', CONNECTION_ID, 'var-1')
      );
      await expect(
        service.matchOffer({ internalOrderId: ORDER_ID, lineId: 'line-1', variantId: 'var-1' })
      ).resolves.toBeDefined();
    });

    it('should refuse when the offer is already matched to another product', async () => {
      identifierMapping.createMapping.mockRejectedValue(
        new MappingAlreadyExistsError('Offer', 'off-1', CONNECTION_ID, 'var-other')
      );
      await expect(
        refusal(service.matchOffer({ internalOrderId: ORDER_ID, lineId: 'line-1', variantId: 'var-1' }))
      ).resolves.toBe('offer-already-matched');
      expect(resume.resume).not.toHaveBeenCalled();
    });

    it('should refuse a line that is not unmatched', async () => {
      await expect(
        refusal(service.matchOffer({ internalOrderId: ORDER_ID, lineId: 'line-2', variantId: 'var-1' }))
      ).resolves.toBe('line-not-unmatched');
    });

    it('should refuse a variant that does not exist', async () => {
      products.getVariant.mockResolvedValue(null);
      await expect(
        refusal(service.matchOffer({ internalOrderId: ORDER_ID, lineId: 'line-1', variantId: 'nope' }))
      ).resolves.toBe('variant-not-found');
    });
  });

  describe('acceptLines', () => {
    it("should keep the channel's rate and record no operator rate", async () => {
      await service.acceptLines({
        internalOrderId: ORDER_ID,
        lines: [{ lineId: 'line-1', taxRate: '8' }],
        actorUserId: 'user-1',
      });

      expect(acceptances.upsertMany).toHaveBeenCalledWith([
        expect.objectContaining({ lineId: 'line-1', taxRate: null, acceptedByUserId: 'user-1' }),
      ]);
      expect(resume.resume).toHaveBeenCalledWith(ORDER_ID);
    });

    it('should require a rate when the channel reported none', async () => {
      orderRecords.findById.mockResolvedValue(
        order({
          channelSnapshot: {
            items: [{ id: 'line-1', quantity: 1, productRef: { type: 'offer', externalId: 'off-1' } }],
          },
        })
      );
      await expect(
        refusal(service.acceptLines({ internalOrderId: ORDER_ID, lines: [{ lineId: 'line-1' }], actorUserId: null }))
      ).resolves.toBe('tax-rate-required');

      await service.acceptLines({
        internalOrderId: ORDER_ID,
        lines: [{ lineId: 'line-1', taxRate: 'zw' }],
        actorUserId: null,
      });
      expect(acceptances.upsertMany).toHaveBeenCalledWith([
        expect.objectContaining({ lineId: 'line-1', taxRate: 'zw' }),
      ]);
    });

    it('should write one row per line when the request repeats a line id, keeping the last entry', async () => {
      orderRecords.findById.mockResolvedValue(
        order({
          channelSnapshot: {
            items: [{ id: 'line-1', quantity: 1, productRef: { type: 'offer', externalId: 'off-1' } }],
          },
        })
      );

      await service.acceptLines({
        internalOrderId: ORDER_ID,
        lines: [
          { lineId: 'line-1', taxRate: '8' },
          { lineId: 'line-1', taxRate: '23' },
        ],
        actorUserId: null,
      });

      expect(acceptances.upsertMany).toHaveBeenCalledWith([
        expect.objectContaining({ lineId: 'line-1', taxRate: '23' }),
      ]);
    });

    it('should refuse an invalid rate code', async () => {
      await expect(
        refusal(
          service.acceptLines({
            internalOrderId: ORDER_ID,
            lines: [{ lineId: 'line-1', taxRate: 'abc' }],
            actorUserId: null,
          })
        )
      ).resolves.toBe('tax-rate-invalid');
      expect(acceptances.upsertMany).not.toHaveBeenCalled();
    });

    it('should refuse an order that is not awaiting a match', async () => {
      orderRecords.findById.mockResolvedValue(order({ recordStatus: 'ready' }));
      await expect(
        refusal(service.acceptLines({ internalOrderId: ORDER_ID, lines: [{ lineId: 'line-1' }], actorUserId: null }))
      ).resolves.toBe('order-not-awaiting-mapping');
    });
  });

  describe('undoAcceptance', () => {
    beforeEach(() => {
      acceptances.findByOrderId.mockResolvedValue([{ lineId: 'line-1' }]);
    });

    it('should delete the decisions and re-sync while no document exists', async () => {
      await service.undoAcceptance(ORDER_ID);
      expect(acceptances.deleteByOrderId).toHaveBeenCalledWith(ORDER_ID);
      expect(resume.resume).toHaveBeenCalledWith(ORDER_ID);
    });

    it('should refuse once an invoice exists or is being issued', async () => {
      invoices.getLatestInvoiceForOrder.mockResolvedValue({ blocksIssuanceElsewhere: true });
      await expect(refusal(service.undoAcceptance(ORDER_ID))).resolves.toBe('document-exists');
      expect(acceptances.deleteByOrderId).not.toHaveBeenCalled();
    });

    it('should refuse once a fiscal receipt exists', async () => {
      fiscal.getByOrderId.mockResolvedValue([{ blocksFurtherRegistration: true }]);
      await expect(refusal(service.undoAcceptance(ORDER_ID))).resolves.toBe('document-exists');
    });

    it('should refuse when nothing was accepted', async () => {
      acceptances.findByOrderId.mockResolvedValue([]);
      await expect(refusal(service.undoAcceptance(ORDER_ID))).resolves.toBe('no-acceptance');
    });
  });
});
