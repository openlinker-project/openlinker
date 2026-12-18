import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useClientList } from './use-client-list';

const items = Array.from({ length: 25 }, (_, i) => `item-${i}`);

describe('useClientList', () => {
  it('should page the list and expose search only past the threshold', () => {
    const { result } = renderHook(() => useClientList(items, (i) => i, 10));
    expect(result.current.searchable).toBe(true);
    expect(result.current.pageItems).toHaveLength(10);
    expect(result.current.pageCount).toBe(3);
    act(() => { result.current.setPage(2); });
    expect(result.current.pageItems).toHaveLength(5);
  });

  it('should filter by query and reset to the first page when the query changes', () => {
    const { result } = renderHook(() => useClientList(items, (i) => i, 10));
    act(() => { result.current.setPage(2); });
    act(() => { result.current.setQuery('item-2'); });
    expect(result.current.page).toBe(0);
    expect(result.current.filtered).toHaveLength(6);
  });

  it('should grow the visible window on showMore', () => {
    const { result } = renderHook(() => useClientList(items, (i) => i, 10));
    expect(result.current.visibleItems).toHaveLength(10);
    act(() => { result.current.showMore(); });
    expect(result.current.visibleItems).toHaveLength(20);
  });
});
