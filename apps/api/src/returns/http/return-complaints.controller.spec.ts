import { HttpException } from '@nestjs/common';
import { ReturnComplaintsController } from './return-complaints.controller';

function setup(orderCurrency: string | null, internalOrderId: string | null = 'ol_order_1') {
  const complaints = { decide: jest.fn().mockResolvedValue({ complaint: null }) };
  const returns = {
    getReturn: jest.fn().mockResolvedValue({ id: 'ol_return_1', internalOrderId }),
    findConnectionsWithoutItemReturn: jest.fn().mockResolvedValue(new Set()),
  };
  const orderRecords = {
    getOrderRecord: jest
      .fn()
      .mockResolvedValue({ internalOrderId: 'ol_order_1', currency: orderCurrency }),
  };
  const controller = new ReturnComplaintsController(
    complaints as never,
    returns as never,
    orderRecords as never
  );
  return { controller, complaints, orderRecords };
}

const user = { id: 'user-1' } as never;
const partial = (currency?: string) => ({
  decision: 'partial_refund' as const,
  message: 'Zwracamy część',
  partialRefundAmount: '20.00',
  ...(currency ? { partialRefundCurrency: currency } : {}),
});

async function status(promise: Promise<unknown>): Promise<{ status: number; body: unknown }> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(HttpException);
  return {
    status: (error as HttpException).getStatus(),
    body: (error as HttpException).getResponse(),
  };
}

describe('ReturnComplaintsController.decide (#4624)', () => {
  it("should send the order's currency and the acting user when the body names no currency", async () => {
    const { controller, complaints } = setup('EUR');

    await controller.decide('ol_return_1', partial() as never, user);

    expect(complaints.decide).toHaveBeenCalledWith(
      expect.objectContaining({
        partialRefund: { amount: '20.00', currency: 'EUR' },
        actorUserId: 'user-1',
      })
    );
  });

  it("should refuse when the body's currency differs from the order's", async () => {
    const { controller, complaints } = setup('EUR');

    const { status: code, body } = await status(
      controller.decide('ol_return_1', partial('PLN') as never, user)
    );

    expect(code).toBe(400);
    expect(body).toMatchObject({
      code: 'RETURN_COMPLAINT_REFUSED',
      params: { reason: 'partial-refund-currency-mismatch' },
    });
    expect(complaints.decide).not.toHaveBeenCalled();
  });

  it('should refuse when neither the order nor the body knows the currency', async () => {
    const { controller, complaints } = setup(null);

    const { status: code, body } = await status(
      controller.decide('ol_return_1', partial() as never, user)
    );

    expect(code).toBe(400);
    expect(body).toMatchObject({ params: { reason: 'partial-refund-currency-unknown' } });
    expect(complaints.decide).not.toHaveBeenCalled();
  });

  it('should use the body currency when the order has none', async () => {
    const { controller, complaints } = setup(null);

    await controller.decide('ol_return_1', partial('CZK') as never, user);

    expect(complaints.decide).toHaveBeenCalledWith(
      expect.objectContaining({ partialRefund: { amount: '20.00', currency: 'CZK' } })
    );
  });

  it('should read no order when the decision carries no amount', async () => {
    const { controller, complaints, orderRecords } = setup('EUR');

    await controller.decide(
      'ol_return_1',
      { decision: 'repair', message: 'Naprawimy' } as never,
      user
    );

    expect(orderRecords.getOrderRecord).not.toHaveBeenCalled();
    expect(complaints.decide).toHaveBeenCalledWith(
      expect.not.objectContaining({ partialRefund: expect.anything() })
    );
  });
});
