/**
 * PrestaShop Attribute Resolver (#1050)
 *
 * Builds a `product_option_value` id → `{ groupName, valueName }` lookup so the
 * product mapper can emit semantic variant attributes (`{ Color: 'Red' }`)
 * instead of positional `{ option_0: '15' }` ids — matching the WooCommerce
 * shape so attribute mapping (#1038) has a single neutral input across sources.
 *
 * PrestaShop combinations reference option values by **id only**; the human
 * names live on `/product_options` (groups) + `/product_option_values` (values).
 * Both are a tiny, near-static set, so the resolver fetches the full set **once
 * per connection per TTL** and caches it — not per product. A combination that
 * names a value id the cache does not hold reads the set again (rate-limited). The master sync
 * resolves the adapter per product/job, so this resolver must be held on the
 * process-singleton factory for its cache to survive across product jobs.
 *
 * Localization reuses the product mapper's battle-tested parser (passed in as
 * `localize`) rather than re-implementing PS's flat/JSON/XML field shapes here.
 *
 * @module libs/integrations/prestashop/src/infrastructure/provisioners
 */
import { Logger } from '@openlinker/shared/logging';
import {
  PRESTASHOP_UNNARROWED_MAX_ROWS,
  readAllPrestashopResourcePages,
} from '../http/prestashop-paged-read';
import type { IPrestashopWebserviceClient } from '../http/prestashop-webservice.client.interface';
import type {
  PrestashopProductOption,
  PrestashopProductOptionValue,
  ResolvedOptionValue,
  LocalizeFn,
} from '../../domain/types/prestashop-product-option.types';

interface CacheEntry {
  map: Map<string, ResolvedOptionValue>;
  timestamp: number;
}

/**
 * Cache TTL (24h). Option groups/values change rarely, but the cache expires so
 * configuration edits in PrestaShop admin eventually surface without a restart.
 */
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Shortest gap between two reads caused by a value id the cached map does not
 * hold (#4622). An operator who adds an attribute value in PrestaShop gets its
 * name on the next sync, while a value PrestaShop cannot name (no localized
 * name, unknown group) does not cause a read for each product.
 */
const MISS_REFRESH_MIN_INTERVAL_MS = 60 * 1000;

export class PrestashopAttributeResolver {
  private readonly logger = new Logger(PrestashopAttributeResolver.name);
  private readonly cache = new Map<string, CacheEntry>();

  /**
   * Resolve (and cache) the option-value id → semantic-name map for a connection.
   *
   * Fetches `/product_options` + `/product_option_values` once per connection
   * per TTL. Values whose group or own name can't be localized are omitted (the
   * mapper falls back to the positional id for those).
   *
   * @param connectionId - Cache key
   * @param client - PrestaShop WebService client for this connection
   * @param localize - Localized-field reader (the product mapper's `localizeField`)
   * @param langId - Preferred language ID (default: 1)
   * @param requiredValueIds - Value ids the caller is about to resolve. A
   *   cached map that lacks one of them is read again, at most once per
   *   `MISS_REFRESH_MIN_INTERVAL_MS`, so a value added in PrestaShop after the
   *   map was built gets its name without a worker restart (#4622).
   */
  async getOptionValueMap(
    connectionId: string,
    client: IPrestashopWebserviceClient,
    localize: LocalizeFn,
    langId = 1,
    requiredValueIds: Iterable<string> = []
  ): Promise<Map<string, ResolvedOptionValue>> {
    const cached = this.cache.get(connectionId);
    if (cached !== undefined) {
      const age = Date.now() - cached.timestamp;
      if (age < CACHE_TTL_MS && !this.mustRefreshForMissingValue(cached, age, requiredValueIds)) {
        return cached.map;
      }
      this.cache.delete(connectionId);
    }

    // Field-selection keeps this per-connection bootstrap lean — we only read
    // id/name (+ id_attribute_group for values), not full option bodies. Uses
    // the same `display` override `listExternalIds` relies on.
    // Both reads enumerate a whole shop-wide collection with no narrowing filter,
    // so they get the wide page budget. An option value missing from this map
    // silently loses a variant's attribute name (#2608).
    const [options, values] = await Promise.all([
      readAllPrestashopResourcePages<PrestashopProductOption>(
        client,
        'product_options',
        { display: '[id,name]' },
        { connectionId, maxRows: PRESTASHOP_UNNARROWED_MAX_ROWS }
      ),
      readAllPrestashopResourcePages<PrestashopProductOptionValue>(
        client,
        'product_option_values',
        { display: '[id,name,id_attribute_group]' },
        { connectionId, maxRows: PRESTASHOP_UNNARROWED_MAX_ROWS }
      ),
    ]);

    const groupNameById = new Map<string, string>();
    for (const option of options ?? []) {
      const name = localize(option.name, langId);
      if (name) {
        groupNameById.set(String(option.id), name);
      }
    }

    const map = new Map<string, ResolvedOptionValue>();
    for (const value of values ?? []) {
      const valueName = localize(value.name, langId);
      const groupId = value.id_attribute_group;
      const groupName = groupId !== undefined ? groupNameById.get(String(groupId)) : undefined;
      if (valueName && groupName) {
        map.set(String(value.id), { groupName, valueName });
      }
    }

    this.cache.set(connectionId, { map, timestamp: Date.now() });
    this.logger.debug(
      `Built option-value map for connection ${connectionId}: ${map.size} resolvable values`
    );
    return map;
  }

  private mustRefreshForMissingValue(
    cached: CacheEntry,
    age: number,
    requiredValueIds: Iterable<string>
  ): boolean {
    if (age < MISS_REFRESH_MIN_INTERVAL_MS) {
      return false;
    }
    for (const id of requiredValueIds) {
      if (!cached.map.has(id)) {
        return true;
      }
    }
    return false;
  }

  /** Clear the cache for one connection, or all connections when omitted. */
  clearCache(connectionId?: string): void {
    if (connectionId) {
      this.cache.delete(connectionId);
    } else {
      this.cache.clear();
    }
  }
}
