import { BuyerMessageRefusedError } from '@openlinker/core/buyer-messages';
import type { Connection } from '@openlinker/core/identifier-mapping';

import { ShoperApiError } from '../../../../domain/exceptions/shoper-api.error';
import type { ShoperHttpClient } from '../../../http/shoper-http-client';
import type { ShoperOrderReferenceProvider } from '../../../shop-context/shoper-order-reference.provider';
import type { ShoperShopContextProvider } from '../../../shop-context/shoper-shop-context.provider';
import { ShoperOrderSourceAdapter } from '../shoper-order-source.adapter';

function adapter(client: Partial<ShoperHttpClient>): ShoperOrderSourceAdapter {
  return new ShoperOrderSourceAdapter(
    client as ShoperHttpClient,
    {} as ShoperOrderReferenceProvider,
    {} as ShoperShopContextProvider,
    { id: 'conn-1' } as Connection
  );
}

describe('Shoper customer notes', () => {
  it('should read the public note and hide the OpenLinker marker in the private one', async () => {
    const get = jest
      .fn()
      .mockResolvedValue({
        data: { order_id: '5', notes_pub: 'Wyślemy jutro', notes_priv: 'OpenLinker order ol_1' },
      });
    const notes = await adapter({ get }).getOrderCustomerNotes({ externalOrderId: '5' });
    expect(get).toHaveBeenCalledWith('/orders/5');
    expect(notes).toEqual({
      mode: 'replace',
      notes: [{ text: 'Wyślemy jutro', createdAt: null }],
      privateNote: null,
    });
  });

  it('should show a private note the shop wrote', async () => {
    const get = jest
      .fn()
      .mockResolvedValue({ data: { order_id: '5', notes_pub: '', notes_priv: 'Stały klient' } });
    const notes = await adapter({ get }).getOrderCustomerNotes({ externalOrderId: '5' });
    expect(notes).toEqual({ mode: 'replace', notes: [], privateNote: 'Stały klient' });
  });

  it('should write the public note', async () => {
    const put = jest.fn().mockResolvedValue({ data: 1 });
    await adapter({ put }).writeOrderCustomerNote({ externalOrderId: '5', text: 'Nowa uwaga' });
    expect(put).toHaveBeenCalledWith('/orders/5', { notes_pub: 'Nowa uwaga' });
  });

  it.each([['Notatka jest za długa'], [undefined]])(
    "should pass on only the shop's own words when it refuses the note (%s)",
    async (description) => {
      const put = jest.fn().mockRejectedValue(new ShoperApiError(400, 'invalid_request', description));
      await expect(
        adapter({ put }).writeOrderCustomerNote({ externalOrderId: '5', text: 'a' })
      ).rejects.toMatchObject({ reason: 'channel-refused', providerMessage: description ?? null });
    }
  );

  it('should refuse an id that is not a Shoper order id', async () => {
    await expect(
      adapter({}).writeOrderCustomerNote({ externalOrderId: 'x1', text: 'a' })
    ).rejects.toBeInstanceOf(BuyerMessageRefusedError);
  });
});
