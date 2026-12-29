import type { Connection } from '@openlinker/core/identifier-mapping';
import { isRefundExecutor } from '@openlinker/core/orders';

import {
  AllegroOrderSourceAdapter,
  AllegroRefundingOrderSourceAdapter,
} from '../allegro-order-source.adapter';
import { AllegroApiException } from '../../../domain/exceptions/allegro-api.exception';
import type { IAllegroHttpClient } from '../../http/allegro-http-client.interface';
import { commandIdFor, executeAllegroRefund, planRefund } from '../allegro-refund-executor';

const form = {
  payment: { id: 'pay-1' },
  lineItems: [
    { id: 'li-1', quantity: 2, price: { amount: '49.00', currency: 'PLN' } },
    { id: 'li-2', quantity: 1, price: { amount: '20.00', currency: 'PLN' } },
  ],
  delivery: { cost: { amount: '9.99', currency: 'PLN' } },
};
const command = {
  externalOrderId: 'cf-1',
  externalReturnId: 'ret-1',
  amount: '58.99',
  currency: 'PLN',
  reason: 'other' as const,
  note: null,
  idempotencyKey: 'refund:r1:l1',
  lines: [{ sourceOrderLineId: 'li-1', quantity: 1 }],
};

function client(post: jest.Mock, refunds: unknown[] = []): IAllegroHttpClient {
  const get = jest.fn((path: string) =>
    Promise.resolve({ data: path.startsWith('/order/') ? form : { refunds } })
  );
  return { get, post } as unknown as IAllegroHttpClient;
}

describe('Allegro refund executor', () => {
  it('should refund the returned quantity and the delivery when the amount covers both', async () => {
    const post = jest.fn(() =>
      Promise.resolve({
        data: { id: 'rf-1', status: 'SUCCESS', createdAt: '2026-12-21T10:00:00Z' },
      })
    );

    const result = await executeAllegroRefund(client(post), command);

    expect(post).toHaveBeenCalledWith('/payments/refunds', {
      order: { id: 'cf-1' },
      commandId: commandIdFor('refund:r1:l1'),
      payment: { id: 'pay-1' },
      reason: 'REFUND',
      lineItems: [{ id: 'li-1', type: 'QUANTITY', quantity: 1 }],
      delivery: { value: { amount: '9.99', currency: 'PLN' } },
    });
    expect(result).toEqual({
      outcome: 'refunded',
      providerRefundId: 'rf-1',
      refundedAt: new Date('2026-12-21T10:00:00Z'),
      providerMessage: null,
    });
  });

  it('should send the same command id for the same refund, and a valid UUID', () => {
    expect(commandIdFor('refund:r1:l1')).toBe(commandIdFor('refund:r1:l1'));
    expect(commandIdFor('refund:r1:l1')).not.toBe(commandIdFor('refund:r1:l2'));
    expect(commandIdFor('refund:r1:l1')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
  });

  it('should spread a smaller amount over the lines by value', () => {
    expect(planRefund(form, { ...command, amount: '30.00' })).toEqual({
      lines: [{ id: 'li-1', type: 'AMOUNT', value: { amount: '30.00', currency: 'PLN' } }],
      deliveryCents: 0,
    });
  });

  it('should report accepted while Allegro has not settled the refund', async () => {
    const post = jest.fn(() => Promise.resolve({ data: { id: 'rf-2', status: 'IN_PROGRESS' } }));

    expect(await executeAllegroRefund(client(post), command)).toMatchObject({
      outcome: 'accepted',
      providerRefundId: 'rf-2',
    });
  });

  it('should refund a second return of the same line for the same amount when an earlier refund exists', async () => {
    const post = jest.fn(() => Promise.resolve({ data: { id: 'rf-2', status: 'IN_PROGRESS' } }));
    const http = client(post, [
      {
        id: 'rf-0',
        status: 'SUCCESS',
        totalValue: { amount: '58.99' },
        lineItems: [{ id: 'li-1', quantity: 1 }],
      },
    ]);

    const result = await executeAllegroRefund(http, { ...command, idempotencyKey: 'refund:r2:l1' });

    expect(post).toHaveBeenCalledWith(
      '/payments/refunds',
      expect.objectContaining({ commandId: commandIdFor('refund:r2:l1') })
    );
    expect(result.providerRefundId).toBe('rf-2');
  });

  it('should deny with Allegro words on a 4xx and throw on anything else', async () => {
    const refused = jest.fn(() =>
      Promise.reject(
        new AllegroApiException('bad', 422, '', '', [
          { code: 'X', message: 'm', userMessage: 'Kwota za duża' },
        ])
      )
    );
    expect(await executeAllegroRefund(client(refused), command)).toMatchObject({
      outcome: 'denied',
      providerMessage: 'Kwota za duża',
    });

    const down = jest.fn(() => Promise.reject(new AllegroApiException('down', 503)));
    await expect(executeAllegroRefund(client(down), command)).rejects.toThrow('down');
  });

  it('should deny without calling Allegro when no returned line matches the order', async () => {
    const post = jest.fn();
    const result = await executeAllegroRefund(client(post), {
      ...command,
      lines: [{ sourceOrderLineId: null, quantity: 1 }],
    });
    expect(result.outcome).toBe('denied');
    expect(post).not.toHaveBeenCalled();
  });
});

describe('Allegro refund opt-in', () => {
  it('should be a refund executor only on a connection that opted in', () => {
    const http = client(jest.fn());
    const connection = { id: 'c1', config: { environment: 'sandbox' } } as unknown as Connection;

    expect(isRefundExecutor(new AllegroOrderSourceAdapter('c1', http, connection))).toBe(false);
    expect(isRefundExecutor(new AllegroRefundingOrderSourceAdapter('c1', http, connection))).toBe(
      true
    );
  });
});
