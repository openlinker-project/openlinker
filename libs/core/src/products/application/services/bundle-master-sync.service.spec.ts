import { CapabilityNotSupportedException } from '@openlinker/core/integrations';
import { BundleMasterSyncService } from './bundle-master-sync.service';
import { BundleMasterSyncRefusedError } from '../../domain/exceptions/bundle-definition.errors';
import { MasterBundleUnreadableError } from '../../domain/exceptions/master-bundle-unreadable.error';
import {
  BundleDefinitionInvalidError,
  BundleNestingError,
} from '../../domain/exceptions/bundle-definition.errors';
import type { BundleDefinition, BundleDefinitionVersion } from '../../domain/types/bundle.types';

describe('BundleMasterSyncService', () => {
  const variantRows: Record<string, { id: string; productId: string }> = {
    ol_variant_pack: { id: 'ol_variant_pack', productId: 'ol_product_pack' },
    ol_variant_a: { id: 'ol_variant_a', productId: 'ol_product_a' },
  };

  function build(opts: {
    adapter: unknown;
    composition?: unknown;
    mappedVariants?: Record<string, string>;
    existing?: boolean;
    current?: BundleDefinition | null;
    history?: BundleDefinitionVersion[];
    liveVariants?: { id: string; isStale?: boolean }[];
  }) {
    const adapter = opts.adapter as Record<string, unknown>;
    if (opts.composition !== undefined) {
      adapter.readBundleComposition = jest.fn().mockResolvedValue(opts.composition);
    }
    const integrations = {
      getCapabilityAdapter: jest.fn().mockResolvedValue(adapter),
      getAdapter: jest.fn().mockResolvedValue({ connection: { name: 'Shop' } }),
    };
    const mapping = {
      getExternalIds: jest.fn((type: string) =>
        Promise.resolve(
          type === 'ProductVariant'
            ? [{ connectionId: 'c1', externalId: 'product:42' }]
            : [{ connectionId: 'c1', externalId: '42' }]
        )
      ),
      getInternalId: jest.fn((_t: string, ext: string) =>
        Promise.resolve(opts.mappedVariants?.[ext] ?? null)
      ),
    };
    const variants = {
      findByIdIn: jest.fn((ids: string[]) =>
        Promise.resolve(ids.map((i) => variantRows[i]).filter(Boolean))
      ),
      findByProductId: jest.fn().mockResolvedValue(opts.liveVariants ?? [{ id: 'ol_variant_pack' }]),
    };
    const current =
      opts.current !== undefined
        ? opts.current
        : opts.existing
          ? { variantId: 'ol_variant_pack', version: 1, components: [] }
          : null;
    const bundles = {
      get: jest.fn().mockResolvedValue(current),
      history: jest.fn().mockResolvedValue(opts.history ?? []),
      create: jest.fn().mockResolvedValue({ version: 1 }),
      update: jest.fn().mockResolvedValue({ version: 2 }),
    };
    const imports = {
      record: jest.fn().mockResolvedValue(undefined),
      removeForProducts: jest.fn().mockResolvedValue(undefined),
      findByVariantIds: jest.fn().mockResolvedValue([]),
      listNeedingAttention: jest.fn().mockResolvedValue([]),
      countNeedingAttention: jest.fn().mockResolvedValue(0),
    };
    const service = new BundleMasterSyncService(
      integrations as never,
      mapping as never,
      variants as never,
      bundles as never,
      imports as never
    );
    return { service, bundles, integrations, imports, variants };
  }

  const composition = {
    components: [{ externalProductId: '11', externalVariantId: '31', quantity: 2 }],
  };

  it('should treat a connection without ProductMaster as no master, but a failing master as unavailable (#3520)', async () => {
    const { service, integrations } = build({ adapter: {} });
    integrations.getCapabilityAdapter.mockRejectedValueOnce(
      new CapabilityNotSupportedException('allegro.publicapi.v1', 'ProductMaster')
    );
    await expect(service.previewComposition('ol_variant_pack')).rejects.toMatchObject({ reason: 'no-master' });

    integrations.getCapabilityAdapter.mockRejectedValueOnce(new Error('401 token expired'));
    await expect(service.previewComposition('ol_variant_pack')).rejects.toMatchObject({
      reason: 'master-unavailable',
    });
  });

  it('should refuse when the master cannot read bundles', async () => {
    const { service } = build({ adapter: {} });
    await expect(service.syncFromMaster('ol_variant_pack')).rejects.toMatchObject({
      reason: 'master-cannot-read-bundles',
    });
  });

  it('should refuse when the product is not a pack in the master', async () => {
    const { service } = build({ adapter: {}, composition: null });
    await expect(service.syncFromMaster('ol_variant_pack')).rejects.toMatchObject({
      reason: 'not-a-bundle-in-master',
    });
  });

  it('should name the unmapped component and write nothing', async () => {
    const { service, bundles } = build({ adapter: {}, composition });
    const error = await service.syncFromMaster('ol_variant_pack').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BundleMasterSyncRefusedError);
    expect((error as BundleMasterSyncRefusedError).unmappedComponents).toEqual(['11']);
    expect(bundles.create).not.toHaveBeenCalled();
    expect(bundles.update).not.toHaveBeenCalled();
  });

  it('should name the component the master cannot state and write nothing', async () => {
    const adapter = {
      readBundleComposition: jest
        .fn()
        .mockRejectedValue(
          new MasterBundleUnreadableError('42', 'c1', ['77'], 'component 77 is not in the catalogue')
        ),
    };
    const { service, bundles } = build({ adapter });
    const error = await service.syncFromMaster('ol_variant_pack').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BundleMasterSyncRefusedError);
    expect(error).toMatchObject({ reason: 'component-unreadable', unmappedComponents: ['77'] });
    expect(bundles.create).not.toHaveBeenCalled();
    expect(bundles.update).not.toHaveBeenCalled();
  });

  it('should let any other read failure through unchanged', async () => {
    const adapter = { readBundleComposition: jest.fn().mockRejectedValue(new Error('timeout')) };
    const { service } = build({ adapter });
    await expect(service.previewComposition('ol_variant_pack')).rejects.toThrow('timeout');
  });

  it('should write a new version when the bundle already has a definition', async () => {
    const { service, bundles } = build({
      adapter: {},
      composition,
      mappedVariants: { '31': 'ol_variant_a' },
      existing: true,
    });
    await service.syncFromMaster('ol_variant_pack');
    expect(bundles.update).toHaveBeenCalledWith(
      'ol_variant_pack',
      [{ variantId: 'ol_variant_a', quantity: 2 }],
      { kind: 'master', connectionId: 'c1' }
    );
  });

  it('should keep the gift setting of a component that stays in the bundle', async () => {
    const { service, bundles } = build({
      adapter: {},
      composition,
      mappedVariants: { '31': 'ol_variant_a' },
      current: {
        variantId: 'ol_variant_pack',
        version: 3,
        components: [
          { variantId: 'ol_variant_a', productId: 'ol_product_a', quantity: 1, giftSlot: true, documentForm: 'omit' },
        ],
      },
    });
    await service.syncFromMaster('ol_variant_pack');
    expect(bundles.update).toHaveBeenCalledWith(
      'ol_variant_pack',
      [{ variantId: 'ol_variant_a', quantity: 2, giftSlot: true, documentForm: 'omit' }],
      { kind: 'master', connectionId: 'c1' }
    );
  });

  it('should create the first definition when none exists', async () => {
    const { service, bundles } = build({
      adapter: {},
      composition,
      mappedVariants: { '31': 'ol_variant_a' },
    });
    await service.syncFromMaster('ol_variant_pack');
    expect(bundles.create).toHaveBeenCalled();
  });

  it('should report the master only when its adapter is a BundleReader', async () => {
    const reader = build({ adapter: { readBundleComposition: jest.fn() } });
    await expect(reader.service.findBundleReadingMaster('ol_variant_pack')).resolves.toEqual({
      connectionId: 'c1',
      connectionName: 'Shop',
    });
    const plain = build({ adapter: {} });
    await expect(plain.service.findBundleReadingMaster('ol_variant_pack')).resolves.toBeNull();
  });
  describe('isNativeBundleInMaster', () => {
    it('should answer true when the master reads the product as a bundle', async () => {
      const { service } = build({ adapter: {}, composition });
      await expect(service.isNativeBundleInMaster('ol_product_pack', 'c1')).resolves.toBe(true);
    });

    it('should answer false for an ordinary product in the master', async () => {
      const { service } = build({ adapter: {}, composition: null });
      await expect(service.isNativeBundleInMaster('ol_product_pack', 'c1')).resolves.toBe(false);
    });

    it('should answer false when the master cannot read bundles at all', async () => {
      const { service } = build({ adapter: {} });
      await expect(service.isNativeBundleInMaster('ol_product_pack', 'c1')).resolves.toBe(false);
    });

    it('should answer false when the connection does not map the product', async () => {
      const { service, integrations } = build({ adapter: {}, composition });
      await expect(service.isNativeBundleInMaster('ol_product_pack', 'other')).resolves.toBe(false);
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
    });

    it('should propagate a master it could not reach rather than guess', async () => {
      const { service, integrations } = build({ adapter: {}, composition });
      integrations.getCapabilityAdapter.mockRejectedValueOnce(new Error('401 token expired'));
      await expect(service.isNativeBundleInMaster('ol_product_pack', 'c1')).rejects.toThrow('401');
    });
  });

  describe('importAfterProductSync (#4770)', () => {
    const product = { externalProductId: '42', productId: 'ol_product_pack' };
    const mapped = { '31': 'ol_variant_a' };
    const master = { kind: 'master' as const, connectionId: 'c1' };

    function version(
      n: number,
      quantity: number,
      source: BundleDefinitionVersion['source'],
      extra: Partial<BundleDefinitionVersion> = {}
    ): BundleDefinitionVersion {
      return {
        variantId: 'ol_variant_pack',
        version: n,
        components: [{ variantId: 'ol_variant_a', productId: 'ol_product_a', quantity }],
        createdAt: new Date('2026-12-01T00:00:00Z'),
        source,
        ...extra,
      };
    }

    function recorded(imports: { record: jest.Mock }): unknown {
      const calls = imports.record.mock.calls as unknown[][];
      return calls[0]?.[0];
    }

    it('should do nothing for a master that cannot read bundles', async () => {
      const { service, imports } = build({ adapter: {} });

      await expect(service.importAfterProductSync('c1', {} as never, [product])).resolves.toEqual([]);
      expect(imports.record).not.toHaveBeenCalled();
      expect(imports.removeForProducts).not.toHaveBeenCalled();
    });

    it('should create the definition from the master and report it', async () => {
      const adapter = { readBundleComposition: jest.fn().mockResolvedValue(composition) };
      const { service, bundles, imports } = build({ adapter, mappedVariants: mapped });

      const imported = await service.importAfterProductSync('c1', adapter as never, [product]);
      expect(bundles.create).toHaveBeenCalledWith(
        'ol_variant_pack',
        [{ variantId: 'ol_variant_a', quantity: 2 }],
        master
      );
      expect(imported).toEqual([
        { variantId: 'ol_variant_pack', productId: 'ol_product_pack', version: 1, created: true },
      ]);
      expect(recorded(imports)).toMatchObject({
        connectionId: 'c1',
        externalProductId: '42',
        variantId: 'ol_variant_pack',
        outcome: 'imported',
        reason: null,
      });
    });

    it('should write nothing when the definition already holds the master composition', async () => {
      const adapter = { readBundleComposition: jest.fn().mockResolvedValue(composition) };
      const { service, bundles, imports } = build({
        adapter,
        mappedVariants: mapped,
        current: version(4, 2, { kind: 'operator' }),
      });

      const imported = await service.importAfterProductSync('c1', adapter as never, [product]);

      expect(imported).toEqual([]);
      expect(bundles.update).not.toHaveBeenCalled();
      expect(bundles.history).not.toHaveBeenCalled();
      expect(recorded(imports)).toMatchObject({ outcome: 'unchanged' });
    });

    it('should update a definition the last import wrote', async () => {
      const adapter = { readBundleComposition: jest.fn().mockResolvedValue(composition) };
      const { service, bundles } = build({
        adapter,
        mappedVariants: mapped,
        current: version(2, 1, master),
        history: [version(1, 1, { kind: 'operator' }), version(2, 1, master)],
      });

      const imported = await service.importAfterProductSync('c1', adapter as never, [product]);

      expect(bundles.update).toHaveBeenCalledWith(
        'ol_variant_pack',
        [{ variantId: 'ol_variant_a', quantity: 2 }],
        master
      );
      expect(imported).toEqual([
        { variantId: 'ol_variant_pack', productId: 'ol_product_pack', version: 2, created: false },
      ]);
    });

    it('should update when only gift settings were changed in OpenLinker after the import', async () => {
      const adapter = { readBundleComposition: jest.fn().mockResolvedValue(composition) };
      const gift = version(2, 1, { kind: 'operator' });
      gift.components[0].giftSlot = true;
      const { service, bundles } = build({
        adapter,
        mappedVariants: mapped,
        current: gift,
        history: [version(1, 1, master), gift],
      });

      await service.importAfterProductSync('c1', adapter as never, [product]);

      expect(bundles.update).toHaveBeenCalledWith(
        'ol_variant_pack',
        [{ variantId: 'ol_variant_a', quantity: 2, giftSlot: true }],
        master
      );
    });

    it('should not overwrite parts or quantities changed in OpenLinker', async () => {
      const adapter = { readBundleComposition: jest.fn().mockResolvedValue(composition) };
      const { service, bundles, imports } = build({
        adapter,
        mappedVariants: mapped,
        current: version(2, 5, { kind: 'operator' }),
        history: [version(1, 1, master), version(2, 5, { kind: 'operator' })],
      });

      const imported = await service.importAfterProductSync('c1', adapter as never, [product]);

      expect(imported).toEqual([]);
      expect(bundles.update).not.toHaveBeenCalled();
      expect(recorded(imports)).toMatchObject({ outcome: 'kept', reason: 'edited-in-openlinker' });
    });

    it('should not overwrite a definition an operator wrote with no import before it', async () => {
      const adapter = { readBundleComposition: jest.fn().mockResolvedValue(composition) };
      const { service, bundles, imports } = build({
        adapter,
        mappedVariants: mapped,
        current: version(1, 5, { kind: 'operator' }),
        history: [version(1, 5, { kind: 'operator' })],
      });

      await service.importAfterProductSync('c1', adapter as never, [product]);

      expect(bundles.update).not.toHaveBeenCalled();
      expect(recorded(imports)).toMatchObject({ outcome: 'kept', reason: 'edited-in-openlinker' });
    });

    it('should not recreate a definition deleted in OpenLinker', async () => {
      const adapter = { readBundleComposition: jest.fn().mockResolvedValue(composition) };
      const { service, bundles, imports } = build({
        adapter,
        mappedVariants: mapped,
        current: null,
        history: [version(1, 2, master, { retired: true })],
      });

      await service.importAfterProductSync('c1', adapter as never, [product]);

      expect(bundles.create).not.toHaveBeenCalled();
      expect(recorded(imports)).toMatchObject({ outcome: 'kept', reason: 'deleted-in-openlinker' });
    });

    it('should refuse a composition with a component not in OpenLinker and write nothing', async () => {
      const adapter = { readBundleComposition: jest.fn().mockResolvedValue(composition) };
      const { service, bundles, imports } = build({ adapter, mappedVariants: {} });

      await service.importAfterProductSync('c1', adapter as never, [product]);

      expect(bundles.create).not.toHaveBeenCalled();
      expect(recorded(imports)).toMatchObject({
        outcome: 'refused',
        reason: 'component-unmapped',
        componentIds: ['11'],
      });
    });

    it('should refuse a composition the master states with components OpenLinker cannot use', async () => {
      const adapter = {
        readBundleComposition: jest
          .fn()
          .mockRejectedValue(new MasterBundleUnreadableError('42', 'c1', ['77'], 'component 77 has variants')),
      };
      const { service, bundles, imports } = build({ adapter, mappedVariants: mapped });

      await service.importAfterProductSync('c1', adapter as never, [product]);

      expect(bundles.create).not.toHaveBeenCalled();
      expect(recorded(imports)).toMatchObject({
        variantId: 'ol_variant_pack',
        outcome: 'refused',
        reason: 'component-unreadable',
        componentIds: ['77'],
      });
    });

    it('should refuse a bundle product with more than one variant', async () => {
      const adapter = { readBundleComposition: jest.fn().mockResolvedValue(composition) };
      const { service, bundles, imports } = build({
        adapter,
        mappedVariants: mapped,
        liveVariants: [{ id: 'ol_variant_x' }, { id: 'ol_variant_y' }, { id: 'ol_variant_z', isStale: true }],
      });

      await service.importAfterProductSync('c1', adapter as never, [product]);

      expect(bundles.create).not.toHaveBeenCalled();
      expect(recorded(imports)).toMatchObject({
        variantId: null,
        outcome: 'refused',
        reason: 'bundle-has-variants',
      });
    });

    it('should refuse a nested bundle', async () => {
      const adapter = { readBundleComposition: jest.fn().mockResolvedValue(composition) };
      const { service, bundles, imports } = build({ adapter, mappedVariants: mapped });
      bundles.create.mockRejectedValueOnce(
        new BundleNestingError('component-is-bundle', 'ol_variant_pack', 'ol_variant_a')
      );

      const imported = await service.importAfterProductSync('c1', adapter as never, [product]);

      expect(imported).toEqual([]);
      expect(recorded(imports)).toMatchObject({ outcome: 'refused', reason: 'nesting' });
    });

    it('should refuse a composition the definition rules reject', async () => {
      const adapter = { readBundleComposition: jest.fn().mockResolvedValue(composition) };
      const { service, bundles, imports } = build({ adapter, mappedVariants: mapped });
      bundles.create.mockRejectedValueOnce(new BundleDefinitionInvalidError('needs a positive quantity'));

      await service.importAfterProductSync('c1', adapter as never, [product]);

      expect(recorded(imports)).toMatchObject({ outcome: 'refused', reason: 'invalid-composition' });
    });

    it('should forget a product the master does not sell as a bundle, and keep its definition', async () => {
      const adapter = { readBundleComposition: jest.fn().mockResolvedValue(null) };
      const { service, bundles, imports, variants } = build({ adapter, mappedVariants: mapped });

      await service.importAfterProductSync('c1', adapter as never, [product]);

      expect(imports.removeForProducts).toHaveBeenCalledWith('c1', ['42']);
      expect(imports.record).not.toHaveBeenCalled();
      expect(variants.findByProductId).not.toHaveBeenCalled();
      expect(bundles.update).not.toHaveBeenCalled();
    });

    it('should leave the last record when a read fails, and go on with the next product', async () => {
      const adapter = {
        readBundleComposition: jest
          .fn()
          .mockRejectedValueOnce(new Error('timeout'))
          .mockResolvedValueOnce(composition),
      };
      const { service, imports } = build({ adapter, mappedVariants: mapped });

      const imported = await service.importAfterProductSync('c1', adapter as never, [
        { externalProductId: '41', productId: 'ol_product_other' },
        product,
      ]);

      expect(imported).toHaveLength(1);
      expect(imports.record).toHaveBeenCalledTimes(1);
      expect(recorded(imports)).toMatchObject({ externalProductId: '42' });
    });
  });
});
