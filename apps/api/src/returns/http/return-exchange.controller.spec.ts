import { HttpException } from '@nestjs/common';
import { ReturnExchangeController } from './return-exchange.controller';

const ORDER_SNAPSHOT = {
  id: 'ol_order_1',
  orderNumber: '1042',
  customerId: 'cust-1',
  items: [{ id: 'item-1', productId: 'p-shirt', quantity: 1, price: 79.99, unitPriceGross: 79.99 }],
  totals: { subtotal: 79.99, tax: 0, shipping: 0, total: 79.99, currency: 'PLN' },
};

interface SetupOptions {
  variantPrice?: number;
  createError?: Error;
  claimed?: boolean;
  /** What the shop plugin's retry classifier says about `createError`. */
  definiteRefusal?: boolean;
  recordFails?: boolean;
  record?: Record<string, unknown>;
}

function setup(opts: SetupOptions = {}) {
  const record = {
    id: 'ol_return_1',
    internalOrderId: 'ol_order_1',
    exchange: null,
    declinedAt: null,
    sourceCancelledSeenAt: null,
    lines: [{ resolvedOrderLineId: 'item-1', quantityAdvised: 1, moneyState: 'not_refundable' }],
    ...opts.record,
  };
  const returns = {
    getReturn: jest.fn().mockResolvedValue(record),
    claimExchange: jest.fn().mockResolvedValue(opts.claimed ?? true),
    recordExchangeCreated: opts.recordFails
      ? jest.fn().mockRejectedValue(new Error('db down'))
      : jest.fn().mockResolvedValue(undefined),
    releaseExchange: jest.fn().mockResolvedValue(undefined),
  };
  const orderRecords = {
    getOrderRecord: jest.fn().mockResolvedValue({
      internalOrderId: 'ol_order_1',
      sourceConnectionId: 'src',
      recordStatus: 'ready',
      orderSnapshot: ORDER_SNAPSHOT,
    }),
  };
  const products = {
    getVariantsByIds: jest.fn().mockResolvedValue([{ id: 'v-socks', productId: 'p-socks', sku: 'SOCK', price: opts.variantPrice ?? 19.99 }]),
    getProductsByIds: jest.fn().mockResolvedValue([{ id: 'p-socks', name: 'Skarpetki', price: 19.99 }]),
  };
  const adapter = {
    createOrder: opts.createError ? jest.fn().mockRejectedValue(opts.createError) : jest.fn().mockResolvedValue({ orderId: 'PS-77' }),
  };
  const integrations = { getCapabilityAdapter: jest.fn().mockResolvedValue(adapter) };
  const retryClassifiers = { isNonRetryable: jest.fn().mockReturnValue(opts.definiteRefusal ?? false), resolveRetryDeferral: jest.fn() };
  const controller = new ReturnExchangeController(
    returns as never,
    orderRecords as never,
    products as never,
    integrations as never,
    retryClassifiers as never,
  );
  return { controller, returns, adapter };
}

jest.mock('@openlinker/core/orders', () => {
  const actual: Record<string, unknown> = jest.requireActual('@openlinker/core/orders');
  return { ...actual, orderFromReadySnapshot: (r: { orderSnapshot: unknown }) => r.orderSnapshot };
});

const ONE_SOCK = { connectionId: 'ps', items: [{ variantId: 'v-socks', quantity: 1 }] };

async function caught(promise: Promise<unknown>): Promise<HttpException> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof HttpException)) throw new Error(`expected an HttpException, got ${String(error)}`);
  return error;
}

describe('ReturnExchangeController (#4624 E5)', () => {
  it('should create a paid replacement order in the chosen shop and remember it', async () => {
    const { controller, returns, adapter } = setup();
    const result = await controller.exchange('ol_return_1', { connectionId: 'ps', items: [{ variantId: 'v-socks', quantity: 2 }] });
    expect(result).toEqual({ connectionId: 'ps', externalOrderId: 'PS-77', value: 39.98, currency: 'PLN', topUp: 0 });
    expect(adapter.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        orderNumber: '1042-WRN_1',
        paymentStatus: 'paid',
        customerId: 'cust-1',
        items: [expect.objectContaining({ variantId: 'v-socks', quantity: 2, price: 19.99 })],
      }),
    );
    expect(returns.recordExchangeCreated).toHaveBeenCalledWith('ol_return_1', 'PS-77');
  });

  it('should refuse a replacement dearer than what came back, creating nothing', async () => {
    const { controller, adapter } = setup({ variantPrice: 99 });
    await expect(controller.exchange('ol_return_1', { connectionId: 'ps', items: [{ variantId: 'v-socks', quantity: 1 }] })).rejects.toBeInstanceOf(HttpException);
    expect(adapter.createOrder).not.toHaveBeenCalled();
  });

  it('should create a dearer replacement awaiting payment once the operator confirmed the top-up', async () => {
    const { controller, adapter } = setup({ variantPrice: 99 });
    const result = await controller.exchange('ol_return_1', {
      connectionId: 'ps',
      items: [{ variantId: 'v-socks', quantity: 1 }],
      acknowledgeTopUp: true,
    });
    expect(result.topUp).toBeGreaterThan(0);
    expect(adapter.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'pending',
        paymentStatus: 'awaiting',
        metadata: expect.objectContaining({ buyerTopUp: result.topUp }),
      }),
    );
  });

  it('should give the claim back when the shop definitely refuses the order', async () => {
    const { controller, returns } = setup({ createError: new Error('no stock'), definiteRefusal: true });
    const error = await caught(controller.exchange('ol_return_1', ONE_SOCK));
    expect(error.getResponse()).toMatchObject({ code: 'RETURN_EXCHANGE_REFUSED', params: { reason: 'shop-refused' } });
    expect(returns.releaseExchange).toHaveBeenCalledWith('ol_return_1');
    expect(returns.recordExchangeCreated).not.toHaveBeenCalled();
  });

  it('should keep the claim and report it in doubt when the create times out', async () => {
    const { controller, returns } = setup({ createError: new Error('timeout of 30000ms exceeded') });
    const error = await caught(controller.exchange('ol_return_1', ONE_SOCK));
    expect(error.getStatus()).toBe(502);
    expect(error.getResponse()).toMatchObject({ code: 'RETURN_EXCHANGE_IN_DOUBT', params: { reason: 'shop-in-doubt' } });
    expect(returns.releaseExchange).not.toHaveBeenCalled();
  });

  it('should keep the claim when the order was created but could not be recorded', async () => {
    const { controller, returns } = setup({ recordFails: true });
    const error = await caught(controller.exchange('ol_return_1', ONE_SOCK));
    expect(error.getResponse()).toMatchObject({
      code: 'RETURN_EXCHANGE_IN_DOUBT',
      params: { reason: 'record-failed', externalOrderId: 'PS-77' },
    });
    expect(returns.releaseExchange).not.toHaveBeenCalled();
  });

  it.each([
    ['already-refunded', { lines: [{ resolvedOrderLineId: 'item-1', quantityAdvised: 1, moneyState: 'refunded' }] }],
    ['already-refunded', { lines: [{ resolvedOrderLineId: 'item-1', quantityAdvised: 1, moneyState: 'triggered' }] }],
    ['already-refunded', { lines: [{ resolvedOrderLineId: 'item-1', quantityAdvised: 1, moneyState: 'in_doubt' }] }],
    ['declined', { declinedAt: new Date() }],
    ['cancelled', { sourceCancelledSeenAt: new Date() }],
  ])('should refuse with %s and create nothing when the return is already settled or closed', async (reason, record) => {
    const { controller, returns, adapter } = setup({ record });
    const error = await caught(controller.exchange('ol_return_1', ONE_SOCK));
    expect(error.getStatus()).toBe(409);
    expect(error.getResponse()).toMatchObject({ params: { reason } });
    expect(returns.claimExchange).not.toHaveBeenCalled();
    expect(adapter.createOrder).not.toHaveBeenCalled();
  });

  it('should not create a second exchange when the claim is taken', async () => {
    const { controller, adapter } = setup({ claimed: false });
    await expect(controller.exchange('ol_return_1', { connectionId: 'ps', items: [{ variantId: 'v-socks', quantity: 1 }] })).rejects.toBeInstanceOf(HttpException);
    expect(adapter.createOrder).not.toHaveBeenCalled();
  });
});
