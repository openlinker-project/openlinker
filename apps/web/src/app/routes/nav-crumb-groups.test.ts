/**
 * Nav ↔ breadcrumb group contract (#4551)
 *
 * For every page in the sidebar, the route it opens must name the same group
 * in its breadcrumb as the sidebar shows it under (`crumbSectionOf`), so the
 * top bar never says "Platform / Connections" beside a menu that files
 * Connections under Administration.
 *
 * @module app/routes
 * @see ../nav-registry.ts - `BASE_NAV_GROUPS`, `crumbSectionOf`
 */
import type { RouteObject } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { baseNavLeaves, crumbSectionOf } from '../nav-registry';
import { isCrumbHandle } from '../nav-registry.types';
import { benchRoute } from './bench.route';
import { buildCoreChildren } from './root.route';

// `/` renders the analytics page and `/analytics` redirects to it until #4553
// gives `/` a start page of its own; the shared route carries the Analytics
// crumb, which is right for the page it renders.
const PENDING_START_PAGE = new Set(['/', '/analytics']);

const routes: RouteObject[] = [...buildCoreChildren(true), benchRoute];

/** The route an absolute path lands on: static segments match exactly, `:param` any one. */
function resolve(candidates: RouteObject[], segments: string[]): RouteObject | undefined {
  for (const route of candidates) {
    if (route.index === true) {
      if (segments.length === 0) return route;
      continue;
    }
    const own = (route.path ?? '').split('/').filter(Boolean);
    if (own.length > segments.length) continue;
    if (!own.every((seg, i) => seg.startsWith(':') || seg === segments[i])) continue;
    const rest = segments.slice(own.length);
    if (route.children) {
      const child = resolve(route.children, rest);
      if (child) return child;
    } else if (rest.length === 0) {
      return route;
    }
  }
  return undefined;
}

describe('nav breadcrumb groups', () => {
  const leaves = baseNavLeaves().filter(({ item }) => !PENDING_START_PAGE.has(item.to));

  it('covers the sidebar', () => {
    expect(leaves.length).toBeGreaterThan(20);
  });

  it.each(leaves.map((ref) => [ref.item.to, ref] as const))(
    '%s declares the group the sidebar shows it under',
    (to, ref) => {
      const route = resolve(routes, to.split('/').filter(Boolean));
      expect(route, `no route for ${to}`).toBeDefined();
      const handle = route?.handle;
      if (!isCrumbHandle(handle)) throw new Error(`${to} has no crumb handle`);
      expect(handle.crumb.group).toBe(crumbSectionOf(ref));
    }
  );
});
