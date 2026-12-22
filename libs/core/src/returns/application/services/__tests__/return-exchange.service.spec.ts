import { ReturnExchangeRefusedError } from '../../../domain/exceptions/return-exchange-refused.error';
import { ReturnNotFoundError } from '../../../domain/exceptions/return-not-found.error';
import { EXCHANGE_CREATE_SETTLE_MS, ReturnExchangeService } from '../return-exchange.service';

jest.mock('@openlinker/core/orders', () => {
  const actual: Record<string, unknown> = jest.requireActual('@openlinker/core/orders');
  return { ...actual, orderFromReadySnapshot: (r: { orderSnapshot: unknown }) => r.orderSnapshot };
});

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
  let record: Record<string, unknown> = {
    id: 'ol_return_1',
    internalOrderId: 'ol_order_1',
    exchange: null,
    declinedAt: null,
    sourceCancelledSeenAt: null,
    lines: [{ resolvedOrderLineId: 'item-1', quantityAdvised: 1, moneyState: 'not_refundable' }],
    ...opts.record,
  };
  const repository = {
    findById: jest.fn(() => Promise.resolve(record)),
    claimExchange: jest.fn((_id: string, connectionId: string) => {
      const claimed = opts.claimed ?? true;
      if (claimed && record.exchange === null) {
        record = {
          ...record,
          exchange: { connectionId, externalOrderId: null, requestedAt: new Date(), createdAt: null },
        };
      }
      return Promise.resolve(claimed);
    }),
    recordExchangeCreated: opts.recordFails
      ? jest.fn().mockRejectedValue(new Error('db down'))
      : jest.fn((_id: string, externalOrderId: string) => {
          const exchange = record.exchange as Record<string, unknown> | null;
          if (exchange !== null && exchange.externalOrderId === null) {
            record = { ...record, exchange: { ...exchange, externalOrderId } };
            return Promise.resolve(true);
          }
          return Promise.resolve(false);
        }),
    releaseExchange: jest.fn(() => {
      const exchange = record.exchange as Record<string, unknown> | null;
      if (exchange !== null && exchange.externalOrderId === null)
        record = { ...record, exchange: null };
      return Promise.resolve();
    }),
  };
  const orders = {
    getOrderRecord: jest.fn().mockResolvedValue({
      internalOrderId: 'ol_order_1',
      sourceConnectionId: 'src',
      recordStatus: 'ready',
      orderSnapshot: ORDER_SNAPSHOT,
    }),
  };
  const products = {
    getVariantsByIds: jest
      .fn()
      .mockResolvedValue([
        { id: 'v-socks', productId: 'p-socks', sku: 'SOCK', price: opts.variantPrice ?? 19.99 },
      ]),
    getProductsByIds: jest
      .fn()
      .mockResolvedValue([{ id: 'p-socks', name: 'Skarpetki', price: 19.99 }]),
  };
  const adapter = {
    createOrder: opts.createError
      ? jest.fn().mockRejectedValue(opts.createError)
      : jest.fn().mockResolvedValue({ orderId: 'PS-77' }),
  };
  const integrations = { getCapabilityAdapter: jest.fn().mockResolvedValue(adapter) };
  const retryClassifiers = {
    isNonRetryable: jest.fn().mockReturnValue(opts.definiteRefusal ?? false),
  };
  const service = new ReturnExchangeService(
    repository as never,
    products as never,
    integrations as never,
    retryClassifiers as never
  );
  return { service, repository, adapter, orders };
}

const ONE_SOCK = {
  returnId: 'ol_return_1',
  connectionId: 'ps',
  items: [{ variantId: 'v-socks', quantity: 1 }],
};

async function refusal(promise: Promise<unknown>): Promise<ReturnExchangeRefusedError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  );
  if (!(error instanceof ReturnExchangeRefusedError))
    throw new Error(`expected a refusal, got ${String(error)}`);
  return error;
}

describe('ReturnExchangeService (#4624 E5)', () => {
  describe('createExchange', () => {
    it('should create a paid replacement order in the chosen shop and record it when the goods cover it', async () => {
      const { service, repository, adapter, orders } = setup();
      const result = await service.createExchange(
        { ...ONE_SOCK, items: [{ variantId: 'v-socks', quantity: 2 }] },
        orders
      );
      expect(result).toEqual({
        connectionId: 'ps',
        externalOrderId: 'PS-77',
        value: 39.98,
        currency: 'PLN',
        topUp: 0,
      });
      expect(adapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          orderNumber: '1042-WRN_1',
          paymentStatus: 'paid',
          status: 'processing',
          customerId: 'cust-1',
          items: [expect.objectContaining({ variantId: 'v-socks', quantity: 2, price: 19.99 })],
        })
      );
      expect(repository.recordExchangeCreated).toHaveBeenCalledWith('ol_return_1', 'PS-77');
    });

    it('should refuse a replacement dearer than what came back when the top-up is not confirmed', async () => {
      const { service, adapter, orders } = setup({ variantPrice: 99 });
      const error = await refusal(service.createExchange(ONE_SOCK, orders));
      expect(error.reason).toBe('replacement-dearer');
      expect(adapter.createOrder).not.toHaveBeenCalled();
    });

    it('should create a dearer replacement awaiting payment when the operator confirmed the top-up', async () => {
      const { service, adapter, orders } = setup({ variantPrice: 99 });
      const result = await service.createExchange({ ...ONE_SOCK, acknowledgeTopUp: true }, orders);
      expect(result.topUp).toBe(19.01);
      expect(adapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'pending',
          paymentStatus: 'awaiting',
          metadata: expect.objectContaining({ buyerTopUp: 19.01 }),
        })
      );
    });

    it.each([
      [
        'no return line is tied to an order line',
        [{ resolvedOrderLineId: null, quantityAdvised: 1, moneyState: 'not_refundable' }],
      ],
      [
        'one of the lines is not tied to an order line',
        [
          { resolvedOrderLineId: 'item-1', quantityAdvised: 1, moneyState: 'not_refundable' },
          { resolvedOrderLineId: null, quantityAdvised: 1, moneyState: 'not_refundable' },
        ],
      ],
      [
        'the tied order line is gone from the order',
        [{ resolvedOrderLineId: 'item-9', quantityAdvised: 1, moneyState: 'not_refundable' }],
      ],
    ])('should refuse returned-value-unknown and create nothing when %s', async (_case, lines) => {
      const { service, repository, adapter, orders } = setup({ record: { lines } });
      const error = await refusal(
        service.createExchange({ ...ONE_SOCK, acknowledgeTopUp: true }, orders)
      );
      expect(error.reason).toBe('returned-value-unknown');
      expect(repository.claimExchange).not.toHaveBeenCalled();
      expect(adapter.createOrder).not.toHaveBeenCalled();
    });

    it('should give the claim back when the shop definitely refuses the order', async () => {
      const { service, repository, orders } = setup({
        createError: new Error('no stock'),
        definiteRefusal: true,
      });
      const error = await refusal(service.createExchange(ONE_SOCK, orders));
      expect(error.reason).toBe('shop-refused');
      expect(error.providerMessage).toBe('no stock');
      expect(error.inDoubt).toBe(false);
      expect(repository.releaseExchange).toHaveBeenCalledWith('ol_return_1');
      expect(repository.recordExchangeCreated).not.toHaveBeenCalled();
    });

    it('should keep the claim and report it in doubt when the create times out', async () => {
      const { service, repository, orders } = setup({
        createError: new Error('timeout of 30000ms exceeded'),
      });
      const error = await refusal(service.createExchange(ONE_SOCK, orders));
      expect(error.reason).toBe('shop-in-doubt');
      expect(error.inDoubt).toBe(true);
      expect(repository.releaseExchange).not.toHaveBeenCalled();
    });

    it('should name the order when it was created after its claim was released', async () => {
      const { service, repository, orders } = setup();
      repository.recordExchangeCreated.mockResolvedValueOnce(false);
      const error = await refusal(service.createExchange(ONE_SOCK, orders));
      expect(error.reason).toBe('record-failed');
      expect(error.externalOrderId).not.toBeNull();
      expect(repository.releaseExchange).not.toHaveBeenCalled();
    });

    it('should keep the claim and name the order when it was created but could not be recorded', async () => {
      const { service, repository, orders } = setup({ recordFails: true });
      const error = await refusal(service.createExchange(ONE_SOCK, orders));
      expect(error.reason).toBe('record-failed');
      expect(error.externalOrderId).toBe('PS-77');
      expect(repository.releaseExchange).not.toHaveBeenCalled();
    });

    it.each([
      [
        'already-refunded',
        { lines: [{ resolvedOrderLineId: 'item-1', quantityAdvised: 1, moneyState: 'refunded' }] },
      ],
      [
        'already-refunded',
        { lines: [{ resolvedOrderLineId: 'item-1', quantityAdvised: 1, moneyState: 'triggered' }] },
      ],
      [
        'already-refunded',
        { lines: [{ resolvedOrderLineId: 'item-1', quantityAdvised: 1, moneyState: 'in_doubt' }] },
      ],
      ['declined', { declinedAt: new Date() }],
      ['cancelled', { sourceCancelledSeenAt: new Date() }],
      ['not-attributed', { internalOrderId: null }],
    ])(
      'should refuse with %s and create nothing when the return is settled, closed or unattributed',
      async (reason, record) => {
        const { service, repository, adapter, orders } = setup({ record });
        const error = await refusal(service.createExchange(ONE_SOCK, orders));
        expect(error.reason).toBe(reason);
        expect(repository.claimExchange).not.toHaveBeenCalled();
        expect(adapter.createOrder).not.toHaveBeenCalled();
      }
    );

    it('should not create a second exchange when the claim is already taken', async () => {
      const { service, adapter, orders } = setup({ claimed: false });
      const error = await refusal(service.createExchange(ONE_SOCK, orders));
      expect(error.reason).toBe('already-exchanged');
      expect(adapter.createOrder).not.toHaveBeenCalled();
    });

    it('should throw ReturnNotFoundError when the return does not exist', async () => {
      const { service, repository, orders } = setup();
      repository.findById.mockResolvedValueOnce(null as never);
      await expect(service.createExchange(ONE_SOCK, orders)).rejects.toBeInstanceOf(
        ReturnNotFoundError
      );
    });
  });

  describe('resolveInDoubt', () => {
    const IN_DOUBT = {
      exchange: {
        connectionId: 'ps',
        externalOrderId: null,
        // Past the window in which the shop's create may still be running.
        requestedAt: new Date(Date.now() - EXCHANGE_CREATE_SETTLE_MS - 1000),
        createdAt: null,
      },
    };

    it('should record the order the operator found in the shop when the exchange is in doubt', async () => {
      const { service, repository } = setup({ record: IN_DOUBT });
      const after = await service.resolveInDoubt({
        returnId: 'ol_return_1',
        externalOrderId: ' PS-88 ',
      });
      expect(repository.recordExchangeCreated).toHaveBeenCalledWith('ol_return_1', 'PS-88');
      expect(repository.releaseExchange).not.toHaveBeenCalled();
      expect(after.exchange?.externalOrderId).toBe('PS-88');
    });

    it('should give the claim back when the operator says no order was created', async () => {
      const { service, repository } = setup({ record: IN_DOUBT });
      const after = await service.resolveInDoubt({ returnId: 'ol_return_1', notCreated: true });
      expect(repository.releaseExchange).toHaveBeenCalledWith('ol_return_1');
      expect(repository.recordExchangeCreated).not.toHaveBeenCalled();
      expect(after.exchange).toBeNull();
    });

    it('should refuse "not created" while the shop may still be creating the order', async () => {
      const { service, repository } = setup({
        record: { exchange: { ...IN_DOUBT.exchange, requestedAt: new Date(Date.now() - 60_000) } },
      });
      const error = await refusal(
        service.resolveInDoubt({ returnId: 'ol_return_1', notCreated: true })
      );
      expect(error.reason).toBe('exchange-in-progress');
      expect(repository.releaseExchange).not.toHaveBeenCalled();
    });

    it('should still record an order found in the shop while the claim is young', async () => {
      const { service } = setup({
        record: { exchange: { ...IN_DOUBT.exchange, requestedAt: new Date() } },
      });
      const after = await service.resolveInDoubt({
        returnId: 'ol_return_1',
        externalOrderId: 'PS-88',
      });
      expect(after.exchange?.externalOrderId).toBe('PS-88');
    });

    it.each([
      ['there is no exchange', { exchange: null }],
      [
        'the exchange order is already recorded',
        {
          exchange: {
            connectionId: 'ps',
            externalOrderId: 'PS-77',
            requestedAt: new Date(),
            createdAt: new Date(),
          },
        },
      ],
    ])('should refuse not-in-doubt and write nothing when %s', async (_case, record) => {
      const { service, repository } = setup({ record });
      const error = await refusal(
        service.resolveInDoubt({ returnId: 'ol_return_1', notCreated: true })
      );
      expect(error.reason).toBe('not-in-doubt');
      expect(repository.releaseExchange).not.toHaveBeenCalled();
      expect(repository.recordExchangeCreated).not.toHaveBeenCalled();
    });

    it('should refuse not-in-doubt when a concurrent resolve already answered', async () => {
      const { service, repository } = setup({ record: IN_DOUBT });
      // The guarded write lost the race: someone else recorded another order first.
      repository.recordExchangeCreated.mockImplementationOnce(() => Promise.resolve(false));
      repository.findById
        .mockImplementationOnce(() =>
          Promise.resolve({ ...IN_DOUBT, id: 'ol_return_1', lines: [] } as never)
        )
        .mockImplementationOnce(() =>
          Promise.resolve({
            id: 'ol_return_1',
            lines: [],
            exchange: { ...IN_DOUBT.exchange, externalOrderId: 'PS-1' },
          } as never)
        );
      const error = await refusal(
        service.resolveInDoubt({ returnId: 'ol_return_1', externalOrderId: 'PS-88' })
      );
      expect(error.reason).toBe('not-in-doubt');
    });

    it.each([
      ['an empty order number', { returnId: 'ol_return_1', externalOrderId: '  ' }],
      ['both answers', { returnId: 'ol_return_1', externalOrderId: 'PS-88', notCreated: true }],
    ])('should refuse resolve-invalid when given %s', async (_case, input) => {
      const { service } = setup({ record: IN_DOUBT });
      const error = await refusal(service.resolveInDoubt(input));
      expect(error.reason).toBe('resolve-invalid');
    });
  });
});
