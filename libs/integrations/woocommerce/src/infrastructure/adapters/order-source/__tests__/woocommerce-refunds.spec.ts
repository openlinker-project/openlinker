import { WooCommerceHttpResponseException } from '../../../http/woocommerce-http-response.exception';
import type { IWooCommerceHttpClient } from '../../../http/woocommerce-http-client.interface';
import {
  executeWooCommerceRefund,
  listWooCommerceRefunds,
  refundMarker,
} from '../woocommerce-refunds';

const command = {
  externalOrderId: '24',
  externalReturnId: null,
  amount: '49.00',
  currency: 'PLN',
  reason: 'other' as const,
  note: 'Zwrot kubka',
  idempotencyKey: 'refund:ol_return_1:l1',
};

function client(overrides: Partial<Record<'get' | 'post', jest.Mock>>): IWooCommerceHttpClient {
  return {
    get: jest.fn(() => Promise.resolve([])),
    post: jest.fn(),
    put: jest.fn(),
    ...overrides,
  } as unknown as IWooCommerceHttpClient;
}

describe('WooCommerce refunds', () => {
  it('should ask the gateway to refund and report refunded when WooCommerce says it moved the money', async () => {
    const post = jest.fn(() =>
      Promise.resolve({
        id: 91,
        amount: '49.00',
        refunded_payment: true,
        date_created_gmt: '2026-12-21T10:00:00',
      })
    );
    const http = client({ post });

    const result = await executeWooCommerceRefund(http, command);

    expect(post).toHaveBeenCalledWith('orders/24/refunds', {
      amount: '49.00',
      reason: `Zwrot kubka ${refundMarker(command.idempotencyKey)}`,
      api_refund: true,
    });
    expect(result).toEqual({
      outcome: 'refunded',
      providerRefundId: '91',
      refundedAt: new Date('2026-12-21T10:00:00Z'),
      providerMessage: null,
    });
  });

  it('should return the refund a retry already made instead of refunding twice', async () => {
    const post = jest.fn();
    const get = jest.fn(() =>
      Promise.resolve([
        {
          id: 91,
          reason: `x ${refundMarker(command.idempotencyKey)}`,
          refunded_payment: true,
          date_created_gmt: '2026-12-21T10:00:00',
        },
      ])
    );

    const result = await executeWooCommerceRefund(client({ get, post }), command);

    expect(post).not.toHaveBeenCalled();
    expect(result.providerRefundId).toBe('91');
  });

  it('should report a denial in WooCommerce words when the gateway cannot refund', async () => {
    const post = jest.fn(() =>
      Promise.reject(
        new WooCommerceHttpResponseException(
          400,
          'Bramka nie obsługuje zwrotów',
          'woocommerce_rest_cannot_create_order_refund'
        )
      )
    );

    const result = await executeWooCommerceRefund(client({ post }), command);

    expect(result).toMatchObject({
      outcome: 'denied',
      providerMessage: 'Bramka nie obsługuje zwrotów',
    });
  });

  it('should keep a server error in doubt by throwing', async () => {
    const post = jest.fn(() =>
      Promise.reject(new WooCommerceHttpResponseException(502, 'Bad gateway'))
    );

    await expect(executeWooCommerceRefund(client({ post }), command)).rejects.toThrow(
      'Bad gateway'
    );
  });

  it('should report accepted when WooCommerce recorded the refund but the gateway did not move money', async () => {
    const post = jest.fn(() =>
      Promise.resolve({ id: 92, refunded_payment: false, date_created_gmt: '2026-12-21T10:00:00' })
    );

    const result = await executeWooCommerceRefund(client({ post }), command);

    expect(result).toMatchObject({ outcome: 'accepted', providerRefundId: '92', refundedAt: null });
  });

  it('should read the refunds an order holds with the order currency', async () => {
    const get = jest.fn((path: string) =>
      Promise.resolve(
        path.endsWith('/refunds')
          ? [
              { id: 5, amount: '12.5', date_created_gmt: '2026-12-20T08:00:00' },
              { id: 6, amount: '0.00' },
            ]
          : { currency: 'pln' }
      )
    );

    expect(await listWooCommerceRefunds(client({ get }), '24')).toEqual([
      {
        externalRefundId: '5',
        amount: '12.50',
        currency: 'PLN',
        occurredAt: new Date('2026-12-20T08:00:00Z'),
      },
    ]);
  });
});
