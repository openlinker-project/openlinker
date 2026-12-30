import { describe, expect, it, vi } from 'vitest';
import {
  installStaleBuildReload,
  reloadOnceForStaleBuild,
  STALE_BUILD_RELOAD_KEY,
  STALE_BUILD_RELOAD_WINDOW_MS,
  type StaleBuildNavigation,
} from './reload-on-stale-build';

function memoryStorage(initial: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem'> {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe('reloadOnceForStaleBuild', () => {
  it('should reload and record when no reload happened recently', () => {
    const storage = memoryStorage();
    const reload = vi.fn();

    expect(reloadOnceForStaleBuild({ storage, now: () => 100_000, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem(STALE_BUILD_RELOAD_KEY)).toBe('100000');
  });

  it('should not reload again inside the window, so a real outage cannot loop', () => {
    const storage = memoryStorage({ [STALE_BUILD_RELOAD_KEY]: '100000' });
    const reload = vi.fn();

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(reloadOnceForStaleBuild({ storage, now: () => 100_000 + STALE_BUILD_RELOAD_WINDOW_MS - 1, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Stale-build reload suppressed'));
    warn.mockRestore();
  });

  it('should reload again once the window has passed (the next deploy)', () => {
    const storage = memoryStorage({ [STALE_BUILD_RELOAD_KEY]: '100000' });
    const reload = vi.fn();

    expect(reloadOnceForStaleBuild({ storage, now: () => 100_000 + STALE_BUILD_RELOAD_WINDOW_MS, reload })).toBe(true);
  });

  it('should still reload when storage throws', () => {
    const storage = {
      getItem: (): string | null => {
        throw new Error('blocked');
      },
      setItem: (): void => {
        throw new Error('blocked');
      },
    };
    const reload = vi.fn();

    expect(reloadOnceForStaleBuild({ storage, now: () => 1, reload })).toBe(false);
    expect(reloadOnceForStaleBuild({ storage, now: () => STALE_BUILD_RELOAD_WINDOW_MS + 1, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('installStaleBuildReload', () => {
  function setup(navigation: StaleBuildNavigation | null): {
    fail: () => Event;
    location: { assign: ReturnType<typeof vi.fn>; reload: ReturnType<typeof vi.fn> };
    onInPageFailure: ReturnType<typeof vi.fn>;
  } {
    const location = { assign: vi.fn(), reload: vi.fn() };
    const target = Object.assign(new EventTarget(), { location, sessionStorage: memoryStorage() });
    const onInPageFailure = vi.fn();
    installStaleBuildReload(
      { navigation: () => navigation, onInPageFailure },
      target as unknown as Window,
    );
    return {
      location,
      onInPageFailure,
      fail: () => {
        const event = new Event('vite:preloadError', { cancelable: true });
        target.dispatchEvent(event);
        return event;
      },
    };
  }

  it('should load the page the operator was going to when its chunk is gone', () => {
    const { fail, location, onInPageFailure } = setup({ href: '/listings?page=2' });

    expect(fail().defaultPrevented).toBe(true);
    expect(location.assign).toHaveBeenCalledWith('/listings?page=2');
    expect(onInPageFailure).not.toHaveBeenCalled();
  });

  it('should reload in place when the first page itself fails', () => {
    const { fail, location } = setup({ href: null });
    fail();
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  it('should never reload for a chunk the page in front of the operator imports', () => {
    const { fail, location, onInPageFailure } = setup(null);

    expect(fail().defaultPrevented).toBe(false);
    expect(location.assign).not.toHaveBeenCalled();
    expect(location.reload).not.toHaveBeenCalled();
    expect(onInPageFailure).toHaveBeenCalledTimes(1);
  });
});
