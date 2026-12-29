/**
 * Station layout breakpoints (#4344)
 *
 * @module apps/web/src/features/bench/hooks
 */
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useBenchStationLayout } from './use-bench-layout';

/** A matchMedia that evaluates min/max-width queries against `width`. */
function stubWidth(width: number): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: evaluate(query, width),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList
  );
}

function evaluate(query: string, width: number): boolean {
  const max = /max-width:\s*([\d.]+)px/.exec(query);
  const min = /min-width:\s*([\d.]+)px/.exec(query);
  if (max) return width <= Number(max[1]);
  if (min) return width >= Number(min[1]);
  return false;
}

describe('useBenchStationLayout (#4344)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [390, 'phone'],
    [640, 'phone'],
    [800, 'tablet'],
    [899, 'tablet'],
    [1000, 'narrow'],
    [1023, 'narrow'],
    [1024, 'desk'],
    [1440, 'desk'],
    [1919, 'desk'],
    [1920, 'wide'],
  ] as const)('should resolve %ipx to %s', (width, expected) => {
    stubWidth(width);
    const { result } = renderHook(() => useBenchStationLayout());
    expect(result.current).toBe(expected);
  });
});
