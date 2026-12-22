import type { Connection } from '@openlinker/core/identifier-mapping';
import { isRefundExecutor } from '@openlinker/core/orders';

import {
  WooCommerceOrderSourceAdapter,
  WooCommerceRefundingOrderSourceAdapter,
} from '../../woocommerce-order-source.adapter';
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

function wooGet(path: string, gateway: string): unknown {
  if (path.endsWith('/refunds')) return [];
  if (path.startsWith('/wp-json/wc/v3/payment_gateways/')) {
    return { method_supports: gateway === 'stripe' ? ['products', 'refunds'] : ['products'] };
  }
  return {
    payment_method: gateway,
    payment_method_title: gateway === 'bacs' ? 'Przelew' : 'Karta',
  };
}

function client(overrides: Partial<Record<'get' | 'post', jest.Mock>>): IWooCommerceHttpClient {
  return {
    get: jest.fn((path: string) => Promise.resolve(wooGet(path, 'stripe'))),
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

    expect(post).toHaveBeenCalledWith('/wp-json/wc/v3/orders/24/refunds', {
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

  it('should report a denial in the shop words, not OpenLinker transport text, when WooCommerce answers 4xx', async () => {
    const post = jest.fn(() =>
      Promise.reject(
        new WooCommerceHttpResponseException(
          400,
          'WooCommerce returned HTTP 400: https://shop.example/wp-json/wc/v3/orders/1/refunds',
          'woocommerce_rest_invalid_refund_amount',
          'Kwota zwrotu jest nieprawidłowa'
        )
      )
    );

    const result = await executeWooCommerceRefund(client({ post }), command);

    expect(result).toMatchObject({
      outcome: 'denied',
      providerMessage: 'Kwota zwrotu jest nieprawidłowa',
    });
  });

  it('should report a denial with no message when the shop gave none', async () => {
    const post = jest.fn(() =>
      Promise.reject(
        new WooCommerceHttpResponseException(
          400,
          'WooCommerce returned HTTP 400: https://shop.example/x'
        )
      )
    );

    expect(await executeWooCommerceRefund(client({ post }), command)).toMatchObject({
      outcome: 'denied',
      providerMessage: null,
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

  it('should name the refunded order lines with positive units when the refund carries line items', async () => {
    const get = jest.fn((path: string) =>
      Promise.resolve(
        path.endsWith('/refunds')
          ? [
              {
                id: 7,
                amount: '49.00',
                date_created_gmt: '2026-12-20T08:00:00',
                line_items: [
                  // The refund line's own id is not the order line.
                  { id: 301, quantity: -1, refunded_item_id: 55 },
                  { id: 302, quantity: 0, meta_data: [{ key: '_refunded_item_id', value: '56' }] },
                  { id: 303, quantity: -2 },
                ],
              },
            ]
          : { currency: 'PLN' }
      )
    );

    const [refund] = await listWooCommerceRefunds(client({ get }), '24');

    expect(refund.lines).toEqual([
      { sourceOrderLineId: '55', quantity: 1 },
      { sourceOrderLineId: '56' },
    ]);
  });
});

describe('WooCommerce refund on a gateway that cannot refund', () => {
  it('should record the refund without asking the gateway and tell the merchant to pay', async () => {
    const post = jest.fn(() =>
      Promise.resolve({ id: 93, refunded_payment: false, date_created_gmt: '2026-12-21T10:00:00' })
    );
    const get = jest.fn((path: string) => Promise.resolve(wooGet(path, 'bacs')));

    const result = await executeWooCommerceRefund(client({ get, post }), command);

    expect(post).toHaveBeenCalledWith(
      '/wp-json/wc/v3/orders/24/refunds',
      expect.objectContaining({ api_refund: false })
    );
    expect(result).toMatchObject({ outcome: 'refunded', providerRefundId: '93' });
    expect(result.providerMessage).toContain('"Przelew" cannot send money back');
  });
});

describe('WooCommerce refund opt-in', () => {
  it('should be a refund executor only on a connection that opted in', () => {
    const http = client({});
    const connection = {
      id: 'c1',
      config: { siteUrl: 'https://shop.test' },
    } as unknown as Connection;

    expect(isRefundExecutor(new WooCommerceOrderSourceAdapter(http, connection))).toBe(false);
    expect(isRefundExecutor(new WooCommerceRefundingOrderSourceAdapter(http, connection))).toBe(
      true
    );
  });
});
