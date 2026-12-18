/**
 * Mirakl Offer Reader: unit tests
 *
 * @module libs/integrations/mirakl/src/infrastructure/adapters/catalog-master
 */
import { MiraklNetworkException } from '../../../../domain/exceptions/mirakl-network.exception';
import type { IMiraklHttpClient } from '../../../http/mirakl-http-client.interface';
import { MiraklOfferReader } from '../mirakl-offer-reader';

function readerReturning(data: unknown): MiraklOfferReader {
  const get = jest.fn(() => Promise.resolve({ status: 200, data }));
  return new MiraklOfferReader({ get } as unknown as IMiraklHttpClient);
}

describe('MiraklOfferReader.readBySku', () => {
  it.each([
    ['an empty object', {}],
    ['a null body', null],
    ['a null offers field', { offers: null }],
  ])('should raise a retryable error when the response is %s', async (_label, data) => {
    await expect(readerReturning(data).readBySku('SKU-1')).rejects.toBeInstanceOf(
      MiraklNetworkException
    );
  });

  it('should return null when the offers array does not contain the sku', async () => {
    const reader = readerReturning({ offers: [{ shop_sku: 'OTHER' }] });

    await expect(reader.readBySku('SKU-1')).resolves.toBeNull();
  });

  it('should return null when the offers array is empty', async () => {
    await expect(readerReturning({ offers: [] }).readBySku('SKU-1')).resolves.toBeNull();
  });
});
