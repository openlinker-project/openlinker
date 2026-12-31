/**
 * Automatic import of bundle compositions from the product master (#4770)
 *
 * Against real Postgres: the writer of each definition version is stored and read
 * back, a definition changed in OpenLinker is not overwritten, and the result of
 * each import is kept per master bundle until the master stops selling it as one.
 */
import type { DataSource } from 'typeorm';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  BUNDLE_DEFINITION_SERVICE_TOKEN,
  BUNDLE_MASTER_SYNC_SERVICE_TOKEN,
  type ExternalBundleComposition,
  type IBundleDefinitionService,
  type IBundleMasterSyncService,
  type ProductMasterPort,
} from '@openlinker/core/products';
import { ProductOrmEntity, ProductVariantOrmEntity } from '@openlinker/core/products/orm-entities';
import { createTestConnection } from './helpers/test-connection.helper';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';

async function seedVariant(dataSource: DataSource, productId: string, variantId: string): Promise<void> {
  const products = dataSource.getRepository(ProductOrmEntity);
  await products.save(products.create({ id: productId, name: productId, sku: null, price: null }));
  const variants = dataSource.getRepository(ProductVariantOrmEntity);
  await variants.save(
    variants.create({ id: variantId, productId, sku: null, attributes: null, ean: null, gtin: null })
  );
}

function masterSaying(quantity: number | null): ProductMasterPort {
  const composition: ExternalBundleComposition | null =
    quantity === null
      ? null
      : { components: [{ externalProductId: '11', externalVariantId: 'product:11', quantity }] };
  return { readBundleComposition: () => Promise.resolve(composition) } as unknown as ProductMasterPort;
}

describe('Bundle composition import from the product master (#4770)', () => {
  let harness: IntegrationTestHarness;
  let dataSource: DataSource;
  let bundles: IBundleDefinitionService;
  let imports: IBundleMasterSyncService;
  let connectionId: string;
  const pack = { externalProductId: '42', productId: 'p_pack' };

  beforeAll(async () => {
    harness = await getTestHarness();
  }, 180000);

  afterAll(async () => {
    await teardownTestHarness();
  });

  beforeEach(async () => {
    await resetTestHarness();
    dataSource = harness.getDataSource();
    const app = harness.getApp();
    bundles = app.get<IBundleDefinitionService>(BUNDLE_DEFINITION_SERVICE_TOKEN);
    imports = app.get<IBundleMasterSyncService>(BUNDLE_MASTER_SYNC_SERVICE_TOKEN);
    connectionId = (await createTestConnection(dataSource)).id;
    await seedVariant(dataSource, 'p_pack', 'v_pack');
    await seedVariant(dataSource, 'p_a', 'v_a');
    await app
      .get<IIdentifierMappingService>(IDENTIFIER_MAPPING_SERVICE_TOKEN)
      .createMapping(CORE_ENTITY_TYPE.ProductVariant, 'product:11', connectionId, 'v_a');
  });

  it('should create the definition, record the master as its writer and keep the result', async () => {
    const imported = await imports.importAfterProductSync(connectionId, masterSaying(2), [pack]);

    expect(imported).toEqual([{ variantId: 'v_pack', productId: 'p_pack', version: 1, created: true }]);
    const [version] = await bundles.history('v_pack');
    expect(version.source).toEqual({ kind: 'master', connectionId });
    expect(version.components).toEqual([{ variantId: 'v_a', productId: 'p_a', quantity: 2 }]);
    expect(await imports.getImportStatus('v_pack')).toMatchObject({
      connectionId,
      externalProductId: '42',
      outcome: 'imported',
      reason: null,
    });
  });

  it('should follow the master while nobody changed the definition in OpenLinker', async () => {
    await imports.importAfterProductSync(connectionId, masterSaying(2), [pack]);
    const imported = await imports.importAfterProductSync(connectionId, masterSaying(3), [pack]);

    expect(imported).toEqual([{ variantId: 'v_pack', productId: 'p_pack', version: 2, created: false }]);
    expect((await bundles.get('v_pack'))?.components[0].quantity).toBe(3);
  });

  it('should not overwrite quantities changed in OpenLinker, and say why', async () => {
    await imports.importAfterProductSync(connectionId, masterSaying(2), [pack]);
    await bundles.update('v_pack', [{ variantId: 'v_a', quantity: 5 }]);

    const imported = await imports.importAfterProductSync(connectionId, masterSaying(3), [pack]);

    expect(imported).toEqual([]);
    expect((await bundles.get('v_pack'))?.components[0].quantity).toBe(5);
    expect((await bundles.history('v_pack')).map((v) => v.source.kind)).toEqual(['master', 'operator']);
    expect(await imports.getImportStatus('v_pack')).toMatchObject({
      outcome: 'kept',
      reason: 'edited-in-openlinker',
    });
    await expect(imports.listImportsNeedingAttention(10)).resolves.toMatchObject({
      total: 1,
      items: [{ externalProductId: '42', reason: 'edited-in-openlinker' }],
    });
  });

  it('should refuse a component not in OpenLinker yet, name it, and change nothing', async () => {
    const master = {
      readBundleComposition: () =>
        Promise.resolve({
          components: [{ externalProductId: '99', externalVariantId: 'product:99', quantity: 1 }],
        }),
    } as unknown as ProductMasterPort;

    await imports.importAfterProductSync(connectionId, master, [pack]);

    expect(await bundles.get('v_pack')).toBeNull();
    expect(await imports.getImportStatus('v_pack')).toMatchObject({
      outcome: 'refused',
      reason: 'component-unmapped',
      componentIds: ['99'],
    });
  });

  it('should forget a product the master stops selling as a bundle and keep its definition', async () => {
    await imports.importAfterProductSync(connectionId, masterSaying(2), [pack]);

    await imports.importAfterProductSync(connectionId, masterSaying(null), [pack]);

    expect(await imports.getImportStatus('v_pack')).toBeNull();
    expect(await bundles.get('v_pack')).not.toBeNull();
  });

  it('should read a version written before writers were recorded as an operator one', async () => {
    await bundles.create('v_pack', [{ variantId: 'v_a', quantity: 4 }]);
    await dataSource.query(
      `UPDATE "bundle_definitions" SET "source" = NULL, "sourceConnectionId" = NULL WHERE "variantId" = 'v_pack'`
    );

    await imports.importAfterProductSync(connectionId, masterSaying(2), [pack]);

    expect((await bundles.get('v_pack'))?.components[0].quantity).toBe(4);
    expect(await imports.getImportStatus('v_pack')).toMatchObject({ outcome: 'kept' });
  });
});
