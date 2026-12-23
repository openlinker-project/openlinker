/**
 * Product image cache - size, age and recency bounds (#4612)
 *
 * @module apps/api/src/products/application/services
 */
import { ProductImageCache } from './product-image-cache';
import type { ProductImage } from './product-image-proxy.service';

const image = (size: number): ProductImage => ({
  bytes: Buffer.alloc(size),
  contentType: 'image/jpeg',
});

describe('ProductImageCache', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('should drop the least recently read picture when the size limit is passed', () => {
    const cache = new ProductImageCache(30, 1_000);
    cache.set('a', image(10));
    cache.set('b', image(10));
    cache.set('c', image(10));
    cache.get('a');

    cache.set('d', image(10));

    expect(cache.get('b')).toBeNull();
    expect(cache.get('a')).not.toBeNull();
    expect(cache.get('c')).not.toBeNull();
    expect(cache.get('d')).not.toBeNull();
  });

  it('should drop a picture when it is older than the time limit', () => {
    jest.useFakeTimers();
    const cache = new ProductImageCache(30, 1_000);
    cache.set('a', image(10));

    jest.advanceTimersByTime(1_000);

    expect(cache.get('a')).toBeNull();
  });

  it('should count a replaced picture once', () => {
    const cache = new ProductImageCache(30, 1_000);
    cache.set('a', image(20));
    cache.set('a', image(20));
    cache.set('b', image(10));

    expect(cache.get('a')).not.toBeNull();
    expect(cache.get('b')).not.toBeNull();
  });

  it('should keep nothing when the size limit is 0', () => {
    const cache = new ProductImageCache(0, 1_000);
    cache.set('a', image(1));

    expect(cache.get('a')).toBeNull();
  });
});
