/**
 * Base Stock Reader
 *
 * `getInventoryProductsStock` for one adapter resolution. Base answers 1000 main
 * products per page, each with the stock of its variants, and has no filter for a
 * list of ids, so a batch is warmed by reading the catalogue page by page in id
 * order until the page that holds its highest id.
 *
 * Pages are shared through the host cache for a minute, because the sweep starts
 * several batches at once. A row that a cached page holds may be that old; a row it
 * does not hold is read on its own. A single product read with `filter_id` never
 * uses the cache, so a job about one product always reads Base.
 *
 * THE place a stock read reports a deletion: `filter_id` answered with no row on
 * `SUCCESS` means Base no longer has the product (a variant id also finds nothing,
 * so a product that became a variant reads as gone, as in the product reader).
 * Nothing missing from a warmed page is concluded to be gone.
 *
 * @module libs/integrations/baselinker/src/infrastructure/readers
 */
import type { CachePort } from '@openlinker/shared';

import {
  BASELINKER_STOCK_CACHE_TTL_SECONDS,
  BASELINKER_STOCK_MAX_PAGES,
} from '../../baselinker.constants';
import { BaselinkerNetworkError } from '../../domain/exceptions/baselinker-network.error';
import { baselinkerEntries } from '../../domain/policies/baselinker-wire.policy';
import type { BaselinkerMap, BaselinkerStockRow } from '../../domain/types/baselinker-api.types';
import type { BaselinkerHttpClient } from '../http/baselinker-http-client';

const NUMERIC_ID = /^\d+$/;

type StockPage = ReadonlyArray<[string, BaselinkerStockRow]>;

export class BaselinkerStockReader {
  private readonly rows = new Map<string, BaselinkerStockRow>();

  constructor(
    private readonly client: BaselinkerHttpClient,
    private readonly inventoryId: number,
    private readonly cacheKeyPrefix: string,
    private readonly cache?: CachePort,
  ) {}

  /**
   * Keeps the rows of `productIds` that the pages hold. Throws when a page cannot be
   * read or the catalogue is longer than the page budget; the caller treats the warm
   * copy as optional.
   */
  async warm(productIds: readonly string[]): Promise<void> {
    const wanted = new Set(productIds.filter((id) => NUMERIC_ID.test(id) && !this.rows.has(id)));
    if (wanted.size === 0) {
      return;
    }
    const highest = Math.max(...[...wanted].map(Number));
    for (let page = 1; page <= BASELINKER_STOCK_MAX_PAGES; page += 1) {
      const rows = await this.page(page);
      if (rows.length === 0) {
        return;
      }
      let last = 0;
      for (const [id, row] of rows) {
        last = Math.max(last, Number(id));
        if (wanted.delete(id)) {
          this.rows.set(id, row);
        }
      }
      // Pages run in id order, so a later page holds no lower id.
      if (wanted.size === 0 || last >= highest) {
        return;
      }
    }
    throw new BaselinkerNetworkError(
      `Base catalogue ${this.inventoryId} has more than ${BASELINKER_STOCK_MAX_PAGES} pages of stock`,
    );
  }

  /** The product's stock row, or `null` when Base no longer has the product. */
  async read(productId: string): Promise<BaselinkerStockRow | null> {
    const known = this.rows.get(productId);
    if (known !== undefined) {
      return known;
    }
    if (!NUMERIC_ID.test(productId)) {
      return null;
    }
    const { products } = await this.client.call('getInventoryProductsStock', {
      inventory_id: this.inventoryId,
      filter_id: Number(productId),
    });
    const row = rowsOf(products).find(([id]) => id === productId)?.[1];
    if (row !== undefined) {
      this.rows.set(productId, row);
    }
    return row ?? null;
  }

  /** Forgets the warm copy, after a failed warm-up. */
  clear(): void {
    this.rows.clear();
  }

  private async page(page: number): Promise<StockPage> {
    const key = `${this.cacheKeyPrefix}:page:${page}`;
    const cached = await this.cache?.get<Array<[string, BaselinkerStockRow]>>(key).catch(() => null);
    if (Array.isArray(cached)) {
      return cached;
    }
    const { products } = await this.client.call('getInventoryProductsStock', {
      inventory_id: this.inventoryId,
      page,
      filter_sort: 'id ASC',
    });
    const rows = rowsOf(products);
    // Best effort: without it the next batch asks Base again.
    await this.cache?.set(key, rows, BASELINKER_STOCK_CACHE_TTL_SECONDS).catch(() => undefined);
    return rows;
  }
}

/** The rows of an answer. A body without a product map is unreadable, never an empty page. */
function rowsOf(products: BaselinkerMap<BaselinkerStockRow> | undefined): StockPage {
  if (typeof products !== 'object' || products === null) {
    throw new BaselinkerNetworkError('Base returned no stock map');
  }
  return baselinkerEntries(products);
}
