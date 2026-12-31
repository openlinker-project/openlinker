import { describe, expect, it, vi } from 'vitest';

import { animateSidebarFold, cssTimeToMs } from './sidebar-fold-motion';

describe('cssTimeToMs', () => {
  it.each([
    ['280ms', 280],
    // The production build's minifier rewrites the token this way.
    ['.28s', 280],
    [' 1.5s ', 1500],
    ['', 280],
  ])('should read %j as %d ms', (value, expected) => {
    expect(cssTimeToMs(value)).toBeCloseTo(expected);
  });
});

describe('animateSidebarFold', () => {
  it('should apply the change at once when the browser has no view transitions', () => {
    const sidebar = document.createElement('div');
    sidebar.className = 'shell-sidebar';
    document.body.append(sidebar);
    const apply = vi.fn();
    animateSidebarFold(apply);
    expect(apply).toHaveBeenCalledOnce();
    expect(document.documentElement.dataset.vt).toBeUndefined();
    sidebar.remove();
  });
});
