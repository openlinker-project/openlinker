import { ContendedWriteError } from '@openlinker/core/sync';
import type { CachePort } from '@openlinker/shared';

import { ShoperOptionWriteGuard } from '../shoper-option-write.guard';

function memoryCache(): CachePort & { store: Map<string, unknown> } {
  const store = new Map<string, unknown>();
  return {
    store,
    get: <T>(key: string) => Promise.resolve((store.get(key) as T | undefined) ?? null),
    set: (key: string, value: unknown): Promise<void> => {
      store.set(key, value);
      return Promise.resolve();
    },
    delete: (key: string): Promise<void> => {
      store.delete(key);
      return Promise.resolve();
    },
  };
}

describe('ShoperOptionWriteGuard', () => {
  it('should run the work and remove its marker afterwards', async () => {
    const cache = memoryCache();
    const guard = new ShoperOptionWriteGuard(cache, 'k');

    await expect(guard.run(() => Promise.resolve(cache.store.has('k')))).resolves.toBe(true);
    expect(cache.store.has('k')).toBe(false);
  });

  it('should defer when another publish holds the marker, without running the work', async () => {
    const cache = memoryCache();
    cache.store.set('k', 'other');
    const work = jest.fn();

    await expect(new ShoperOptionWriteGuard(cache, 'k').run(work)).rejects.toBeInstanceOf(ContendedWriteError);
    expect(work).not.toHaveBeenCalled();
    expect(cache.store.get('k')).toBe('other');
  });

  it('should remove its marker when the work fails', async () => {
    const cache = memoryCache();

    await expect(new ShoperOptionWriteGuard(cache, 'k').run(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(cache.store.has('k')).toBe(false);
  });

  it('should run unguarded without a host cache', async () => {
    await expect(new ShoperOptionWriteGuard(undefined, 'k').run(() => Promise.resolve(1))).resolves.toBe(1);
  });
});
