import { afterEach, describe, expect, it } from 'vitest';
import { personalLayoutKey, readPersonalLayout } from './use-personal-layout';

const key = personalLayoutKey('user_9', 'products');
const known = new Set(['name', 'price', 'stock']);

describe('readPersonalLayout', () => {
  afterEach(() => window.localStorage.removeItem(key));

  it('should key the layout by person and list', () => {
    expect(key).toBe('ol.saved-views.layout.user_9.products');
  });

  it('should read a stored layout, dropping fields the list no longer has', () => {
    window.localStorage.setItem(key, JSON.stringify([['price', 'gone'], ['stock']]));
    expect(readPersonalLayout(key, known)).toEqual([['price'], ['stock']]);
  });

  it('should fall back (null) for a missing, corrupt or wrongly shaped value', () => {
    expect(readPersonalLayout(key, known)).toBeNull();
    window.localStorage.setItem(key, '{not json');
    expect(readPersonalLayout(key, known)).toBeNull();
    window.localStorage.setItem(key, JSON.stringify({ layout: [['price']] }));
    expect(readPersonalLayout(key, known)).toBeNull();
  });
});
