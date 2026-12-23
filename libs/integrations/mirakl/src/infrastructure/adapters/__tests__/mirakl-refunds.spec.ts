/**
 * Mirakl Refunds: unit tests
 *
 * @module libs/integrations/mirakl/src/infrastructure/adapters
 */
import type { ExecuteRefundCommand } from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';
import { MiraklApiException } from '../../../domain/exceptions/mirakl-api.exception';
import { MiraklAuthenticationException } from '../../../domain/exceptions/mirakl-authentication.exception';
import { MiraklRateLimitException } from '../../../domain/exceptions/mirakl-rate-limit.exception';
import { MiraklRefundInDoubtException } from '../../../domain/exceptions/mirakl-refund-in-doubt.exception';
import type { MiraklOrder } from '../../../domain/types/mirakl-order.types';
import { empikOperatorProfile } from '../../../operators/empik.profile';
import type { IMiraklHttpClient } from '../../http/mirakl-http-client.interface';
import { MiraklRefundExecutor, MiraklRefundReader } from '../mirakl-refunds';
import { InMemoryMiraklRefundStore } from './in-memory-mirakl-refund-store';

const ORDER: MiraklOrder = {
  order_id: '1001-A',
  currency_iso_code: 'PLN',
  order_tax_mode: 'TAX_INCLUDED',
  order_lines: [
    {
      order_line_id: '1001-A-1',
      price: 30,
      shipping_price: 10,
      taxes: [{ code: 'VAT', amount: 5.61 }],
      refunds: [],
    },
    { order_line_id: '1001-A-2', price: 20, shipping_price: 0, refunds: [] },
  ],
};

function fakeHttp(order: MiraklOrder | null = ORDER): {
  client: IMiraklHttpClient;
  get: jest.Mock;
  put: jest.Mock;
} {
  const get = jest.fn(() =>
    Promise.resolve({ status: 200, data: { orders: order ? [order] : [] } })
  );
  const put = jest.fn(() =>
    Promise.resolve({
      status: 200,
      data: { refunds: [{ refund_id: 'R-1', order_refund_id: 'OR-1' }] },
    })
  );
  return { client: { get, put } as unknown as IMiraklHttpClient, get, put };
}

function command(overrides: Partial<ExecuteRefundCommand> = {}): ExecuteRefundCommand {
  return {
    externalOrderId: '1001-A',
    externalReturnId: null,
    amount: '35.00',
    currency: 'PLN',
    reason: 'defective',
    note: null,
    idempotencyKey: 'refund-key-1',
    ...overrides,
  };
}

function executor(
  http: IMiraklHttpClient,
  store: InMemoryMiraklRefundStore | null = new InMemoryMiraklRefundStore()
): MiraklRefundExecutor {
  return new MiraklRefundExecutor(
    'conn-1',
    http,
    'Empik',
    empikOperatorProfile.refundReasonCodes,
    store ?? undefined
  );
}

describe('MiraklRefundExecutor', () => {
  it('should spread the amount over product parts first, then shipping', async () => {
    const http = fakeHttp();

    const result = await executor(http.client).executeRefund(command({ amount: '55.00' }));

    expect(result).toMatchObject({
      outcome: 'accepted',
      providerRefundId: 'OR-1',
      refundedAt: null,
    });
    const [path, body] = http.put.mock.calls[0] as [string, { refunds: unknown[] }];
    expect(path).toBe('/api/orders/refund');
    expect(body).toEqual({
      order_tax_mode: 'TAX_INCLUDED',
      refunds: [
        {
          order_line_id: '1001-A-1',
          amount: 30,
          shipping_amount: 5,
          currency_iso_code: 'PLN',
          reason_code: 'REFUND_21',
          taxes: [{ code: 'VAT', amount: 5.61 }],
        },
        {
          order_line_id: '1001-A-2',
          amount: 20,
          shipping_amount: 0,
          currency_iso_code: 'PLN',
          reason_code: 'REFUND_21',
        },
      ],
    });
  });

  it('should refund taxes in proportion to the part refunded', async () => {
    const http = fakeHttp();

    await executor(http.client).executeRefund(command({ amount: '15.00' }));

    const [, body] = http.put.mock.calls[0] as [
      string,
      { refunds: Array<Record<string, unknown>> },
    ];
    expect(body.refunds).toEqual([
      expect.objectContaining({
        amount: 15,
        shipping_amount: 0,
        taxes: [{ code: 'VAT', amount: 2.8 }],
      }),
    ]);
  });

  it('should count what was already refunded on a line', async () => {
    const http = fakeHttp({
      ...ORDER,
      order_lines: [
        { order_line_id: 'L1', price: 30, shipping_price: 0, refunds: [{ amount: 25 }] },
      ],
    });

    const result = await executor(http.client).executeRefund(command({ amount: '10.00' }));

    expect(result.outcome).toBe('denied');
    expect(result.providerMessage).toContain('5.00 PLN left');
    expect(http.put).not.toHaveBeenCalled();
  });

  describe('cancelled lines', () => {
    const WITH_CANCELLED: MiraklOrder = {
      ...ORDER,
      order_lines: [
        { order_line_id: 'L1', order_line_state: 'CANCELED', price: 40, shipping_price: 0, refunds: [] },
        { order_line_id: 'L2', order_line_state: 'SHIPPED', price: 30, shipping_price: 0, refunds: [] },
      ],
    };

    it('should allocate the refund only to the live line when another line is cancelled', async () => {
      const http = fakeHttp(WITH_CANCELLED);

      await executor(http.client).executeRefund(command({ amount: '30.00' }));

      const [, body] = http.put.mock.calls[0] as [string, { refunds: Array<{ order_line_id: string }> }];
      expect(body.refunds.map((refund) => refund.order_line_id)).toEqual(['L2']);
    });

    it('should refuse a refund above what the live lines have left when a cancelled line had room', async () => {
      const http = fakeHttp(WITH_CANCELLED);

      const result = await executor(http.client).executeRefund(command({ amount: '35.00' }));

      expect(result.outcome).toBe('denied');
      expect(result.providerMessage).toContain('30.00 PLN left');
      expect(http.put).not.toHaveBeenCalled();
    });
  });

  it('should deny a refund on a tax-excluded order without calling OR28', async () => {
    const http = fakeHttp({ ...ORDER, order_tax_mode: 'TAX_EXCLUDED' });

    const result = await executor(http.client).executeRefund(command({ amount: '10.00' }));

    expect(result.outcome).toBe('denied');
    expect(result.providerMessage).toContain('TAX_EXCLUDED');
    expect(http.put).not.toHaveBeenCalled();
  });

  it('should answer a repeated key from the first refund without sending again', async () => {
    const http = fakeHttp();
    const store = new InMemoryMiraklRefundStore();

    await executor(http.client, store).executeRefund(command());
    const second = await executor(http.client, store).executeRefund(command());

    expect(http.put).toHaveBeenCalledTimes(1);
    expect(second).toMatchObject({ outcome: 'accepted', providerRefundId: 'OR-1' });
  });

  it('should treat a key whose first attempt did not finish as in doubt', async () => {
    const http = fakeHttp();
    http.put.mockRejectedValueOnce(new Error('socket hang up'));
    const store = new InMemoryMiraklRefundStore();

    await expect(executor(http.client, store).executeRefund(command())).rejects.toThrow(
      'socket hang up'
    );
    await expect(executor(http.client, store).executeRefund(command())).rejects.toBeInstanceOf(
      MiraklRefundInDoubtException
    );
    expect(http.put).toHaveBeenCalledTimes(1);
  });

  it('should send OR28 as a request the client must not retry', async () => {
    const http = fakeHttp();

    await executor(http.client).executeRefund(command());

    expect(http.put).toHaveBeenCalledWith('/api/orders/refund', expect.any(Object), {
      idempotent: false,
    });
  });

  it.each([
    ['a rate limit', new MiraklRateLimitException('slow down')],
    ['a rejected key', new MiraklAuthenticationException('forbidden', 403)],
  ])('should deny %s and free the key, because Mirakl wrote nothing', async (_name, error) => {
    const http = fakeHttp();
    http.put.mockRejectedValueOnce(error);
    const store = new InMemoryMiraklRefundStore();

    const first = await executor(http.client, store).executeRefund(command());
    const second = await executor(http.client, store).executeRefund(command());

    expect(first.outcome).toBe('denied');
    expect(second.outcome).toBe('accepted');
  });

  it('should answer as in doubt when another call claimed the key after the read', async () => {
    const http = fakeHttp();
    const store = new InMemoryMiraklRefundStore();
    jest.spyOn(store, 'claimAttempt').mockResolvedValueOnce({ state: 'sending' });

    await expect(executor(http.client, store).executeRefund(command())).rejects.toBeInstanceOf(
      MiraklRefundInDoubtException
    );
    expect(http.put).not.toHaveBeenCalled();
  });

  it('should deny a refund whose order cannot be read, sending nothing', async () => {
    const http = fakeHttp();
    http.get.mockRejectedValueOnce(new MiraklRateLimitException('slow down'));

    const result = await executor(http.client).executeRefund(command());

    expect(result.outcome).toBe('denied');
    expect(http.put).not.toHaveBeenCalled();
  });

  it('should deny a 4xx refusal and free the key for a corrected retry', async () => {
    const http = fakeHttp();
    http.put.mockRejectedValueOnce(new MiraklApiException('bad', 400, 'INVALID'));
    const store = new InMemoryMiraklRefundStore();

    const first = await executor(http.client, store).executeRefund(command());
    const second = await executor(http.client, store).executeRefund(command());

    expect(first.outcome).toBe('denied');
    expect(second.outcome).toBe('accepted');
  });

  it('should send nothing without a store, an order or a matching currency', async () => {
    const http = fakeHttp();

    expect((await executor(http.client, null).executeRefund(command())).outcome).toBe(
      'denied'
    );
    expect((await executor(fakeHttp(null).client).executeRefund(command())).outcome).toBe('denied');
    expect((await executor(http.client).executeRefund(command({ currency: 'EUR' }))).outcome).toBe(
      'denied'
    );
    expect((await executor(http.client).executeRefund(command({ amount: '1.234' }))).outcome).toBe(
      'denied'
    );
    expect(http.put).not.toHaveBeenCalled();
  });

  describe('store faults', () => {
    it('should deny rather than send when the pre-send key read fails', async () => {
      const http = fakeHttp();
      const store = new InMemoryMiraklRefundStore();
      jest.spyOn(store, 'findAttempt').mockRejectedValue(new Error('db down'));

      const result = await executor(http.client, store).executeRefund(command());

      expect(result.outcome).toBe('denied');
      expect(http.put).not.toHaveBeenCalled();
    });

    it('should deny rather than send when the key cannot be claimed', async () => {
      const http = fakeHttp();
      const store = new InMemoryMiraklRefundStore();
      jest.spyOn(store, 'claimAttempt').mockRejectedValueOnce(new Error('db down'));

      const result = await executor(http.client, store).executeRefund(command());

      expect(result.outcome).toBe('denied');
      expect(http.put).not.toHaveBeenCalled();
    });

    it.each([
      ['a rate limit', new MiraklRateLimitException('slow down')],
      ['a rejected key', new MiraklAuthenticationException('forbidden', 403)],
    ])(
      'should still deny %s when releasing the key fails, not answer in doubt',
      async (_name, error) => {
        const http = fakeHttp();
        http.put.mockRejectedValueOnce(error);
        const store = new InMemoryMiraklRefundStore();
        jest.spyOn(store, 'releaseAttempt').mockRejectedValueOnce(new Error('db down'));

        const result = await executor(http.client, store).executeRefund(command());

        expect(result.outcome).toBe('denied');
      }
    );

    it('should still deny a 4xx refusal when releasing the key fails', async () => {
      const http = fakeHttp();
      http.put.mockRejectedValueOnce(new MiraklApiException('bad', 400, 'INVALID'));
      const store = new InMemoryMiraklRefundStore();
      jest.spyOn(store, 'releaseAttempt').mockRejectedValueOnce(new Error('db down'));

      const result = await executor(http.client, store).executeRefund(command());

      expect(result.outcome).toBe('denied');
    });

    it('should still report the refund accepted when storing the sent result fails', async () => {
      const http = fakeHttp();
      const store = new InMemoryMiraklRefundStore();
      jest.spyOn(store, 'markAttemptSent').mockRejectedValueOnce(new Error('db down'));

      const result = await executor(http.client, store).executeRefund(command());

      expect(result.outcome).toBe('accepted');
      expect(result.providerRefundId).toBe('OR-1');
      expect(http.put).toHaveBeenCalledTimes(1);
    });
  });
});

describe('MiraklRefundReader', () => {
  it('should report each paid line refund with its own amount and payment instant', async () => {
    const http = fakeHttp({
      ...ORDER,
      order_lines: [
        {
          order_line_id: 'L1',
          refunds: [
            {
              id: 'R-1',
              amount: 30,
              shipping_amount: 5,
              refund_state: 'REFUNDED',
              transaction_date: '2026-11-24T10:00:00Z',
            },
            { id: 'R-2', amount: 10, refund_state: 'WAITING_REFUND' },
            { id: 'R-3', amount: 4, state: 'REFUNDED' },
          ],
        },
      ],
    });

    const refunds = await new MiraklRefundReader(
      'conn-1',
      http.client,
      new InMemoryMiraklRefundStore()
    ).listRefunds({
      externalOrderId: '1001-A',
    });

    expect(refunds).toEqual([
      {
        externalRefundId: 'R-1',
        amount: '35.00',
        currency: 'PLN',
        occurredAt: new Date('2026-11-24T10:00:00Z'),
      },
      { externalRefundId: 'R-3', amount: '4.00', currency: 'PLN', occurredAt: null },
    ]);
  });

  it('should report nothing for an order Mirakl does not have', async () => {
    const refunds = await new MiraklRefundReader(
      'conn-1',
      fakeHttp(null).client,
      undefined
    ).listRefunds({
      externalOrderId: 'X',
    });

    expect(refunds).toEqual([]);
  });

  it('should report the net amount and warn when the order is TAX_EXCLUDED', async () => {
    const http = fakeHttp({
      ...ORDER,
      order_tax_mode: 'TAX_EXCLUDED',
      order_lines: [
        {
          order_line_id: 'L1',
          refunds: [{ id: 'R-1', amount: 30, shipping_amount: 5, refund_state: 'REFUNDED' }],
        },
      ],
    });
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const refunds = await new MiraklRefundReader(
      'conn-1',
      http.client,
      new InMemoryMiraklRefundStore()
    ).listRefunds({ externalOrderId: '1001-A' });

    expect(refunds).toEqual([
      { externalRefundId: 'R-1', amount: '35.00', currency: 'PLN', occurredAt: null },
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('TAX_EXCLUDED'));
    warn.mockRestore();
  });

  it('should report an unparseable transaction_date as no instant rather than Invalid Date', async () => {
    const http = fakeHttp({
      ...ORDER,
      order_lines: [
        {
          order_line_id: 'L1',
          refunds: [
            {
              id: 'R-1',
              amount: 30,
              refund_state: 'REFUNDED',
              transaction_date: 'not-a-date',
            },
          ],
        },
      ],
    });

    const refunds = await new MiraklRefundReader(
      'conn-1',
      http.client,
      new InMemoryMiraklRefundStore()
    ).listRefunds({ externalOrderId: '1001-A' });

    expect(refunds).toEqual([
      { externalRefundId: 'R-1', amount: '30.00', currency: 'PLN', occurredAt: null },
    ]);
  });
});

describe('a refund OpenLinker sent, once Empik pays it out', () => {
  function paidOut(lineRefundId: string): MiraklOrder {
    return {
      ...ORDER,
      order_lines: [
        {
          order_line_id: '1001-A-1',
          price: 30,
          shipping_price: 10,
          refunds: [
            { id: lineRefundId, amount: 30, shipping_amount: 5, refund_state: 'REFUNDED' },
            { id: 'R-OUTSIDE', amount: 2, refund_state: 'REFUNDED' },
          ],
        },
      ],
    };
  }

  it('should not be observed again when the refund answer names its line refund', async () => {
    const store = new InMemoryMiraklRefundStore();
    await executor(fakeHttp().client, store).executeRefund(command());

    const refunds = await new MiraklRefundReader(
      'conn-1',
      fakeHttp(paidOut('R-1')).client,
      store
    ).listRefunds({ externalOrderId: '1001-A' });

    expect(refunds.map((refund) => refund.externalRefundId)).toEqual(['R-OUTSIDE']);
  });

  it('should not be observed again when only the order read back shows its line refund', async () => {
    const store = new InMemoryMiraklRefundStore();
    const http = fakeHttp();
    http.put.mockResolvedValueOnce({ status: 200, data: {} });
    http.get
      .mockResolvedValueOnce({ status: 200, data: { orders: [ORDER] } })
      .mockResolvedValueOnce({
        status: 200,
        data: {
          orders: [
            {
              ...ORDER,
              order_lines: [
                {
                  order_line_id: '1001-A-1',
                  refunds: [{ id: 'R-NEW', amount: 30, refund_state: 'WAITING_REFUND' }],
                },
              ],
            },
          ],
        },
      });
    await executor(http.client, store).executeRefund(command());

    const refunds = await new MiraklRefundReader(
      'conn-1',
      fakeHttp(paidOut('R-NEW')).client,
      store
    ).listRefunds({ externalOrderId: '1001-A' });

    expect(refunds.map((refund) => refund.externalRefundId)).toEqual(['R-OUTSIDE']);
  });

  it('should still accept the refund when the order cannot be read back', async () => {
    const store = new InMemoryMiraklRefundStore();
    const http = fakeHttp();
    http.get
      .mockResolvedValueOnce({ status: 200, data: { orders: [ORDER] } })
      .mockRejectedValueOnce(new Error('timeout'));

    const result = await executor(http.client, store).executeRefund(command());

    expect(result.outcome).toBe('accepted');
    const refunds = await new MiraklRefundReader(
      'conn-1',
      fakeHttp(paidOut('R-1')).client,
      store
    ).listRefunds({ externalOrderId: '1001-A' });
    expect(refunds.map((refund) => refund.externalRefundId)).toEqual(['R-OUTSIDE']);
  });
});
