/**
 * holdInert tests
 */
import { describe, expect, it } from 'vitest';
import { holdInert } from './hold-inert';

describe('holdInert', () => {
  it('should keep the element inert until the last holder releases', () => {
    const el = document.createElement('div');
    const drawer = holdInert(el);
    const guide = holdInert(el);
    guide();
    expect(el.hasAttribute('inert')).toBe(true);
    drawer();
    expect(el.hasAttribute('inert')).toBe(false);
  });

  it('should count a release only once', () => {
    const el = document.createElement('div');
    const a = holdInert(el);
    const b = holdInert(el);
    a();
    a();
    expect(el.hasAttribute('inert')).toBe(true);
    b();
    expect(el.hasAttribute('inert')).toBe(false);
  });
});
