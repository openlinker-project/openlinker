import { describe, expect, it } from 'vitest';
import { readAppStylesheet } from '../../test/read-app-stylesheet';

/**
 * The rail heading is a `<button>`, and the global `button:hover` rule paints it
 * orange; only a selector that outranks it keeps the heading quiet. A class-only
 * rule would pass every visual check at rest and fail on hover, so the doubled
 * selector is pinned here for the states the global rules touch.
 */
describe('settings rail heading styles', () => {
  const css = readAppStylesheet();

  it.each(['', ':hover', ':active', ':focus-visible'])(
    'should outrank the global button rule for %s',
    (state) => {
      expect(css).toContain(`.settings-page__toc .settings-page__toc-page-btn${state} {`);
    },
  );

  it('should not tint the heading with the accent on hover', () => {
    expect(css).not.toContain('.settings-page__toc-page-btn:hover strong');
  });
});
