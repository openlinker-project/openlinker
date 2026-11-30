import { afterEach, describe, expect, it, vi } from 'vitest';

import { vt } from './bench-view-transition';

describe('vt (#4361)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
  });

  it('should just run the change where view transitions do not exist', () => {
    const fn = vi.fn();

    vt('parcel', fn);

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('should skip the transition under reduced motion', () => {
    const start = vi.fn();
    (document as unknown as { startViewTransition: unknown }).startViewTransition = start;
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    const fn = vi.fn();

    vt('item', fn);

    expect(start).not.toHaveBeenCalled();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('should run the change inside startViewTransition when it is available', () => {
    const start = vi.fn((update: () => void) => {
      update();
      return { finished: Promise.resolve() };
    });
    (document as unknown as { startViewTransition: unknown }).startViewTransition = start;
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
    const fn = vi.fn();

    vt('parcel', fn);

    expect(start).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
