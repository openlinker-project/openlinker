import { ShopProductLinkBlockedException } from '../../../domain/exceptions/shop-product-link.exceptions';
import type {
  ShopProductLinkCheckKey,
  ShopProductLinkCheckRepositoryPort,
} from '../../../domain/ports/shop-product-link-check-repository.port';
import type { ShopProductLinkCheck } from '../../../domain/types/shop-product-link.types';
import type { ShopProductListItem } from '../../../domain/types/shop-product-list.types';
import { OfferLinkingService } from '../offer-linking.service';
import { ShopProductLinkRunService } from '../shop-product-link-run.service';

const KEY = { connectionId: 'shop-1', checkId: 'check-1' };
const LONG = { maxDurationMs: 60_000 };

function item(externalProductId: string, sku: string | null): ShopProductListItem {
  return {
    externalProductId,
    externalParentProductId: null,
    externalVariantId: null,
    name: 'Shirt',
    variantName: null,
    sku,
    barcode: '590-1234-123457',
    url: null,
  };
}

describe('ShopProductLinkRunService', () => {
  let check: ShopProductLinkCheck;
  let checks: Partial<jest.Mocked<ShopProductLinkCheckRepositoryPort>>;
  let links: { linkNextSuggested: jest.Mock };
  let listShopProducts: jest.Mock;
  let adapter: Record<string, unknown>;
  let jobs: { enqueueJob: jest.Mock };
  let service: ShopProductLinkRunService;

  const set = (changes: Partial<ShopProductLinkCheck>): Promise<ShopProductLinkCheck | null> => {
    check = { ...check, ...changes };
    return Promise.resolve(check);
  };

  beforeEach(() => {
    check = {
      ...KEY,
      phase: 'reading',
      cursor: null,
      step: 0,
      readCount: 0,
      approvedByUserId: null,
      startedAt: new Date(),
      finishedAt: null,
      failedAt: null,
      updatedAt: new Date(),
    };
    checks = {
      claim: jest.fn((_key: ShopProductLinkCheckKey) => set({ failedAt: null })),
      nextStep: jest.fn((_key: ShopProductLinkCheckKey) => set({ step: check.step + 1 })),
      fail: jest.fn().mockResolvedValue(undefined),
      savePage: jest.fn((_key, { nextCursor }) =>
        set({ cursor: nextCursor, phase: nextCursor === null ? 'comparing' : 'reading' })
      ),
      listUncompared: jest.fn().mockResolvedValue([]),
      findLinkableVariants: jest.fn().mockResolvedValue([]),
      saveDecisions: jest.fn().mockResolvedValue(undefined),
      finishComparing: jest.fn((_key: ShopProductLinkCheckKey) => set({ phase: 'ready' })),
      finishLinking: jest.fn((_key: ShopProductLinkCheckKey) => set({ phase: 'ready' })),
    };
    links = { linkNextSuggested: jest.fn().mockResolvedValue(0) };
    listShopProducts = jest.fn().mockResolvedValue({ items: [], nextCursor: null });
    adapter = { listShopProducts };
    jobs = { enqueueJob: jest.fn().mockResolvedValue({ jobId: 'job' }) };
    service = new ShopProductLinkRunService(
      checks as never,
      links as never,
      {
        getAdapter: jest.fn().mockResolvedValue({
          connection: { id: KEY.connectionId, config: { masterCatalogConnectionId: 'master-1' } },
        }),
        getCapabilityAdapter: jest.fn(() => Promise.resolve(adapter)),
      } as never,
      jobs as never,
      new OfferLinkingService()
    );
  });

  it('should read the shop to the end, compare it and finish', async () => {
    listShopProducts
      .mockResolvedValueOnce({ items: [item('1', ' A ')], nextCursor: 'c1' })
      .mockResolvedValueOnce({ items: [item('2', '')], nextCursor: null });

    expect(await service.run(KEY, LONG)).toBe('done');

    expect(listShopProducts.mock.calls).toEqual([[{ cursor: null }], [{ cursor: 'c1' }]]);
    expect(checks.savePage).toHaveBeenNthCalledWith(1, expect.anything(), {
      items: [expect.objectContaining({ sku: 'A', barcode: '5901234123457' })],
      nextCursor: 'c1',
    });
    expect(checks.savePage).toHaveBeenNthCalledWith(2, expect.anything(), {
      items: [expect.objectContaining({ sku: null })],
      nextCursor: null,
    });
    expect(checks.finishComparing).toHaveBeenCalled();
  });

  it('should continue from the stored position and never read the shop twice', async () => {
    check.cursor = 'c7';

    await service.run(KEY, LONG);

    expect(listShopProducts).toHaveBeenCalledTimes(1);
    expect(listShopProducts).toHaveBeenCalledWith({ cursor: 'c7' });
  });

  it('should queue the next job when the time is up', async () => {
    expect(await service.run(KEY, { maxDurationMs: 0 })).toBe('continues');

    expect(listShopProducts).not.toHaveBeenCalled();
    expect(jobs.enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'shop:shop-1:product:link:check-1:1' })
    );
  });

  it('should compare the stored rows until none is left', async () => {
    check.phase = 'comparing';
    checks.listUncompared!.mockResolvedValueOnce([
      {
        id: 'row-1',
        externalProductId: '1',
        sku: 'A',
        barcode: '5901234123457',
        mappedVariantId: null,
        mappedToOther: false,
        sameSkuInShop: 1,
        sameBarcodeInShop: 1,
      },
    ]);
    checks.findLinkableVariants!.mockResolvedValue([
      { variantId: 'v1', sku: 'A', ean: null, gtin: null },
    ]);

    expect(await service.run(KEY, LONG)).toBe('done');

    expect(checks.findLinkableVariants).toHaveBeenCalledWith('master-1', {
      skus: ['A'],
      barcodes: ['5901234123457', '05901234123457'],
    });
    expect(checks.saveDecisions).toHaveBeenCalledWith([
      { id: 'row-1', decision: expect.objectContaining({ status: 'suggested', variantId: 'v1' }) },
    ]);
    expect(listShopProducts).not.toHaveBeenCalled();
  });

  it('should link every suggested pair for the user who asked', async () => {
    check = { ...check, phase: 'linking', approvedByUserId: 'user-1' };
    links.linkNextSuggested.mockResolvedValueOnce(25).mockResolvedValueOnce(3);

    expect(await service.run(KEY, LONG)).toBe('done');

    expect(links.linkNextSuggested).toHaveBeenCalledTimes(3);
    expect(links.linkNextSuggested).toHaveBeenCalledWith('shop-1', 25, 'user-1');
    expect(checks.finishLinking).toHaveBeenCalled();
  });

  it('should show the operator that the shop did not answer, and let the job retry', async () => {
    listShopProducts.mockRejectedValue(new Error('timeout'));

    await expect(service.run(KEY, LONG)).rejects.toThrow('timeout');

    expect(checks.fail).toHaveBeenCalledWith(KEY);
    expect(checks.savePage).not.toHaveBeenCalled();
  });

  it('should stop when a newer check took over', async () => {
    checks.savePage!.mockResolvedValue(null);
    expect(await service.run(KEY, LONG)).toBe('replaced');

    checks.claim!.mockResolvedValue(null);
    expect(await service.run(KEY, LONG)).toBe('replaced');
    expect(jobs.enqueueJob).not.toHaveBeenCalled();
  });

  it('should refuse a shop that cannot list its products', async () => {
    adapter = {};

    await expect(service.run(KEY, LONG)).rejects.toBeInstanceOf(ShopProductLinkBlockedException);
  });
});
