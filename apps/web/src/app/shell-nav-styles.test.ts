/**
 * Sidebar menu — motion regression guard
 *
 * #4605 stopped the sidebar menu from shifting while it scrolls: group labels
 * no longer stick, and the scroll wrapper no longer animates its own offset.
 * Both were removed once and are each one innocent-looking declaration away
 * from coming back, so this reads the stylesheet and fails if either returns.
 *
 * @module apps/web/src/app
 */
import { describe, expect, it } from 'vitest';
import { readAppStylesheet } from '../test/read-app-stylesheet';

interface CssRule {
  selector: string;
  body: string;
}

// Innermost blocks only, so a rule inside @media is read with its own selector.
function rules(css: string): CssRule[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1].trim(),
    body: m[2],
  }));
}

function declarations(body: string, property: string): string[] {
  const pattern = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'g');
  return [...body.matchAll(pattern)].map((m) => m[1].trim());
}

const css = readAppStylesheet();

describe('sidebar menu stylesheet', () => {
  it('should never make a group label sticky when the menu scrolls', () => {
    const labelRules = rules(css).filter((r) => /\.shell-nav__label(?![\w-])/.test(r.selector));
    expect(labelRules.length).toBeGreaterThan(0);
    for (const rule of labelRules) {
      expect(declarations(rule.body, 'position'), rule.selector).not.toContain('sticky');
    }
  });

  it('should never animate top or padding-top on the scroll wrapper', () => {
    const wrapperRules = rules(css).filter((r) => r.selector.includes('.shell-nav-scroll'));
    expect(wrapperRules.length).toBeGreaterThan(0);
    for (const rule of wrapperRules) {
      for (const value of declarations(rule.body, 'transition(?:-property)?')) {
        const properties = value.split(',').map((item) => item.trim().split(/\s+/)[0]);
        expect(properties, rule.selector).not.toContain('top');
        expect(properties, rule.selector).not.toContain('padding-top');
      }
    }
  });
});
