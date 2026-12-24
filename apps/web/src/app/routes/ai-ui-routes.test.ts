/**
 * AI UI route gating (#4549)
 *
 * The AI pages (`/ai/prompt-templates`, `/ai/provider-settings`) and the legacy
 * `settings/prompt-templates` redirects are registered only when
 * `VITE_OL_AI_UI_ENABLED` is `'true'`.
 *
 * @module app/routes
 */
import type { RouteObject } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { resolveAiUiEnabled } from '../../shared/config/ai-ui';
import { buildCoreChildren, coreChildren } from './root.route';

const AI_PATHS = [
  'ai/prompt-templates',
  'ai/prompt-templates/:id',
  'ai/provider-settings',
  'settings/prompt-templates',
  'settings/prompt-templates/:id',
];

function paths(routes: RouteObject[]): string[] {
  return routes.map((route) => route.path).filter((path): path is string => path !== undefined);
}

describe('AI UI flag', () => {
  it.each([
    [undefined, false],
    ['', false],
    ['false', false],
    ['TRUE', false],
    ['1', false],
    ['true', true],
  ])('should resolve %j to %s', (raw, expected) => {
    expect(resolveAiUiEnabled(raw)).toBe(expected);
  });
});

describe('AI UI routes', () => {
  it('should not register the AI pages when the flag is off', () => {
    const registered = paths(buildCoreChildren(false, false));
    for (const path of AI_PATHS) {
      expect(registered).not.toContain(path);
    }
  });

  it('should register the AI pages when the flag is on', () => {
    const registered = paths(buildCoreChildren(false, true));
    for (const path of AI_PATHS) {
      expect(registered).toContain(path);
    }
  });

  it('should withhold the AI pages in the default build', () => {
    expect(paths(coreChildren)).toEqual(paths(buildCoreChildren(false, false)));
  });
});
