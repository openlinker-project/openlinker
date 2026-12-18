/**
 * Mirakl Offer Reader: unit tests
 *
 * @module libs/integrations/mirakl/src/infrastructure/adapters/catalog-master
 */
import { MiraklNetworkException } from '../../../../domain/exceptions/mirakl-network.exception';
import type { IMiraklHttpClient } from '../../../http/mirakl-http-client.interface';
import { MIRAKL_MAX_PAGE_SIZE } from '../../../http/mirakl-pagination';
import { MiraklOfferReader } from '../mirakl-offer-reader';

function readerReturning(data: unknown): { reader: MiraklOfferReader; get: jest.Mock } {
  const get = jest.fn(() => Promise.resolve({ status: 200, data }));
  return { reader: new MiraklOfferReader({ get } as unknown as IMiraklHttpClient), get };
}

describe('MiraklOfferReader.readBySku', () => {
  it.each([
    ['an empty object', {}],
    ['a null body', null],
    ['a null offers field', { offers: null }],
  ])('should raise a retryable error when the response is %s', async (_label, data) => {
    await expect(readerReturning(data).reader.readBySku('SKU-1')).rejects.toBeInstanceOf(
      MiraklNetworkException
    );
  });

  it('should return null when the offers array does not contain the sku', async () => {
    const { reader } = readerReturning({ offers: [{ shop_sku: 'OTHER' }] });

    await expect(reader.readBySku('SKU-1')).resolves.toBeNull();
  });

  it('should return null when the offers array is empty', async () => {
    await expect(readerReturning({ offers: [] }).reader.readBySku('SKU-1')).resolves.toBeNull();
  });

  it('should ask for a full page, so a prefix near-miss cannot push the exact sku off it (#4284 review)', async () => {
    const { reader, get } = readerReturning({ offers: [] });

    await reader.readBySku('SKU-1');

    expect(get).toHaveBeenCalledWith('/api/offers', {
      queryParams: { sku: 'SKU-1', max: MIRAKL_MAX_PAGE_SIZE },
    });
  });
});

describe('MiraklOfferReader.readPage', () => {
  it('should read a page and say whether more remain', async () => {
    const { reader, get } = readerReturning({
      offers: [{ shop_sku: 'SKU-1' }, { shop_sku: 'SKU-2' }],
      total_count: 5,
    });

    const page = await reader.readPage(0, 2);

    expect(get).toHaveBeenCalledWith('/api/offers', { queryParams: { max: 2, offset: 0 } });
    expect(page).toEqual({
      offers: [{ shop_sku: 'SKU-1' }, { shop_sku: 'SKU-2' }],
      read: 2,
      hasMore: true,
    });
  });

  it('should say nothing more remains once a short page is read', async () => {
    const { reader } = readerReturning({ offers: [{ shop_sku: 'SKU-1' }], total_count: 1 });

    await expect(reader.readPage(0, 2)).resolves.toMatchObject({ read: 1, hasMore: false });
  });

  it.each([
    ['an empty object', {}],
    ['a null body', null],
    ['a null offers field', { offers: null }],
  ])(
    'should raise a retryable error instead of ending the sweep early when the response is %s (#4284 review)',
    async (_label, data) => {
      await expect(readerReturning(data).reader.readPage(0, 10)).rejects.toBeInstanceOf(
        MiraklNetworkException
      );
    }
  );
});
