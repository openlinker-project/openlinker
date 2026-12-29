/**
 * Base Reference Reader
 *
 * The three small tables a product row points into: categories, manufacturers and
 * price groups. Each is read at most once per adapter instance and kept in the
 * host cache for ten minutes, because an adapter is built per job and a
 * single-product job would otherwise pay for all three.
 *
 * An id a CACHED table does not hold triggers one fresh read, so a category added
 * in Base a minute ago is not missed until the cache expires.
 *
 * @module libs/integrations/baselinker/src/infrastructure/readers
 */
import type { CachePort } from '@openlinker/shared';

import type {
  BaselinkerCategory,
  BaselinkerManufacturer,
  BaselinkerPriceGroup,
} from '../../domain/types/baselinker-api.types';
import type { BaselinkerHttpClient } from '../http/baselinker-http-client';

const CACHE_TTL_SECONDS = 600;

interface ReferenceRows {
  categories: BaselinkerCategory;
  manufacturers: BaselinkerManufacturer;
  priceGroups: BaselinkerPriceGroup;
}

type ReferenceKind = keyof ReferenceRows;

interface LoadedTable<T> {
  readonly rows: ReadonlyMap<string, T>;
  readonly fromCache: boolean;
}

export class BaselinkerReferenceReader {
  private readonly tables = new Map<ReferenceKind, Promise<LoadedTable<unknown>>>();

  constructor(
    private readonly client: BaselinkerHttpClient,
    private readonly inventoryId: number,
    private readonly cacheKeyPrefix: string,
    private readonly cache?: CachePort,
  ) {}

  /** The whole table, by id. */
  async all<K extends ReferenceKind>(kind: K): Promise<ReadonlyMap<string, ReferenceRows[K]>> {
    return (await this.table(kind)).rows;
  }

  async find<K extends ReferenceKind>(kind: K, id: string): Promise<ReferenceRows[K] | undefined> {
    return (await this.holding(kind, id)).get(id);
  }

  /** The table, refreshed once when a cached copy does not hold `id`. */
  async holding<K extends ReferenceKind>(
    kind: K,
    id: string,
  ): Promise<ReadonlyMap<string, ReferenceRows[K]>> {
    const table = await this.table(kind);
    if (table.rows.has(id) || !table.fromCache) {
      return table.rows;
    }
    return (await this.remember(kind, this.loadFresh(kind))).rows;
  }

  private table<K extends ReferenceKind>(kind: K): Promise<LoadedTable<ReferenceRows[K]>> {
    const known = this.tables.get(kind) as Promise<LoadedTable<ReferenceRows[K]>> | undefined;
    return known ?? this.remember(kind, this.loadThroughCache(kind));
  }

  /** A failure is forgotten, so the next caller asks again. */
  private remember<K extends ReferenceKind>(
    kind: K,
    load: Promise<LoadedTable<ReferenceRows[K]>>,
  ): Promise<LoadedTable<ReferenceRows[K]>> {
    this.tables.set(kind, load);
    load.catch(() => this.tables.delete(kind));
    return load;
  }

  private async loadThroughCache<K extends ReferenceKind>(
    kind: K,
  ): Promise<LoadedTable<ReferenceRows[K]>> {
    const cached = await this.cache
      ?.get<ReferenceRows[K][]>(this.cacheKey(kind))
      .catch(() => null);
    return Array.isArray(cached)
      ? { rows: byId(kind, cached), fromCache: true }
      : this.loadFresh(kind);
  }

  private async loadFresh<K extends ReferenceKind>(kind: K): Promise<LoadedTable<ReferenceRows[K]>> {
    const rows = (await this.request(kind)) as readonly ReferenceRows[K][];
    // Best effort: without it the next adapter asks Base again.
    await this.cache?.set(this.cacheKey(kind), rows, CACHE_TTL_SECONDS).catch(() => undefined);
    return { rows: byId(kind, rows), fromCache: false };
  }

  private async request(kind: ReferenceKind): Promise<readonly ReferenceRows[ReferenceKind][]> {
    switch (kind) {
      case 'categories':
        return (
          (await this.client.call('getInventoryCategories', { inventory_id: this.inventoryId }))
            .categories ?? []
        );
      case 'manufacturers':
        // Without a `page` Base returns up to 10 000 manufacturers at once.
        return (await this.client.call('getInventoryManufacturers', {})).manufacturers ?? [];
      case 'priceGroups':
        return (await this.client.call('getInventoryPriceGroups', {})).price_groups ?? [];
    }
  }

  private cacheKey(kind: ReferenceKind): string {
    return `${this.cacheKeyPrefix}:${kind}`;
  }
}

const ID_FIELD: Readonly<Record<ReferenceKind, string>> = {
  categories: 'category_id',
  manufacturers: 'manufacturer_id',
  priceGroups: 'price_group_id',
};

function byId<K extends ReferenceKind>(
  kind: K,
  rows: readonly ReferenceRows[K][],
): ReadonlyMap<string, ReferenceRows[K]> {
  const field = ID_FIELD[kind];
  return new Map(rows.map((row) => [String((row as unknown as Record<string, unknown>)[field]), row]));
}
