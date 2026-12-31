/**
 * Base Inventory Master Adapter
 *
 * Implements the READ side of `InventoryMasterPort` over one Base catalogue: one
 * `Inventory` per variant, from `getInventoryProductsStock`. A product with no
 * variants reports one position keyed to its synthetic variant `product:<id>`, the
 * id the product master gives it.
 *
 * Opt-in: the manifest advertises `InventoryMaster` but does not enable it by
 * default, so a connection follows Base stock only after an operator turns it on.
 *
 * Quantities follow the connection's warehouse choice (`warehouseId`, else the sum
 * of every warehouse), through `readBaselinkerUnits`, the same rule the opening
 * stock of a new shop product uses. Every position is pooled: Base warehouses are
 * not OpenLinker locations, and the operator maps the stock onto one with the
 * connection's `stockLocationOverride`.
 *
 * Also implements the guard-only `BulkInventoryReader` rung: a prefetch that reads
 * the catalogue's stock a page of 1000 products per call (`BaselinkerStockReader`).
 *
 * Load-bearing behaviours:
 *   - **Deletion** only where Base says so: `filter_id` answers no row on `SUCCESS`
 *     -> `MasterProductNotFoundError` (#1688). A missing mapping stays a
 *     `BaselinkerNotMappedException`.
 *   - **An unreadable level is an error, never 0**: a position with no number, or no
 *     number for the chosen warehouse, fails the read, because a 0 would pause live
 *     offers (the #1689 primitive).
 *   - **Nothing is written to Base.** `adjustInventory` refuses with a
 *     `BaselinkerNotSupportedException` before any call: during a migration from
 *     Base only Base takes units off, for the orders it still receives.
 *
 * @module libs/integrations/baselinker/src/infrastructure/adapters/inventory-master
 * @implements {InventoryMasterPort}
 */
import type {
  BulkInventoryReader,
  Inventory,
  InventoryAdjustment,
  InventoryAdjustmentResult,
  InventoryMasterPort,
} from '@openlinker/core/inventory';
import type { IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';
import { MasterProductNotFoundError } from '@openlinker/core/products';
import { Logger } from '@openlinker/shared/logging';

import { BaselinkerConfigException } from '../../../domain/exceptions/baselinker-config.exception';
import { BaselinkerNetworkError } from '../../../domain/exceptions/baselinker-network.error';
import { BaselinkerNotMappedException } from '../../../domain/exceptions/baselinker-not-mapped.exception';
import { BaselinkerNotSupportedException } from '../../../domain/exceptions/baselinker-not-supported.exception';
import { readBaselinkerUnits, type BaselinkerUnits } from '../../../domain/policies/baselinker-stock.policy';
import { baselinkerEntries } from '../../../domain/policies/baselinker-wire.policy';
import type { BaselinkerMap, BaselinkerStockRow } from '../../../domain/types/baselinker-api.types';
import type { BaselinkerResolvedConfig } from '../../../domain/types/baselinker-config.types';
import { buildSyntheticVariantExternalId } from '../../mappers/baselinker-product.mapper';
import type { BaselinkerStockReader } from '../../readers/baselinker-stock.reader';

/** The operator-facing reason every stock write is refused with. */
const READ_ONLY_STOCK =
  'Base keeps the stock: OpenLinker reads it and never changes it in Base. ' +
  'Base takes units off for the orders it receives. Change the stock in Base';

interface StockPosition {
  readonly variantExternalId: string;
  readonly units: BaselinkerUnits;
}

export class BaselinkerInventoryMasterAdapter implements InventoryMasterPort, BulkInventoryReader {
  private readonly logger = new Logger(BaselinkerInventoryMasterAdapter.name);

  constructor(
    private readonly identifierMapping: IdentifierMappingPort,
    private readonly stock: BaselinkerStockReader,
    private readonly config: BaselinkerResolvedConfig,
    private readonly connectionId: string,
  ) {}

  // ─── Reads ─────────────────────────────────────────────────────────────────

  async listInventory(productId: string): Promise<Inventory[]> {
    const externalId = await this.resolveExternalId(productId);
    const row = await this.stock.read(externalId);
    if (row === null) {
      throw new MasterProductNotFoundError(productId, this.connectionId);
    }
    const positions = this.positionsOf(externalId, row);
    const ids = await this.identifierMapping.batchGetOrCreateInternalIds(
      positions.flatMap(({ variantExternalId }) => [
        {
          entityType: CORE_ENTITY_TYPE.ProductVariant,
          externalId: variantExternalId,
          connectionId: this.connectionId,
          context: {
            parentEntityType: CORE_ENTITY_TYPE.Product,
            parentInternalId: productId,
            metadata: { variantExternalId },
          },
        },
        {
          entityType: CORE_ENTITY_TYPE.Inventory,
          externalId: stockExternalId(variantExternalId),
          connectionId: this.connectionId,
          context: { parentEntityType: CORE_ENTITY_TYPE.Product, parentInternalId: productId },
        },
      ]),
    );
    return positions.map(({ variantExternalId, units }) => ({
      id: this.mintedId(ids, stockExternalId(variantExternalId)),
      productId,
      variantId: this.mintedId(ids, variantExternalId),
      quantity: units.quantity,
      reserved: units.reserved,
      available: units.available,
    }));
  }

  /** The first position: the product itself, or its first variant. Use `listInventory` per variant. */
  async getInventory(productId: string, _locationId?: string): Promise<Inventory> {
    const [first] = await this.listInventory(productId);
    if (first === undefined) {
      throw new BaselinkerNetworkError(`Base states no stock position for product ${productId}`);
    }
    return first;
  }

  async getAvailableQuantity(productId: string, locationId?: string): Promise<number> {
    return (await this.getInventory(productId, locationId)).available;
  }

  // ─── Bulk prefetch ─────────────────────────────────────────────────────────

  /**
   * Warms the stock of a batch. Best effort: whatever was not warmed is read on its
   * own, and an unmapped id is left for its own read to report.
   */
  async prefetchInventory(internalProductIds: readonly string[]): Promise<void> {
    try {
      const externalIds: string[] = [];
      for (const productId of internalProductIds) {
        const externalId = await this.findExternalId(productId);
        if (externalId !== undefined) {
          externalIds.push(externalId);
        }
      }
      await this.stock.warm(externalIds);
    } catch (error) {
      this.stock.clear();
      this.logger.warn(
        `Base bulk stock read failed for ${internalProductIds.length} product(s) ` +
          `(connection: ${this.connectionId}); reading them one by one: ${messageOf(error)}`,
      );
    }
  }

  // ─── Not supported ─────────────────────────────────────────────────────────

  adjustInventory(_adjustment: InventoryAdjustment): Promise<InventoryAdjustmentResult> {
    return Promise.reject(new BaselinkerNotSupportedException('adjustInventory', READ_ONLY_STOCK));
  }

  reserveInventory(_productId: string, _quantity: number, _orderId: string): Promise<void> {
    return Promise.reject(new BaselinkerNotSupportedException('reserveInventory', READ_ONLY_STOCK));
  }

  releaseInventory(_productId: string, _quantity: number, _orderId: string): Promise<void> {
    return Promise.reject(new BaselinkerNotSupportedException('releaseInventory', READ_ONLY_STOCK));
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  /** One position per variant Base lists, else one for the product itself. */
  private positionsOf(externalId: string, row: BaselinkerStockRow): StockPosition[] {
    const variants = baselinkerEntries(row.variants);
    if (variants.length === 0) {
      return [
        {
          variantExternalId: buildSyntheticVariantExternalId(externalId),
          units: this.unitsOf(row.stock, row.reservations, `product ${externalId}`),
        },
      ];
    }
    const reservations = new Map(baselinkerEntries(row.variant_reservations));
    return variants.map(([variantId, stock]) => ({
      variantExternalId: variantId,
      units: this.unitsOf(stock, reservations.get(variantId), `variant ${variantId}`),
    }));
  }

  private unitsOf(
    stock: BaselinkerMap<unknown> | undefined,
    reservations: BaselinkerMap<unknown> | undefined,
    subject: string,
  ): BaselinkerUnits {
    const result = readBaselinkerUnits(stock, reservations, this.config.warehouseId);
    if (result.ok) {
      return result.units;
    }
    if (result.reason === 'warehouse-missing') {
      throw new BaselinkerConfigException(
        this.connectionId,
        `warehouse ${String(this.config.warehouseId)} is not in Base catalogue ${this.config.inventoryId}`,
      );
    }
    throw new BaselinkerNetworkError(`Base states no stock for ${subject}`);
  }

  private mintedId(ids: ReadonlyMap<string, string>, externalId: string): string {
    const id = ids.get(`${externalId}:${this.connectionId}`);
    if (id === undefined) {
      throw new Error(`No internal id for Base ${externalId} (connection: ${this.connectionId})`);
    }
    return id;
  }

  private async resolveExternalId(productId: string): Promise<string> {
    const externalId = await this.findExternalId(productId);
    if (externalId === undefined) {
      throw new BaselinkerNotMappedException(productId, this.connectionId);
    }
    return externalId;
  }

  private async findExternalId(productId: string): Promise<string | undefined> {
    const mappings = await this.identifierMapping.getExternalIds(CORE_ENTITY_TYPE.Product, productId);
    return mappings.find((m) => m.connectionId === this.connectionId)?.externalId;
  }
}

function stockExternalId(variantExternalId: string): string {
  return `stock:${variantExternalId}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
