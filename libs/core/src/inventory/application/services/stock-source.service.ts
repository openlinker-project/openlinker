/**
 * Stock Source Service (#4775)
 *
 * See `IStockSourceService`. The rule exists because a channel can be linked
 * to OpenLinker products whose stock nobody reports - a product master with
 * no `InventoryMaster`, or a variant the stock sync has never reached and no
 * stock master claims. The availability read answers `0` for such a variant,
 * and a write of that `0` would stop a live offer selling.
 *
 * A stale position still counts as a source: a product deleted at the master
 * keeps its staled rows, and its known `0` is exactly what the stale-offer
 * pause (#1689) and the master-is-authoritative rule (#1844) rely on.
 *
 * Cost: one positions read for the variants the caller could not already
 * place; the connection listing and the per-product mapping reads run only
 * for variants with no position at all, which is rare outside a catalogue
 * with no stock master (and there the listing alone answers).
 *
 * @module libs/core/src/inventory/application/services
 * @implements {IStockSourceService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import {
  BUNDLE_DEFINITION_SERVICE_TOKEN,
  PRODUCTS_SERVICE_TOKEN,
  type BundleDefinition,
  type IBundleDefinitionService,
  type IProductsService,
} from '@openlinker/core/products';
import { Logger } from '@openlinker/shared/logging';
import { INVENTORY_REPOSITORY_TOKEN } from '../../inventory.tokens';
import { InventoryRepositoryPort } from '../../domain/ports/inventory-repository.port';
import type { IStockSourceService } from './stock-source.service.interface';

@Injectable()
export class StockSourceService implements IStockSourceService {
  private readonly logger = new Logger(StockSourceService.name);

  constructor(
    @Inject(INVENTORY_REPOSITORY_TOKEN)
    private readonly inventoryRepository: InventoryRepositoryPort,
    @Inject(BUNDLE_DEFINITION_SERVICE_TOKEN)
    private readonly bundleDefinitions: IBundleDefinitionService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly productsService: IProductsService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService
  ) {}

  async findVariantsWithoutStockSource(
    variantIds: readonly string[]
  ): Promise<ReadonlySet<string>> {
    const ids = [...new Set(variantIds)];
    if (ids.length === 0) return new Set();

    const withoutRows = await this.withoutAnyPosition(ids);
    if (withoutRows.length === 0) return new Set();

    let bundles: readonly BundleDefinition[];
    try {
      bundles = await this.bundleDefinitions.findCurrentByVariantIds(withoutRows);
    } catch (error) {
      this.logger.warn(
        `stock_source_bundle_read_failed variants=${withoutRows.length} - treating them as having a source: ${(error as Error).message}`
      );
      return new Set();
    }
    const bundleById = new Map(bundles.map((bundle) => [bundle.variantId, bundle]));
    const plain = withoutRows.filter((id) => !bundleById.has(id));
    const componentIds = [
      ...new Set(bundles.flatMap((bundle) => bundle.components.map((c) => c.variantId))),
    ];
    const componentsWithoutRows =
      componentIds.length > 0 ? await this.withoutAnyPosition(componentIds) : [];

    const unowned = await this.withoutStockMaster([
      ...new Set([...plain, ...componentsWithoutRows]),
    ]);

    const result = new Set<string>(plain.filter((id) => unowned.has(id)));
    for (const bundle of bundles) {
      if (bundle.components.some((c) => unowned.has(c.variantId))) {
        result.add(bundle.variantId);
      }
    }
    return result;
  }

  /** The ids that have no inventory position at all, live or stale. */
  private async withoutAnyPosition(ids: readonly string[]): Promise<string[]> {
    const positions = await this.inventoryRepository.findPositionsByVariantIds(ids);
    const placed = new Set(
      positions
        .map((position) => position.productVariantId)
        .filter((id): id is string => id !== null)
    );
    return ids.filter((id) => !placed.has(id));
  }

  /**
   * The ids whose product no active `InventoryMaster` connection claims. A
   * variant that cannot be found keeps its known zero: a deleted variant must
   * still stop selling.
   */
  private async withoutStockMaster(ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();

    let masters: Set<string>;
    try {
      const capable = await this.integrationsService.listCapabilityAdapters<unknown>({
        capability: 'InventoryMaster',
        lazy: true,
      });
      masters = new Set(capable.map((entry) => entry.connectionId));
    } catch (error) {
      this.logger.warn(
        `stock_source_master_listing_failed variants=${ids.length} - treating them as having a source: ${(error as Error).message}`
      );
      return new Set();
    }
    if (masters.size === 0) return new Set(ids);

    const variants = await this.productsService.getVariantsByIds([...ids]);
    const productByVariant = new Map(variants.map((variant) => [variant.id, variant.productId]));
    const claimedByProduct = new Map<string, boolean>();
    const unowned = new Set<string>();
    for (const id of ids) {
      const productId = productByVariant.get(id);
      if (productId === undefined) continue;
      let claimed = claimedByProduct.get(productId);
      if (claimed === undefined) {
        const mappings = await this.identifierMapping.getExternalIds(
          CORE_ENTITY_TYPE.Product,
          productId
        );
        claimed = mappings.some((mapping) => masters.has(mapping.connectionId));
        claimedByProduct.set(productId, claimed);
      }
      if (!claimed) unowned.add(id);
    }
    return unowned;
  }
}
