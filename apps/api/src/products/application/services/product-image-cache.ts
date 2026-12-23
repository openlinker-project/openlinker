/**
 * Product Image Cache
 *
 * An in-process LRU of picture bytes, bounded by total size and by age. In
 * process rather than in Redis: Redis runs with `noeviction` and carries the
 * job stream and the rate limiter, so picture bytes must never fill it.
 *
 * @module apps/api/src/products/application/services
 */
export interface CachedImage {
  readonly bytes: Buffer;
  readonly contentType: string;
}

interface Entry {
  readonly image: CachedImage;
  readonly expiresAt: number;
}

export class ProductImageCache {
  /** Insertion order is recency order: a read re-inserts its entry. */
  private readonly entries = new Map<string, Entry>();
  private totalBytes = 0;

  /** `maxBytes` of 0 turns the cache off. */
  constructor(
    private readonly maxBytes: number,
    private readonly ttlMs: number
  ) {}

  get(url: string): CachedImage | null {
    const entry = this.entries.get(url);
    if (!entry) return null;
    this.delete(url);
    if (entry.expiresAt <= Date.now()) return null;
    this.insert(url, entry);
    return entry.image;
  }

  set(url: string, image: CachedImage): void {
    this.delete(url);
    if (image.bytes.byteLength > this.maxBytes) return;
    this.insert(url, { image, expiresAt: Date.now() + this.ttlMs });
    for (const oldest of this.entries.keys()) {
      if (this.totalBytes <= this.maxBytes) break;
      this.delete(oldest);
    }
  }

  private insert(url: string, entry: Entry): void {
    this.entries.set(url, entry);
    this.totalBytes += entry.image.bytes.byteLength;
  }

  private delete(url: string): void {
    const entry = this.entries.get(url);
    if (!entry) return;
    this.entries.delete(url);
    this.totalBytes -= entry.image.bytes.byteLength;
  }
}
