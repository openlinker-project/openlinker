/**
 * Base Product Reader
 *
 * `getInventoryProductsData` for one adapter resolution, memoised by id. In Base a
 * variant is a product row of its own, so one reader serves both.
 *
 * THE place a deletion becomes the neutral error core stales variants on (#1599):
 * Base answers `SUCCESS` and leaves out an id it no longer has. A refused call (an
 * unknown catalogue, a rejected token) throws its own error and is never a
 * deletion.
 *
 * A bulk read leaves an id Base did not return unread, so the product's own read
 * decides.
 *
 * @module libs/integrations/baselinker/src/infrastructure/readers
 */
import { MasterProductNotFoundError } from '@openlinker/core/products';

import { BASELINKER_DATA_CHUNK_SIZE } from '../../baselinker.constants';
import { BaselinkerNetworkError } from '../../domain/exceptions/baselinker-network.error';
import { baselinkerEntries } from '../../domain/policies/baselinker-wire.policy';
import type { BaselinkerProduct } from '../../domain/types/baselinker-api.types';
import type { BaselinkerHttpClient } from '../http/baselinker-http-client';

const NUMERIC_ID = /^\d+$/;

export class BaselinkerProductReader {
  private readonly rows = new Map<string, BaselinkerProduct>();

  constructor(
    private readonly client: BaselinkerHttpClient,
    private readonly inventoryId: number,
    private readonly connectionId: string,
  ) {}

  /** Reads what is not in memory yet. Returns the rows Base has, in the order asked. */
  async readMany(externalIds: readonly string[]): Promise<Map<string, BaselinkerProduct>> {
    const wanted = [...new Set(externalIds)].filter((id) => NUMERIC_ID.test(id));
    const missing = wanted.filter((id) => !this.rows.has(id));
    for (let i = 0; i < missing.length; i += BASELINKER_DATA_CHUNK_SIZE) {
      await this.readData(missing.slice(i, i + BASELINKER_DATA_CHUNK_SIZE));
    }
    const found = new Map<string, BaselinkerProduct>();
    for (const id of wanted) {
      const row = this.rows.get(id);
      if (row !== undefined) {
        found.set(id, row);
      }
    }
    return found;
  }

  /**
   * One main product. A row that has become a variant of another product is no
   * longer a product of its own, so it is reported gone like a deleted one.
   *
   * @param productId the OpenLinker id, carried on the neutral error
   */
  async readProduct(externalId: string, productId: string): Promise<BaselinkerProduct> {
    const row = (await this.readMany([externalId])).get(externalId);
    if (row === undefined || !isMainProduct(row)) {
      throw new MasterProductNotFoundError(productId, this.connectionId);
    }
    return row;
  }

  /**
   * The product's variants, each read by its own id. A variant the product lists
   * and Base does not return fails the read: leaving it out would mark it deleted.
   */
  async readVariants(product: BaselinkerProduct): Promise<Map<string, BaselinkerProduct>> {
    const ids = baselinkerVariantIds(product);
    const rows = await this.readMany(ids);
    const absent = ids.filter((id) => !rows.has(id));
    if (absent.length > 0) {
      throw new BaselinkerNetworkError(
        `Base lists variant(s) ${absent.join(', ')} on a product and did not return them`,
      );
    }
    return rows;
  }

  private async readData(ids: readonly string[]): Promise<void> {
    const { products } = await this.client.call('getInventoryProductsData', {
      inventory_id: this.inventoryId,
      products: ids.map(Number),
    });
    if (typeof products !== 'object' || products === null) {
      throw new BaselinkerNetworkError('Base returned no product map');
    }
    const asked = new Set(ids);
    for (const [id, row] of baselinkerEntries(products)) {
      if (asked.has(id)) {
        this.rows.set(id, row);
      }
    }
  }
}

export function isMainProduct(row: BaselinkerProduct): boolean {
  return Number(row.parent_id ?? 0) === 0;
}

export function baselinkerVariantIds(product: BaselinkerProduct): string[] {
  return baselinkerEntries(product.variants).map(([id]) => id);
}
