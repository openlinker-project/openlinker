import { describe, expect, it } from 'vitest';

import { readAppStylesheet } from './read-app-stylesheet';

describe('readAppStylesheet', () => {
  it('should inline every import when index.css is a list of imports', () => {
    const css = readAppStylesheet();
    expect(css).not.toMatch(/^@import\s/m);
    expect(css).toContain(':root {');
    expect(css).toContain("html[data-theme='dark'] {");
  });

  it('should return the same text as the repo scripts when both read the stylesheet', async () => {
    // @ts-expect-error - plain ESM module without type declarations, shared with scripts/
    const scripts = (await import('../../../../scripts/lib/read-app-stylesheet.mjs')) as {
      readAppStylesheet: () => string;
    };
    expect(scripts.readAppStylesheet()).toBe(readAppStylesheet());
  });
});
