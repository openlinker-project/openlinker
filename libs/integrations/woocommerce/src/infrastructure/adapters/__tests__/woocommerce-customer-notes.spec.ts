import { BuyerMessageRefusedError } from '@openlinker/core/buyer-messages';
import type { Connection } from '@openlinker/core/identifier-mapping';

import type { IWooCommerceHttpClient } from '../../http/woocommerce-http-client.interface';
import { WooCommerceHttpResponseException } from '../../http/woocommerce-http-response.exception';
import { WooCommerceOrderSourceAdapter } from '../woocommerce-order-source.adapter';

function adapter(http: Partial<IWooCommerceHttpClient>): WooCommerceOrderSourceAdapter {
  return new WooCommerceOrderSourceAdapter(
    http as IWooCommerceHttpClient,
    { id: 'c1' } as Connection
  );
}

describe('WooCommerce customer notes', () => {
  it('should read only notes for the customer, oldest first', async () => {
    const get = jest.fn().mockResolvedValue([
      { id: 2, note: 'Wysłane', customer_note: true, date_created_gmt: '2026-12-02T10:00:00' },
      { id: 1, note: 'Przyjęte', customer_note: true, date_created_gmt: '2026-12-01T10:00:00' },
      { id: 3, note: 'prywatna', customer_note: false, date_created_gmt: '2026-12-03T10:00:00' },
    ]);
    const notes = await adapter({ get }).getOrderCustomerNotes({ externalOrderId: '15' });
    expect(get).toHaveBeenCalledWith('/wp-json/wc/v3/orders/15/notes', { type: 'customer' });
    expect(notes.mode).toBe('append');
    expect(notes.notes.map((n) => n.text)).toEqual(['Przyjęte', 'Wysłane']);
  });

  it('should save a note as a customer note', async () => {
    const post = jest.fn().mockResolvedValue({});
    await adapter({ post }).writeOrderCustomerNote({ externalOrderId: '15', text: 'Paczka jutro' });
    expect(post).toHaveBeenCalledWith('/wp-json/wc/v3/orders/15/notes', {
      note: 'Paczka jutro',
      customer_note: true,
    });
  });

  it.each([['Nieprawidłowa notatka'], [undefined]])(
    "should report a refusal with only the shop's own words (%s)",
    async (shopMessage) => {
      const post = jest
        .fn()
        .mockRejectedValue(
          new WooCommerceHttpResponseException(400, 'WooCommerce returned HTTP 400: https://shop.example/x', 'code', shopMessage)
        );
      const err: unknown = await adapter({ post })
        .writeOrderCustomerNote({ externalOrderId: '15', text: 'x' })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BuyerMessageRefusedError);
      expect(err).toMatchObject({ reason: 'channel-refused', providerMessage: shopMessage ?? null });
    }
  );
});
