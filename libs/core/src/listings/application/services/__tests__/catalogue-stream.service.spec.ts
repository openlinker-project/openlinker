import type { CatalogueStreamRepositoryPort } from '../../../domain/ports/catalogue-stream-repository.port';
import type { CatalogueStreamCandidate } from '../../../domain/types/catalogue-stream.types';
import { CATALOGUE_STREAM_MAX_UNANSWERED, CatalogueStreamService } from '../catalogue-stream.service';

const SHOP = 'shop-1';
const MASTER = 'master-1';

function variant(n: number, overrides: Partial<CatalogueStreamCandidate> = {}): CatalogueStreamCandidate {
  return {
    productId: `p${n}`,
    variantId: `v${n}`,
    content: {
      name: `Product ${n}`,
      description: null,
      images: null,
      variantImages: null,
      price: 10,
      currency: 'PLN',
      sku: null,
      barcode: null,
      attributes: null,
      features: null,
      category: null,
      taxRate: null,
    },
    inShop: false,
    item: null,
    recordStatus: null,
    ...overrides,
  };
}

describe('CatalogueStreamService', () => {
  let items: jest.Mocked<CatalogueStreamRepositoryPort>;
  let connections: { get: jest.Mock; list: jest.Mock };
  let integrations: { resolveAdapterMetadata: jest.Mock };
  let publishing: { enqueuePublish: jest.Mock };
  let service: CatalogueStreamService;
  let config: Record<string, unknown>;

  const input = { cursor: null, budget: 10, scanLimit: 1000 };

  beforeEach(() => {
    config = { masterCatalogConnectionId: MASTER, catalogueStream: { enabled: true, status: 'published' } };
    items = {
      listCandidates: jest.fn().mockResolvedValue([]),
      saveItem: jest.fn().mockResolvedValue(undefined),
      restoreItem: jest.fn().mockResolvedValue(undefined),
      countUnanswered: jest.fn().mockResolvedValue(0),
      count: jest.fn().mockResolvedValue({ total: 5, sent: 3, waiting: 1, refused: 1 }),
      summarizeRefusals: jest.fn().mockResolvedValue([]),
      listRefusals: jest.fn().mockResolvedValue([]),
      markRefusedForResend: jest.fn().mockResolvedValue(1),
    };
    connections = {
      get: jest.fn(() => Promise.resolve({ id: SHOP, name: 'Shop', platformType: 'woocommerce', config })),
      list: jest.fn(() => Promise.resolve([{ id: SHOP, name: 'Shop', config }])),
    };
    integrations = { resolveAdapterMetadata: jest.fn().mockResolvedValue({ acceptsCatalogueStream: true }) };
    let record = 0;
    publishing = {
      enqueuePublish: jest.fn(() => Promise.resolve({ jobId: 'j', listingCreationRecord: { id: `r${++record}` } })),
    };
    service = new CatalogueStreamService(
      items,
      connections as never,
      integrations as never,
      publishing as never
    );
  });

  it('should do nothing when the setting is off', async () => {
    config = { masterCatalogConnectionId: MASTER };

    expect(await service.run(SHOP, input)).toMatchObject({ outcome: 'off', published: 0 });
    expect(items.listCandidates).not.toHaveBeenCalled();
  });

  it('should keep its position and send nothing when the stream cannot run here', async () => {
    const cursor = { productId: 'p1', variantId: 'v1' };
    integrations.resolveAdapterMetadata.mockResolvedValueOnce({});
    expect(await service.run(SHOP, { ...input, cursor })).toMatchObject({
      outcome: 'shop-not-supported',
      nextCursor: cursor,
    });

    config = { catalogueStream: { enabled: true } };
    expect(await service.run(SHOP, { ...input, cursor })).toMatchObject({ outcome: 'no-master-catalogue' });
    expect(publishing.enqueuePublish).not.toHaveBeenCalled();
  });

  it('should publish a new variant without a stock and leave shop state alone on updates', async () => {
    items.listCandidates.mockResolvedValueOnce([variant(1)]);

    const result = await service.run(SHOP, input);

    expect(publishing.enqueuePublish).toHaveBeenCalledWith({
      connectionId: SHOP,
      internalVariantId: 'v1',
      status: 'published',
      keepShopState: true,
    });
    expect(result).toEqual({ outcome: 'ran', scanned: 1, published: 1, adopted: 0, nextCursor: null });
  });

  it('should write the request before the publish is queued and the record after it', async () => {
    items.listCandidates.mockResolvedValueOnce([variant(1)]);
    const order: string[] = [];
    items.saveItem.mockImplementation((_key, item) => {
      order.push(`save:${item.listingCreationRecordId}`);
      return Promise.resolve();
    });
    publishing.enqueuePublish.mockImplementation(() => {
      order.push('enqueue');
      return Promise.resolve({ listingCreationRecord: { id: 'r1' } });
    });

    await service.run(SHOP, input);

    expect(order).toEqual(['save:null', 'enqueue', 'save:r1']);
  });

  it('should start no publish on a second run over an unchanged catalogue', async () => {
    items.listCandidates.mockResolvedValueOnce([variant(1)]);
    await service.run(SHOP, input);
    const item = items.saveItem.mock.calls[1][1];
    items.listCandidates.mockResolvedValueOnce([variant(1, { inShop: true, item, recordStatus: 'published' })]);
    publishing.enqueuePublish.mockClear();

    expect(await service.run(SHOP, input)).toMatchObject({ scanned: 1, published: 0 });
    expect(publishing.enqueuePublish).not.toHaveBeenCalled();
  });

  it('should take the content of a product already in the shop as the starting point', async () => {
    items.listCandidates.mockResolvedValueOnce([variant(1, { inShop: true })]);

    expect(await service.run(SHOP, input)).toMatchObject({ adopted: 1, published: 0 });
    expect(items.saveItem).toHaveBeenCalledWith(
      { connectionId: SHOP, variantId: 'v1' },
      { fingerprint: expect.any(String), requestedAt: null, listingCreationRecordId: null }
    );
  });

  it('should stop before the variant the budget does not cover, and resume after the last one', async () => {
    items.listCandidates.mockResolvedValueOnce([variant(1), variant(2), variant(3)]);

    const result = await service.run(SHOP, { ...input, budget: 2 });

    expect(result).toMatchObject({ published: 2, nextCursor: { productId: 'p2', variantId: 'v2' } });
  });

  it('should send only as much as the shop has room for', async () => {
    items.countUnanswered.mockResolvedValueOnce(CATALOGUE_STREAM_MAX_UNANSWERED - 1);
    items.listCandidates.mockResolvedValueOnce([variant(1), variant(2)]);
    expect(await service.run(SHOP, input)).toMatchObject({ published: 1 });

    const cursor = { productId: 'p1', variantId: 'v1' };
    items.countUnanswered.mockResolvedValueOnce(CATALOGUE_STREAM_MAX_UNANSWERED);
    expect(await service.run(SHOP, { ...input, cursor })).toMatchObject({ published: 0, nextCursor: cursor });
  });

  it('should put the row back and fail the run when a publish cannot be queued', async () => {
    const item = { fingerprint: 'old', requestedAt: new Date(0), listingCreationRecordId: 'r0' };
    items.listCandidates.mockResolvedValueOnce([variant(1, { inShop: true, item, recordStatus: 'published' })]);
    publishing.enqueuePublish.mockRejectedValueOnce(new Error('queue down'));

    await expect(service.run(SHOP, input)).rejects.toThrow('queue down');
    expect(items.restoreItem).toHaveBeenCalledWith({ connectionId: SHOP, variantId: 'v1' }, item);
  });

  it('should stop reading at the scan limit and continue from there', async () => {
    const page = Array.from({ length: 200 }, (_, i) =>
      variant(i, { inShop: true, item: null })
    );
    items.listCandidates.mockResolvedValueOnce(page);

    expect(await service.run(SHOP, { ...input, scanLimit: 200 })).toMatchObject({
      scanned: 200,
      nextCursor: { productId: 'p199', variantId: 'v199' },
    });
    expect(items.listCandidates).toHaveBeenCalledTimes(1);
  });

  it('should report the setting, the counts and why it cannot run', async () => {
    expect(await service.getOverview(SHOP)).toMatchObject({
      enabled: true,
      status: 'published',
      blocker: null,
      counts: { total: 5, sent: 3, waiting: 1, refused: 1 },
    });

    integrations.resolveAdapterMetadata.mockResolvedValueOnce({});
    expect(await service.getOverview(SHOP)).toMatchObject({
      blocker: 'shop-not-supported',
      counts: { total: 0 },
    });
  });

  it('should list a shop with refusals only while its stream is on', async () => {
    const lastRefusedAt = new Date('2026-12-29T10:00:00.000Z');
    items.summarizeRefusals.mockResolvedValue([{ connectionId: SHOP, refused: 4, lastRefusedAt }]);
    expect(await service.listAttention()).toEqual([
      { connectionId: SHOP, connectionName: 'Shop', refused: 4, lastRefusedAt },
    ]);

    config = {};
    expect(await service.listAttention()).toEqual([]);
  });
});
