import { HttpException } from '@nestjs/common';
import { ReturnExchangeController } from './return-exchange.controller';

const ORDER_SNAPSHOT = {
  id: 'ol_order_1',
  orderNumber: '1042',
  customerId: 'cust-1',
  items: [{ id: 'item-1', productId: 'p-shirt', quantity: 1, price: 79.99, unitPriceGross: 79.99 }],
  totals: { subtotal: 79.99, tax: 0, shipping: 0, total: 79.99, currency: 'PLN' },
};

function setup(opts: { variantPrice?: number; createFails?: boolean; claimed?: boolean } = {}) {
  const record = {
    id: 'ol_return_1',
    internalOrderId: 'ol_order_1',
    exchange: null,
    lines: [{ resolvedOrderLineId: 'item-1', quantityAdvised: 1 }],
  };
  const returns = {
    getReturn: jest.fn().mockResolvedValue(record),
    claimExchange: jest.fn().mockResolvedValue(opts.claimed ?? true),
    recordExchangeCreated: jest.fn().mockResolvedValue(undefined),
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
    createOrder: opts.createFails ? jest.fn().mockRejectedValue(new Error('no stock')) : jest.fn().mockResolvedValue({ orderId: 'PS-77' }),
  };
  const integrations = { getCapabilityAdapter: jest.fn().mockResolvedValue(adapter) };
  const controller = new ReturnExchangeController(returns as never, orderRecords as never, products as never, integrations as never);
  return { controller, returns, adapter };
}

jest.mock('@openlinker/core/orders', () => {
  const actual: Record<string, unknown> = jest.requireActual('@openlinker/core/orders');
  return { ...actual, orderFromReadySnapshot: (r: { orderSnapshot: unknown }) => r.orderSnapshot };
});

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

  it('should give the claim back when the shop refuses the order', async () => {
    const { controller, returns } = setup({ createFails: true });
    await expect(controller.exchange('ol_return_1', { connectionId: 'ps', items: [{ variantId: 'v-socks', quantity: 1 }] })).rejects.toBeInstanceOf(HttpException);
    expect(returns.releaseExchange).toHaveBeenCalledWith('ol_return_1');
    expect(returns.recordExchangeCreated).not.toHaveBeenCalled();
  });

  it('should not create a second exchange when the claim is taken', async () => {
    const { controller, adapter } = setup({ claimed: false });
    await expect(controller.exchange('ol_return_1', { connectionId: 'ps', items: [{ variantId: 'v-socks', quantity: 1 }] })).rejects.toBeInstanceOf(HttpException);
    expect(adapter.createOrder).not.toHaveBeenCalled();
  });
});
