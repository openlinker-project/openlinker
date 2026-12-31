/**
 * Bundle Master Sync Service (#3932, #4770)
 *
 * Reads a bundle's composition from the product master (through the optional
 * `BundleReader` capability), maps the master's identifiers to OL variants and
 * hands the result to `BundleDefinitionService`, which owns every rule a
 * definition must satisfy (nesting, positive quantities, versioning).
 *
 * Two callers: the operator's "sync now" (`syncFromMaster`), and the product
 * sync, which imports every bundle it has just written
 * (`importAfterProductSync`). The import never overwrites a definition whose
 * parts or quantities were changed in OpenLinker, and never recreates one that
 * was deleted there; it records why instead.
 *
 * @module libs/core/src/products/application/services
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  CapabilityNotSupportedException,
  INTEGRATIONS_SERVICE_TOKEN,
  type IIntegrationsService,
} from '@openlinker/core/integrations';
import { Logger } from '@openlinker/shared/logging';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  BundleDefinitionInvalidError,
  BundleMasterSyncRefusedError,
  BundleNestingError,
} from '../../domain/exceptions/bundle-definition.errors';
import type { ProductMasterPort } from '../../domain/ports/product-master.port';
import { MasterBundleUnreadableError } from '../../domain/exceptions/master-bundle-unreadable.error';
import {
  isBundleReader,
  type BundleReader,
  type ExternalBundleComposition,
} from '../../domain/ports/capabilities/bundle-reader.capability';
import type {
  BundleDefinition,
  BundleDefinitionVersion,
} from '../../domain/types/bundle.types';
import {
  sameBundleComposition,
  type BundleDefinitionSource,
  type BundleMasterImportReason,
  type BundleMasterImportStatus,
  type ImportedBundleDefinition,
  type SyncedMasterProduct,
} from '../../domain/types/bundle-master-import.types';
import {
  BUNDLE_DEFINITION_SERVICE_TOKEN,
  BUNDLE_MASTER_IMPORT_REPOSITORY_TOKEN,
  PRODUCT_VARIANT_REPOSITORY_TOKEN,
} from '../../products.tokens';
import { ProductVariantRepositoryPort } from '../../domain/ports/product-variant-repository.port';
import { BundleMasterImportRepositoryPort } from '../../domain/ports/bundle-master-import-repository.port';
import { IBundleDefinitionService } from './bundle-definition.service.interface';
import type { BundleComponentInput } from './bundle-definition.service.interface';
import type {
  BundleMasterImportAttention,
  BundleReadingMaster,
  IBundleMasterSyncService,
  MasterBundleComposition,
} from './bundle-master-sync.service.interface';

interface MasterBinding {
  connectionId: string;
  externalProductId: string;
  adapter: ProductMasterPort;
}

interface MappedComposition {
  components: MasterBundleComposition['components'];
  /** The master's product ids of the components not in OpenLinker yet. */
  unmapped: string[];
}

/** What one import did: `null` when the master does not sell the product as a bundle. */
type ImportOneResult = { imported: ImportedBundleDefinition | null } | null;

@Injectable()
export class BundleMasterSyncService implements IBundleMasterSyncService {
  private readonly logger = new Logger(BundleMasterSyncService.name);

  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(PRODUCT_VARIANT_REPOSITORY_TOKEN)
    private readonly variants: ProductVariantRepositoryPort,
    @Inject(BUNDLE_DEFINITION_SERVICE_TOKEN)
    private readonly bundles: IBundleDefinitionService,
    @Inject(BUNDLE_MASTER_IMPORT_REPOSITORY_TOKEN)
    private readonly imports: BundleMasterImportRepositoryPort
  ) {}

  async findBundleReadingMaster(variantId: string): Promise<BundleReadingMaster | null> {
    let binding: MasterBinding | null;
    try {
      binding = await this.resolveMaster(variantId);
    } catch (error) {
      // A read-only probe (it decides whether to offer the action) must not 500
      // a page; previewComposition / syncFromMaster surface the same failure.
      if (error instanceof BundleMasterSyncRefusedError && error.reason === 'master-unavailable') {
        this.logger.warn(`Bundle master probe for variant ${variantId}: ${error.message}`);
        return null;
      }
      throw error;
    }
    if (binding === null || !isBundleReader(binding.adapter)) {
      return null;
    }
    const { connection } = await this.integrations.getAdapter(binding.connectionId);
    return { connectionId: binding.connectionId, connectionName: connection.name };
  }

  async isNativeBundleInMaster(bundleProductId: string, connectionId: string): Promise<boolean> {
    const mapping = (
      await this.identifierMapping.getExternalIds(CORE_ENTITY_TYPE.Product, bundleProductId)
    ).find((m) => m.connectionId === connectionId);
    if (mapping === undefined) {
      return false;
    }
    let adapter: ProductMasterPort;
    try {
      adapter = await this.integrations.getCapabilityAdapter<ProductMasterPort>(
        connectionId,
        'ProductMaster'
      );
    } catch (error) {
      if (error instanceof CapabilityNotSupportedException) {
        return false;
      }
      throw error;
    }
    if (!isBundleReader(adapter)) {
      return false;
    }
    const composition = await adapter.readBundleComposition(mapping.externalId);
    return composition !== null && composition.components.length > 0;
  }

  async previewComposition(variantId: string): Promise<MasterBundleComposition> {
    const binding = await this.resolveMaster(variantId);
    if (binding === null) {
      throw new BundleMasterSyncRefusedError(
        'no-master',
        `No product master connection claims variant ${variantId}`
      );
    }
    if (!isBundleReader(binding.adapter)) {
      throw new BundleMasterSyncRefusedError(
        'master-cannot-read-bundles',
        'This product master cannot read bundle compositions'
      );
    }
    const composition = await this.readComposition(binding.adapter, binding.externalProductId);
    if (composition === null || composition.components.length === 0) {
      throw new BundleMasterSyncRefusedError(
        'not-a-bundle-in-master',
        `Product ${binding.externalProductId} is not a pack in the master`
      );
    }

    const { components, unmapped } = await this.mapComposition(binding.connectionId, composition);
    if (unmapped.length > 0) {
      throw new BundleMasterSyncRefusedError(
        'component-unmapped',
        unmappedDetail(unmapped),
        unmapped
      );
    }
    return { connectionId: binding.connectionId, components };
  }

  async syncFromMaster(variantId: string): Promise<BundleDefinition> {
    const preview = await this.previewComposition(variantId);
    // The definition service refuses nesting and versions the write; it never
    // overwrites a stored version, so open orders keep the composition they froze.
    const existing = await this.bundles.get(variantId);
    const inputs = withGiftSettings(preview.components, existing);
    const source: BundleDefinitionSource = { kind: 'master', connectionId: preview.connectionId };
    return existing === null
      ? this.bundles.create(variantId, inputs, source)
      : this.bundles.update(variantId, inputs, source);
  }

  async importAfterProductSync(
    connectionId: string,
    adapter: ProductMasterPort,
    products: readonly SyncedMasterProduct[]
  ): Promise<ImportedBundleDefinition[]> {
    if (!isBundleReader(adapter) || products.length === 0) {
      return [];
    }
    const imported: ImportedBundleDefinition[] = [];
    const notBundles: string[] = [];
    for (const product of products) {
      try {
        const result = await this.importOne(connectionId, adapter, product);
        if (result === null) {
          notBundles.push(product.externalProductId);
        } else if (result.imported !== null) {
          imported.push(result.imported);
        }
      } catch (error) {
        // A failed read says nothing about the composition, so the last result
        // stays as it was and the next product sync asks again.
        this.logger.warn(
          `bundle_master_import_failed connectionId=${connectionId} ` +
            `externalProductId=${product.externalProductId} productId=${product.productId}: ` +
            `${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    try {
      await this.imports.removeForProducts(connectionId, notBundles);
    } catch (error) {
      this.logger.warn(
        `bundle_master_import_cleanup_failed connectionId=${connectionId} ` +
          `products=${String(notBundles.length)}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    return imported;
  }

  async getImportStatus(variantId: string): Promise<BundleMasterImportStatus | null> {
    const [status] = await this.imports.findByVariantIds([variantId]);
    return status ?? null;
  }

  async listImportsNeedingAttention(limit: number): Promise<BundleMasterImportAttention> {
    const [items, total] = await Promise.all([
      this.imports.listNeedingAttention(limit),
      this.imports.countNeedingAttention(),
    ]);
    return { items, total };
  }

  /**
   * Import one product the sync has just written. Returns `null` when the master
   * does not sell it as a bundle. A composition that cannot be used, or a
   * definition changed or deleted in OpenLinker, leaves the definition as it is
   * and records why.
   */
  private async importOne(
    connectionId: string,
    adapter: ProductMasterPort & BundleReader,
    product: SyncedMasterProduct
  ): Promise<ImportOneResult> {
    let composition: ExternalBundleComposition | null = null;
    let unreadable: MasterBundleUnreadableError | null = null;
    try {
      composition = await adapter.readBundleComposition(product.externalProductId);
    } catch (error) {
      if (!(error instanceof MasterBundleUnreadableError)) {
        throw error;
      }
      unreadable = error;
    }
    if (unreadable === null && (composition === null || composition.components.length === 0)) {
      return null;
    }

    const record = async (
      variantId: string | null,
      outcome: BundleMasterImportStatus['outcome'],
      reason: BundleMasterImportReason | null = null,
      detail: string | null = null,
      componentIds: string[] = []
    ): Promise<void> => {
      await this.imports.record({
        connectionId,
        externalProductId: product.externalProductId,
        productId: product.productId,
        variantId,
        outcome,
        reason,
        detail,
        componentIds,
        checkedAt: new Date(),
      });
    };

    const live = (await this.variants.findByProductId(product.productId)).filter(
      (variant) => variant.isStale !== true
    );
    if (live.length === 0) {
      return { imported: null };
    }
    if (live.length > 1) {
      await record(
        null,
        'refused',
        'bundle-has-variants',
        `Product ${product.externalProductId} has ${String(live.length)} variants`
      );
      return { imported: null };
    }
    const variantId = live[0].id;
    if (unreadable !== null) {
      await record(variantId, 'refused', 'component-unreadable', unreadable.message, [
        ...unreadable.componentIds,
      ]);
      return { imported: null };
    }

    const mapped = await this.mapComposition(connectionId, composition as ExternalBundleComposition);
    if (mapped.unmapped.length > 0) {
      await record(variantId, 'refused', 'component-unmapped', unmappedDetail(mapped.unmapped), [
        ...mapped.unmapped,
      ]);
      return { imported: null };
    }

    const current = await this.bundles.get(variantId);
    if (current !== null && sameBundleComposition(current.components, mapped.components)) {
      await record(variantId, 'unchanged');
      return { imported: null };
    }
    const history = await this.bundles.history(variantId);
    if (current === null && history.length > 0) {
      await record(variantId, 'kept', 'deleted-in-openlinker');
      return { imported: null };
    }
    if (current !== null && !followsMaster(current, history)) {
      await record(variantId, 'kept', 'edited-in-openlinker');
      return { imported: null };
    }

    const inputs = withGiftSettings(mapped.components, current);
    const source: BundleDefinitionSource = { kind: 'master', connectionId };
    let written: BundleDefinition;
    try {
      written =
        current === null
          ? await this.bundles.create(variantId, inputs, source)
          : await this.bundles.update(variantId, inputs, source);
    } catch (error) {
      if (error instanceof BundleNestingError) {
        await record(variantId, 'refused', 'nesting', error.message);
        return { imported: null };
      }
      if (error instanceof BundleDefinitionInvalidError) {
        await record(variantId, 'refused', 'invalid-composition', error.message);
        return { imported: null };
      }
      throw error;
    }
    await record(variantId, 'imported');
    return {
      imported: {
        variantId,
        productId: product.productId,
        version: written.version,
        created: current === null,
      },
    };
  }

  /** The master's components as OL variants; the ones not in OpenLinker yet are named. */
  private async mapComposition(
    connectionId: string,
    composition: ExternalBundleComposition
  ): Promise<MappedComposition> {
    const unmapped: string[] = [];
    const components: MasterBundleComposition['components'] = [];
    for (const component of composition.components) {
      const internalVariantId = await this.identifierMapping.getInternalId(
        CORE_ENTITY_TYPE.ProductVariant,
        component.externalVariantId,
        connectionId
      );
      if (internalVariantId === null) {
        unmapped.push(component.externalProductId);
        continue;
      }
      const [variant] = await this.variants.findByIdIn([internalVariantId]);
      if (variant === undefined) {
        unmapped.push(component.externalProductId);
        continue;
      }
      components.push({
        variantId: internalVariantId,
        productId: variant.productId,
        quantity: component.quantity,
      });
    }
    return { components, unmapped };
  }

  /**
   * The master's composition. A component the master states but OpenLinker cannot
   * use becomes a refusal naming it, so the operator sees which one to fix.
   */
  private async readComposition(
    adapter: ProductMasterPort & BundleReader,
    externalProductId: string
  ): Promise<ExternalBundleComposition | null> {
    try {
      return await adapter.readBundleComposition(externalProductId);
    } catch (error) {
      if (error instanceof MasterBundleUnreadableError) {
        throw new BundleMasterSyncRefusedError('component-unreadable', error.message, [
          ...error.componentIds,
        ]);
      }
      throw error;
    }
  }

  /** The master connection that maps this variant, with its adapter and the product's id there. */
  private async resolveMaster(variantId: string): Promise<MasterBinding | null> {
    const [variant] = await this.variants.findByIdIn([variantId]);
    if (variant === undefined) {
      return null;
    }
    const variantMappings = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.ProductVariant,
      variantId
    );
    const productMappings = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.Product,
      variant.productId
    );
    let unavailable: Error | null = null;
    for (const mapping of variantMappings) {
      const productMapping = productMappings.find((m) => m.connectionId === mapping.connectionId);
      if (productMapping === undefined) {
        continue;
      }
      try {
        const adapter = await this.integrations.getCapabilityAdapter<ProductMasterPort>(
          mapping.connectionId,
          'ProductMaster'
        );
        return {
          connectionId: mapping.connectionId,
          externalProductId: productMapping.externalId,
          adapter,
        };
      } catch (error) {
        // A connection without ProductMaster (a marketplace that merely maps the
        // variant) is not the master; keep looking. Anything else (credentials,
        // transport) is a master we could not reach, which is not "no master".
        if (error instanceof CapabilityNotSupportedException) {
          continue;
        }
        unavailable ??= error instanceof Error ? error : new Error(String(error));
      }
    }
    if (unavailable !== null) {
      throw new BundleMasterSyncRefusedError(
        'master-unavailable',
        `The product master could not be reached: ${unavailable.message}`
      );
    }
    return null;
  }
}

function unmappedDetail(unmapped: readonly string[]): string {
  return `Component product(s) ${unmapped.join(', ')} are not synced into OpenLinker yet`;
}

/**
 * Whether the current definition still holds what the master last gave it, so
 * an import may replace it. True when an import wrote the current version, or
 * when an operator changed only gift settings after the last import (the parts
 * and quantities are the imported ones).
 */
function followsMaster(
  current: BundleDefinition,
  history: readonly BundleDefinitionVersion[]
): boolean {
  const currentVersion = history.find((version) => version.version === current.version);
  if (currentVersion?.source.kind === 'master') {
    return true;
  }
  const lastImported = [...history]
    .reverse()
    .find((version) => version.version < current.version && version.source.kind === 'master');
  return lastImported !== undefined && sameBundleComposition(current.components, lastImported.components);
}

/**
 * The master's components, with the gift settings an operator gave a component
 * in OpenLinker kept for each component that is still in the bundle. The master
 * has no gift settings, so a sync must not erase them.
 */
function withGiftSettings(
  components: readonly { variantId: string; quantity: number }[],
  current: BundleDefinition | null
): BundleComponentInput[] {
  return components.map((component) => {
    const before = current?.components.find(
      (candidate) => candidate.variantId === component.variantId && candidate.giftSlot === true
    );
    return before === undefined
      ? { variantId: component.variantId, quantity: component.quantity }
      : {
          variantId: component.variantId,
          quantity: component.quantity,
          giftSlot: true,
          ...(before.documentForm !== undefined && { documentForm: before.documentForm }),
        };
  });
}
