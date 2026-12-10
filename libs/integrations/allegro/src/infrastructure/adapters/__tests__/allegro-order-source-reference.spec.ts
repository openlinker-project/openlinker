/**
 * AllegroOrderSourceAdapter.resolveExternalOrderId tests (#4458)
 *
 * @module libs/integrations/allegro/src/infrastructure/adapters/__tests__
 */
import { AllegroOrderSourceAdapter } from '../allegro-order-source.adapter';
import type { IAllegroHttpClient } from '../../http/allegro-http-client.interface';
import { AllegroApiException } from '../../../domain/exceptions/allegro-api.exception';
import { Connection } from '@openlinker/core/identifier-mapping';

const ORDER_ID = '3e895572-9297-4d80-b151-353deb95bff6';
const PAYMENT_ID = 'a71c0f2e-5b4d-4e19-9c3a-2f6d81b0e954';

describe('AllegroOrderSourceAdapter.resolveExternalOrderId', () => {
  let httpClient: jest.Mocked<IAllegroHttpClient>;
  let adapter: AllegroOrderSourceAdapter;

  beforeEach(() => {
    httpClient = { get: jest.fn() } as unknown as jest.Mocked<IAllegroHttpClient>;
    const connection = new Connection(
      'c1',
      'allegro',
      'A',
      'active',
      {},
      'ref',
      new Date(),
      new Date(),
      undefined,
      ['OrderSource']
    );
    adapter = new AllegroOrderSourceAdapter('c1', httpClient, connection);
  });

  it('should return the id unchanged when it is a checkout-form id', async () => {
    httpClient.get.mockResolvedValueOnce({ data: { id: ORDER_ID } } as never);

    await expect(adapter.resolveExternalOrderId(` ${ORDER_ID} `)).resolves.toBe(ORDER_ID);
    expect(httpClient.get).toHaveBeenCalledTimes(1);
    expect(httpClient.get.mock.calls[0][0]).toBe(`/order/checkout-forms/${ORDER_ID}`);
  });

  it('should resolve a payment id to its single checkout form', async () => {
    httpClient.get
      .mockRejectedValueOnce(new AllegroApiException('not found', 404))
      .mockResolvedValueOnce({ data: { checkoutForms: [{ id: ORDER_ID }] } } as never);

    await expect(adapter.resolveExternalOrderId(PAYMENT_ID)).resolves.toBe(ORDER_ID);
    expect(httpClient.get.mock.calls[1]).toEqual([
      '/order/checkout-forms',
      { queryParams: { 'payment.id': PAYMENT_ID, limit: 2 } },
    ]);
  });

  it('should return null when neither an order nor a payment matches', async () => {
    httpClient.get
      .mockRejectedValueOnce(new AllegroApiException('not found', 404))
      .mockResolvedValueOnce({ data: { checkoutForms: [] } } as never);

    await expect(adapter.resolveExternalOrderId(PAYMENT_ID)).resolves.toBeNull();
  });

  it('should return null when one payment covers several checkout forms', async () => {
    httpClient.get
      .mockRejectedValueOnce(new AllegroApiException('not found', 404))
      .mockResolvedValueOnce({ data: { checkoutForms: [{ id: ORDER_ID }, { id: 'other' }] } } as never);

    await expect(adapter.resolveExternalOrderId(PAYMENT_ID)).resolves.toBeNull();
  });

  it('should return null when Allegro refuses the value as an id (422 on a non time-based UUID)', async () => {
    httpClient.get
      .mockRejectedValueOnce(new AllegroApiException('not a time-based uuid', 422))
      .mockRejectedValueOnce(new AllegroApiException('not a time-based uuid', 422));

    await expect(adapter.resolveExternalOrderId(PAYMENT_ID)).resolves.toBeNull();
  });

  it('should return null without calling Allegro when the value is not a UUID', async () => {
    await expect(adapter.resolveExternalOrderId('12345')).resolves.toBeNull();
    expect(httpClient.get).not.toHaveBeenCalled();
  });

  it('should rethrow when Allegro cannot be asked', async () => {
    httpClient.get.mockRejectedValueOnce(new AllegroApiException('boom', 503));

    await expect(adapter.resolveExternalOrderId(ORDER_ID)).rejects.toBeInstanceOf(AllegroApiException);
  });
});
