/**
 * Base (BaseLinker) Constants
 *
 * Identity of the plugin and the facts about Base's API that more than one
 * file needs. The code name is `baselinker` because `base` is too generic to
 * search for; an operator always reads "Base".
 *
 * @module libs/integrations/baselinker/src
 */
import type { AdapterMetadata } from '@openlinker/core/integrations';

export const BASELINKER_ADAPTER_KEY = 'baselinker.api.v1';
export const BASELINKER_PLATFORM_TYPE = 'baselinker';

/** Brand label used in domain exceptions and operator-facing messages. */
export const BASELINKER_BRAND = 'Base';

/** Base has ONE endpoint; the method travels in the form body. */
export const BASELINKER_API_URL = 'https://api.baselinker.com/connector.php';

/**
 * Base allows 100 requests per minute. 60 leaves the rest to the seller's other
 * integrations on the same account. A catalogue page of 100 products costs two
 * to four requests, so pacing is not what limits a sync.
 */
export const BASELINKER_DEFAULT_RATE_LIMIT: NonNullable<AdapterMetadata['defaultRateLimit']> = {
  requestsPerMinute: 60,
  maxConcurrent: 4,
};

/** Rows on one page of `getInventoryProductsList`. */
export const BASELINKER_LIST_PAGE_SIZE = 1000;

/**
 * Ids sent in one `getInventoryProductsData`. Base answered 1000 ids in one call
 * (measured 2026-12-29), but each row repeats the whole description, so the chunk
 * bounds the size of the answer rather than the number of requests.
 */
export const BASELINKER_DATA_CHUNK_SIZE = 100;

/** Main products on one page of `getInventoryProductsStock` (measured 2026-12-31). */
export const BASELINKER_STOCK_PAGE_SIZE = 1000;

/**
 * Pages of `getInventoryProductsStock` one prefetch may read: a million products.
 * Reaching it fails the prefetch rather than leaving the rest of the catalogue unread
 * without a word.
 */
export const BASELINKER_STOCK_MAX_PAGES = 1000;

/**
 * How long a page of stock stays in the host cache. The sweep starts several batches
 * at once, and each would otherwise read the same pages. A single-product read never
 * uses this cache.
 */
export const BASELINKER_STOCK_CACHE_TTL_SECONDS = 60;
