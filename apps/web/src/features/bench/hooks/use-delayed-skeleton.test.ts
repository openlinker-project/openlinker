import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useDelayedSkeleton } from './use-delayed-skeleton';

describe('useDelayedSkeleton (#4361)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('should never show a skeleton for a load that finishes within 150 ms', () => {
    const { result, rerender } = renderHook(({ loading }) => useDelayedSkeleton(loading), {
      initialProps: { loading: true },
    });

    act(() => {
      vi.advanceTimersByTime(100);
    });
    rerender({ loading: false });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(result.current).toBe(false);
  });

  it('should show after 150 ms and then stay at least 300 ms', () => {
    const { result, rerender } = renderHook(({ loading }) => useDelayedSkeleton(loading), {
      initialProps: { loading: true },
    });

    act(() => {
      vi.advanceTimersByTime(160);
    });
    expect(result.current).toBe(true);

    rerender({ loading: false });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current).toBe(true);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(result.current).toBe(false);
  });
});
