import { ReturnExchangeController } from './return-exchange.controller';

function setup() {
  const exchanges = {
    createExchange: jest
      .fn()
      .mockResolvedValue({
        connectionId: 'ps',
        externalOrderId: 'PS-77',
        value: 19.99,
        currency: 'PLN',
        topUp: 0,
      }),
    resolveInDoubt: jest.fn(),
  };
  const orderRecords = { getOrderRecord: jest.fn() };
  const controller = new ReturnExchangeController(exchanges as never, orderRecords as never);
  return { controller, exchanges, orderRecords };
}

describe('ReturnExchangeController (#4624 E5)', () => {
  it('should hand the request and the order read to the service when an exchange is asked for', async () => {
    const { controller, exchanges, orderRecords } = setup();
    const dto = {
      connectionId: 'ps',
      items: [{ variantId: 'v-socks', quantity: 1 }],
      acknowledgeTopUp: true,
    };
    const result = await controller.exchange('ol_return_1', dto);
    expect(exchanges.createExchange).toHaveBeenCalledWith(
      { returnId: 'ol_return_1', ...dto },
      orderRecords
    );
    expect(result.externalOrderId).toBe('PS-77');
  });

  it('should answer the recorded order when the operator resolves with the order found in the shop', async () => {
    const { controller, exchanges } = setup();
    exchanges.resolveInDoubt.mockResolvedValue({ exchange: { externalOrderId: 'PS-88' } });
    await expect(controller.resolve('ol_return_1', { externalOrderId: 'PS-88' })).resolves.toEqual({
      externalOrderId: 'PS-88',
    });
    expect(exchanges.resolveInDoubt).toHaveBeenCalledWith({
      returnId: 'ol_return_1',
      externalOrderId: 'PS-88',
    });
  });

  it('should answer null when the operator resolves that no order was created', async () => {
    const { controller, exchanges } = setup();
    exchanges.resolveInDoubt.mockResolvedValue({ exchange: null });
    await expect(controller.resolve('ol_return_1', { notCreated: true })).resolves.toEqual({
      externalOrderId: null,
    });
  });
});
