/**
 * useStoredList tests
 *
 * Pins the storage guards: a corrupt or foreign value falls back to the
 * defaults, a throwing `setItem` keeps the in-memory list, and nothing is
 * written until the first update.
 *
 * @module app/hooks
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useStoredList } from './use-stored-list';

const KEY = 'test.stored-list';

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('useStoredList', () => {
  it('should fall back to the defaults when the stored value is not JSON', () => {
    window.localStorage.setItem(KEY, '{not json');
    const { result } = renderHook(() => useStoredList(KEY, ['a']));
    expect(result.current[0]).toEqual(['a']);
  });

  it('should fall back to the defaults when the stored value is not an array', () => {
    window.localStorage.setItem(KEY, '{"a":1}');
    const { result } = renderHook(() => useStoredList(KEY, ['a']));
    expect(result.current[0]).toEqual(['a']);
  });

  it('should keep only the strings of a stored array', () => {
    window.localStorage.setItem(KEY, '["x",1,null,"y"]');
    const { result } = renderHook(() => useStoredList(KEY, []));
    expect(result.current[0]).toEqual(['x', 'y']);
  });

  it('should not write anything before the first update', () => {
    renderHook(() => useStoredList(KEY, ['a']));
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('should persist an update', () => {
    const { result } = renderHook(() => useStoredList(KEY, []));
    act(() => {
      result.current[1]((list) => [...list, 'b']);
    });
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? '[]')).toEqual(['b']);
  });

  it('should keep the update in memory when setItem throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const { result } = renderHook(() => useStoredList(KEY, []));
    act(() => {
      result.current[1]((list) => [...list, 'b']);
    });
    expect(result.current[0]).toEqual(['b']);
  });
});
