import { IdentifierMappingConflictException } from '@openlinker/core/identifier-mapping';

import {
  ShopProductLinkBlockedException,
  ShopProductLinkBusyException,
  ShopProductLinkNotFoundException,
} from '../../../domain/exceptions/shop-product-link.exceptions';
import type {
  ShopProductLinkCheckKey,
  ShopProductLinkCheckRepositoryPort,
} from '../../../domain/ports/shop-product-link-check-repository.port';
import type { ShopProductLinkRepositoryPort } from '../../../domain/ports/shop-product-link-repository.port';
import type {
  ShopProductLink,
  ShopProductLinkCheck,
} from '../../../domain/types/shop-product-link.types';
import { ShopProductLinkService } from '../shop-product-link.service';

const SHOP = 'shop-1';

function check(overrides: Partial<ShopProductLinkCheck> = {}): ShopProductLinkCheck {
  return {
    connectionId: SHOP,
    checkId: 'check-1',
    phase: 'ready',
    cursor: null,
    step: 3,
    readCount: 10,
    approvedByUserId: null,
    startedAt: new Date(),
    finishedAt: new Date(),
    failedAt: null,
    updatedAt: new Date(),
    ...overrides,
  };
}

function link(overrides: Partial<ShopProductLink> = {}): ShopProductLink {
  return {
    id: 'row-1',
    connectionId: SHOP,
    externalProductId: '10',
    externalParentProductId: null,
    externalVariantId: null,
    name: 'Shirt',
    variantName: null,
    sku: 'A',
    barcode: null,
    url: null,
    status: 'suggested',
    reason: null,
    method: 'sku',
    variantId: 'v1',
    candidateVariantIds: [],
    approvedAt: null,
    ...overrides,
  };
}

describe('ShopProductLinkService', () => {
  let checks: jest.Mocked<ShopProductLinkCheckRepositoryPort>;
  let links: jest.Mocked<ShopProductLinkRepositoryPort>;
  let streamItems: { restoreItem: jest.Mock };
  let connection: { id: string; config: Record<string, unknown>; enabledCapabilities: string[] };
  let mappings: {
    getOrCreateExactMapping: jest.Mock;
    getInternalId: jest.Mock;
    deleteMapping: jest.Mock;
  };
  let adapter: Record<string, unknown>;
  let jobs: { enqueueJob: jest.Mock };
  let service: ShopProductLinkService;

  beforeEach(() => {
    checks = {
      find: jest.fn().mockResolvedValue(check()),
      begin: jest.fn(({ checkId }: ShopProductLinkCheckKey, _stalledBefore: Date) =>
        Promise.resolve<ShopProductLinkCheck | null>(check({ checkId, phase: 'reading', step: 0 }))
      ),
      resume: jest.fn().mockResolvedValue(check({ phase: 'reading', step: 4 })),
      beginLinking: jest.fn().mockResolvedValue(check({ phase: 'linking', step: 4 })),
      claim: jest.fn(),
      nextStep: jest.fn(),
      fail: jest.fn().mockResolvedValue(undefined),
      savePage: jest.fn(),
      listUncompared: jest.fn(),
      findLinkableVariants: jest.fn(),
      saveDecisions: jest.fn(),
      finishComparing: jest.fn(),
      finishLinking: jest.fn(),
      listWithSuggestions: jest.fn().mockResolvedValue([]),
    };
    links = {
      list: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue({ suggested: 1, unclear: 0, unmatched: 0, linked: 0 }),
      findByIds: jest.fn().mockResolvedValue([link()]),
      describeVariants: jest.fn((ids: readonly string[]) =>
        Promise.resolve(
          ids.map((variantId) => ({
            variantId,
            productId: 'p1',
            productName: 'Shirt',
            attributes: null,
            sku: 'A',
            barcode: null,
          }))
        )
      ),
      findObstacle: jest.fn().mockResolvedValue(null),
      markLinked: jest.fn().mockResolvedValue(undefined),
      refuse: jest.fn().mockResolvedValue(undefined),
      markUnlinked: jest.fn().mockResolvedValue(undefined),
      hasLinkedSibling: jest.fn().mockResolvedValue(false),
      keepsVariantsSeparate: jest.fn(),
    };
    streamItems = { restoreItem: jest.fn().mockResolvedValue(undefined) };
    connection = {
      id: SHOP,
      config: { masterCatalogConnectionId: 'master-1' },
      enabledCapabilities: ['ProductPublisher'],
    };
    mappings = {
      getOrCreateExactMapping: jest.fn().mockResolvedValue('10'),
      getInternalId: jest.fn(),
      deleteMapping: jest.fn().mockResolvedValue(undefined),
    };
    adapter = { listShopProducts: jest.fn() };
    jobs = { enqueueJob: jest.fn().mockResolvedValue({ jobId: 'job' }) };
    service = new ShopProductLinkService(
      checks,
      links,
      streamItems as never,
      {
        get: jest.fn(() => Promise.resolve(connection)),
        list: jest.fn().mockResolvedValue([{ id: SHOP, name: 'My shop' }]),
      } as never,
      mappings as never,
      { getCapabilityAdapter: jest.fn(() => Promise.resolve(adapter)) } as never,
      jobs as never
    );
  });

  describe('startCheck', () => {
    it('should start a new check and queue its first job', async () => {
      await service.startCheck(SHOP, { resume: false });

      const { checkId } = checks.begin.mock.calls[0][0];
      expect(jobs.enqueueJob).toHaveBeenCalledWith({
        jobType: 'shop.product.link',
        connectionId: SHOP,
        payload: { schemaVersion: 1, checkId },
        idempotencyKey: `shop:${SHOP}:product:link:${checkId}:0`,
      });
    });

    it('should continue a stopped check under a job key of its own', async () => {
      await service.startCheck(SHOP, { resume: true });

      expect(checks.begin).not.toHaveBeenCalled();
      expect(jobs.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: `shop:${SHOP}:product:link:check-1:4` })
      );
    });

    it('should refuse while another check runs', async () => {
      checks.begin.mockResolvedValue(null);

      await expect(service.startCheck(SHOP, { resume: false })).rejects.toBeInstanceOf(
        ShopProductLinkBusyException
      );
      expect(jobs.enqueueJob).not.toHaveBeenCalled();
    });

    it('should not leave a check running when its job could not be queued', async () => {
      jobs.enqueueJob.mockRejectedValue(new Error('redis'));

      await expect(service.startCheck(SHOP, { resume: false })).rejects.toThrow('redis');
      expect(checks.fail).toHaveBeenCalled();
    });

    it.each([
      ['has no catalogue', () => void (connection.config = {}), 'no-master-catalogue'],
      [
        'is its own catalogue',
        () => void connection.enabledCapabilities.push('ProductMaster'),
        'shop-not-supported',
      ],
      ['cannot list its products', () => void (adapter = {}), 'shop-not-supported'],
    ])('should refuse a shop that %s', async (_case, arrange, blocker) => {
      arrange();

      const error = await service.startCheck(SHOP, { resume: false }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ShopProductLinkBlockedException);
      expect(error).toMatchObject({ blocker });
    });
  });

  describe('approve', () => {
    it('should write the mappings of a publish, the parent first', async () => {
      links.findByIds.mockResolvedValue([
        link({ externalProductId: '10:7', externalParentProductId: '10', externalVariantId: '7' }),
      ]);

      expect(await service.approve(SHOP, [{ linkId: 'row-1' }], 'user-1')).toEqual({
        linked: 1,
        refused: 0,
      });
      expect(mappings.getOrCreateExactMapping.mock.calls).toEqual([
        ['ShopProduct', '10', 'p1', SHOP],
        ['ShopProduct', '10:7', 'v1', SHOP],
        ['ShopProductVariant', '7', 'v1', SHOP],
      ]);
      expect(links.markLinked).toHaveBeenCalledWith('row-1', 'v1', 'user-1');
    });

    it('should let automatic publishing take the product as it is', async () => {
      await service.approve(SHOP, [{ linkId: 'row-1' }], null);

      expect(streamItems.restoreItem).toHaveBeenCalledWith(
        { connectionId: SHOP, variantId: 'v1' },
        null
      );
    });

    it('should change nothing and say why when the pair would harm the shop', async () => {
      links.findObstacle.mockResolvedValue('different-variants');

      expect(await service.approve(SHOP, [{ linkId: 'row-1' }], null)).toEqual({
        linked: 0,
        refused: 1,
      });
      expect(mappings.getOrCreateExactMapping).not.toHaveBeenCalled();
      expect(links.refuse).toHaveBeenCalledWith('row-1', 'different-variants', 'v1');
    });

    it('should keep the mapping another publish wrote first', async () => {
      mappings.getOrCreateExactMapping.mockRejectedValue(
        new IdentifierMappingConflictException('ShopProduct', '10', SHOP, 'v2', 'v1')
      );

      expect(await service.approve(SHOP, [{ linkId: 'row-1' }], null)).toMatchObject({
        refused: 1,
      });
      expect(links.refuse).toHaveBeenCalledWith('row-1', 'linked-elsewhere', 'v1');
      expect(links.markLinked).not.toHaveBeenCalled();
    });

    it('should drop a pair whose variant left the catalogue', async () => {
      links.describeVariants.mockResolvedValue([]);

      expect(await service.approve(SHOP, [{ linkId: 'row-1' }], null)).toMatchObject({
        refused: 1,
      });
      expect(links.refuse).toHaveBeenCalledWith('row-1', null, 'v1');
    });

    describe('an unclear row', () => {
      const unclear = {
        status: 'unclear' as const,
        reason: 'several-in-catalogue' as const,
        variantId: null,
        candidateVariantIds: ['v1', 'v2'],
      };

      it('should link the candidate the operator picked', async () => {
        links.findByIds.mockResolvedValue([link(unclear)]);

        await service.approve(SHOP, [{ linkId: 'row-1', variantId: 'v2' }], null);

        expect(links.markLinked).toHaveBeenCalledWith('row-1', 'v2', null);
      });

      it.each([
        ['without a pick', unclear, undefined],
        ['with a variant that is no candidate', unclear, 'v3'],
        [
          'when a pick cannot settle it',
          { ...unclear, reason: 'different-variants' as const },
          'v1',
        ],
      ])('should not link it %s', async (_case, row, variantId) => {
        links.findByIds.mockResolvedValue([link(row)]);

        expect(await service.approve(SHOP, [{ linkId: 'row-1', variantId }], null)).toEqual({
          linked: 0,
          refused: 1,
        });
        expect(mappings.getOrCreateExactMapping).not.toHaveBeenCalled();
      });
    });

    it('should refuse while the shop is being checked', async () => {
      checks.find.mockResolvedValue(check({ phase: 'reading' }));

      await expect(service.approve(SHOP, [{ linkId: 'row-1' }], null)).rejects.toBeInstanceOf(
        ShopProductLinkBusyException
      );
    });
  });

  describe('linkNextSuggested', () => {
    it('should ask only for suggested rows, so an unclear one is never linked', async () => {
      links.list.mockResolvedValue([link(), link({ id: 'row-2', variantId: 'v2' })]);

      expect(await service.linkNextSuggested(SHOP, 25, 'user-1')).toBe(2);
      expect(links.list).toHaveBeenCalledWith(SHOP, { status: 'suggested', limit: 25, offset: 0 });
      expect(links.markLinked).toHaveBeenCalledTimes(2);
    });
  });

  describe('unlink', () => {
    const linked = link({
      status: 'linked',
      approvedAt: new Date(),
      externalProductId: '10:7',
      externalParentProductId: '10',
      externalVariantId: '7',
    });

    beforeEach(() => {
      links.findByIds.mockResolvedValue([linked]);
      mappings.getInternalId.mockImplementation((_type: string, externalId: string) =>
        Promise.resolve(externalId === '10' ? 'p1' : 'v1')
      );
    });

    it('should remove the mappings and never touch the shop', async () => {
      await service.unlink(SHOP, 'row-1');

      expect(mappings.deleteMapping.mock.calls).toEqual([
        ['ShopProduct', '10:7', SHOP],
        ['ShopProductVariant', '7', SHOP],
        ['ShopProduct', '10', SHOP],
      ]);
      expect(links.markUnlinked).toHaveBeenCalledWith('row-1');
    });

    it('should keep the parent while another variant is in the shop', async () => {
      links.hasLinkedSibling.mockResolvedValue(true);

      await service.unlink(SHOP, 'row-1');

      expect(mappings.deleteMapping).not.toHaveBeenCalledWith('ShopProduct', '10', SHOP);
    });

    it('should leave a mapping that says something else by now', async () => {
      mappings.getInternalId.mockResolvedValue('v9');

      await service.unlink(SHOP, 'row-1');

      expect(mappings.deleteMapping).not.toHaveBeenCalled();
    });

    it('should refuse a product OpenLinker published itself', async () => {
      links.findByIds.mockResolvedValue([{ ...linked, approvedAt: null }]);

      await expect(service.unlink(SHOP, 'row-1')).rejects.toBeInstanceOf(
        ShopProductLinkNotFoundException
      );
    });
  });

  it('should show a check without a live job as stopped', async () => {
    const silentSince = new Date(Date.now() - 2 * 60 * 60 * 1000);
    checks.find.mockResolvedValue(check({ phase: 'reading', updatedAt: silentSince }));

    expect((await service.getOverview(SHOP)).check).toMatchObject({ failedAt: silentSince });
  });

  it('should name the shops with pairs that wait, and leave out a disabled one', async () => {
    checks.listWithSuggestions.mockResolvedValue([
      { connectionId: SHOP, checkId: 'check-1', suggested: 3 },
      { connectionId: 'disabled', checkId: 'check-2', suggested: 1 },
    ]);

    expect(await service.listAttention()).toEqual([
      { connectionId: SHOP, connectionName: 'My shop', checkId: 'check-1', suggested: 3 },
    ]);
  });
});
