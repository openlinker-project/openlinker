import { describe, expect, it } from 'vitest';
import { productsIndexLoader } from './products.route';

const load = (path: string): Response | null => productsIndexLoader({ request: new Request(`http://localhost${path}`) });

describe('productsIndexLoader', () => {
  it('should replace an old bundles link with the bundles page, keeping other params', () => {
    const response = load('/products?q=kawa&bundles=only&page=2');
    expect(response?.status).toBe(302);
    expect(response?.headers.get('Location')).toBe('/products/bundles?q=kawa&page=2');
    expect(response?.headers.get('X-Remix-Replace')).toBe('true');
  });

  it('should redirect the older bundles=true spelling too', () => {
    expect(load('/products?bundles=true&q=kawa')?.headers.get('Location')).toBe('/products/bundles?q=kawa');
  });

  it('should drop the question mark when bundles was the only param', () => {
    expect(load('/products?bundles=only')?.headers.get('Location')).toBe('/products/bundles');
  });

  it('should leave the products list alone otherwise', () => {
    expect(load('/products?q=kawa')).toBeNull();
    expect(load('/products?bundles=all')).toBeNull();
  });
});
