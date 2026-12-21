/**
 * Mirakl Value List Cache
 *
 * Keeps the long VL11 value lists (#4616) in process memory, so the wizard's
 * value search and a card create do not download a list of several megabytes
 * per keystroke. The adapter is built per call, so the cache lives at module
 * level, keyed by connection and list code.
 *
 * Bounded by entry count and age: least recently used entries are dropped
 * first, and an entry older than the TTL is read again. A value list changes
 * rarely, so a few hours of staleness is acceptable; a value added in the
 * meantime is still accepted by the card create, which reads the list again
 * once the entry expires.
 *
 * @module libs/integrations/mirakl/src/infrastructure/adapters
 */

/** Lists kept at once, over all connections. */
export const VALUE_LIST_CACHE_MAX_ENTRIES = 40;
/** How long a list is trusted. */
export const VALUE_LIST_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

interface CacheEntry<T> {
  readonly value: T;
  readonly storedAt: number;
}

export class BoundedTtlCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now
  ) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() - entry.storedAt > this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    // Re-insert so the Map's order is least recently used first.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, { value, storedAt: this.now() });
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}
