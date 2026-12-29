import { afterEach, describe, expect, it } from 'vitest';
import { personalLayoutKey, readPersonalLayout, writePersonalLayout } from './use-personal-layout';

const key = personalLayoutKey('user_9', 'products', 'all');
const known = new Set(['name', 'price', 'stock']);
const ids = { known, defaultVisible: ['name', 'price', 'stock'] };

describe('readPersonalLayout', () => {
  afterEach(() => {
    window.localStorage.removeItem(key);
  });

  it('should key the layout by person, list and view', () => {
    expect(key).toBe('ol.saved-views.layout.user_9.products.all');
    expect(personalLayoutKey('user_9', 'products', 'mine')).not.toBe(key);
  });

  it('should read a stored layout, dropping fields the list no longer has', () => {
    window.localStorage.setItem(key, JSON.stringify({ layout: [['price', 'gone'], ['stock']], known: ['price', 'stock', 'name', 'gone'] }));
    expect(readPersonalLayout(key, ids)).toEqual([['price'], ['stock']]);
  });

  it('should append a field the list gained after the layout was saved, but keep hidden fields hidden', () => {
    writePersonalLayout(key, [['price']], new Set(['price', 'stock']));
    // `stock` was known and hidden by the person; `name` is new.
    expect(readPersonalLayout(key, ids)).toEqual([['price'], ['name']]);
  });

  it('should fall back (null) for a missing, corrupt or wrongly shaped value', () => {
    expect(readPersonalLayout(key, ids)).toBeNull();
    window.localStorage.setItem(key, '{not json');
    expect(readPersonalLayout(key, ids)).toBeNull();
    window.localStorage.setItem(key, JSON.stringify({ columns: [['price']] }));
    expect(readPersonalLayout(key, ids)).toBeNull();
    window.localStorage.setItem(key, '"text"');
    expect(readPersonalLayout(key, ids)).toBeNull();
    window.localStorage.setItem(key, JSON.stringify([['price']]));
    expect(readPersonalLayout(key, ids)).toBeNull();
  });
});
