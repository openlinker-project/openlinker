import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasUnsavedChanges, installUnloadRelease, reloadIntoNewBuild } from './full-reload';

describe('full reload', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('should reload even offline, and silence the form guards once the operator has decided', async () => {
    installUnloadRelease();
    const guard = vi.fn((event: Event) => {
      event.preventDefault();
    });
    expect(hasUnsavedChanges()).toBe(false);
    window.addEventListener('beforeunload', guard);
    expect(hasUnsavedChanges()).toBe(true);

    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    await reloadIntoNewBuild();

    expect(reload).toHaveBeenCalledTimes(1);
    guard.mockClear();
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(guard).not.toHaveBeenCalled();
    window.removeEventListener('beforeunload', guard);
  });
});
