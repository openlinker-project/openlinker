/**
 * Pack bench route (#2413)
 *
 * `/bench` — Surface A of the pack bench.
 *
 * ## A TOP-LEVEL route, deliberately outside `AuthenticatedAppLayout`
 *
 * That layout redirects to `/login` the moment the session goes anonymous, and
 * the bench's idle lock CLEARS the session on purpose — an overlay over a live
 * token is a curtain, not a lock. Registered as a child of `rootRoute` the two
 * would fight: the lock would fire, the layout would navigate away, and the
 * bench subtree would unmount, taking the packer's half-verified parcel with it
 * and showing the generic login page instead of the bench's own locked screen.
 * That is both A2 ("progress survives the switch") and A3 ("locking never
 * discards progress") defeated at once, and it is invisible to any test that
 * mounts the bench without the router.
 *
 * So it sits in `standaloneRoutes`, beside `/consent` — no `AppShell`, no
 * sidebar, and no authenticated-layout gate. The bench renders its own
 * sign-in, so an anonymous session is a state it handles rather than a state it
 * must be rescued from. It DOES carry the application's topbar, through
 * `BenchAppLayout`, which never redirects on its own.
 *
 * The crumb below is what that topbar renders.
 *
 * ## There IS a nav entry now, and it points one way only
 *
 * `Pack bench` sits in the Operations group (#3108), gated
 * `requiresRole: ['admin', 'operator', 'packer']` — the same three roles every
 * `@Roles(...)` on the bench controllers admits. A packer no longer has to be
 * handed a URL, and does not need the entry either: since #3096 the guest and
 * app layouts send every bench-only session here, so a packer who types any
 * app address lands on the bench.
 *
 * ## A way back for staff, and only for staff (ADR-089, #4343)
 *
 * Operators and admins get "Back to the app" in the topbar (and in the account
 * menu); a packer gets nothing, because the bench is their whole app. It is
 * never offered under the idle lock - the session is anonymous there, so the
 * bounce to `/login` this note used to guard against cannot happen. Leaving
 * sends no request: verified units are stored server-side and the parcel stays
 * assigned, so with a box open the control only asks first. The target is the
 * page the user came from (`location.state.from`), else `/orders`.
 *
 * This section previously read "No nav entry … #2416 revisits that … a nav
 * entry would also need `RoleValues` widened, since it is `['admin','operator']`
 * today." All three clauses are now false: there is an entry, #2416 closed
 * (2026-09-05) without adding one — its ACs were about the bench SURFACE
 * carrying no global nav, not about pointing at it, which is a distinction a
 * reader would not recover from a closed issue — and `RoleValues` was widened
 * by #3107. Corrected here rather than left for a future reader to chase,
 * because this is the file someone opens to ask why the bench is not in the
 * nav (`docs/frontend-architecture.md` § UX Mockups: a stale note is worse than
 * none, because it actively misleads).
 *
 * @module app/routes
 */
import type { ReactElement } from 'react';
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

const benchCrumb: RouteCrumbHandle = {
  crumb: { group: 'warehouse', page: 'packBench' },
};

export const benchRoute: RouteObject = {
  path: '/bench',
  handle: benchCrumb,
  lazy: async () => {
    const [{ BenchPage }, { BenchAppLayout }] = await Promise.all([
      import('../../pages/bench/bench-page'),
      import('../layouts/bench-app-layout'),
    ]);
    // The app's own topbar, no sidebar - see `bench-app-layout.tsx`.
    function BenchRouteComponent(): ReactElement {
      return (
        <BenchAppLayout>
          <BenchPage />
        </BenchAppLayout>
      );
    }
    return { Component: BenchRouteComponent };
  },
};

/**
 * `/bench/returns` - receiving returned parcels at the bench (#4624 E3). The
 * same screen as `/returns/receive`, inside the bench's own topbar, so a packer
 * (who never gets the app shell) can receive returns too.
 */
export const benchReturnsRoute: RouteObject = {
  path: '/bench/returns',
  handle: { crumb: { group: 'warehouse', page: 'returnsReceive' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const [{ ReturnReceivePage }, { BenchAppLayout }] = await Promise.all([
      import('../../pages/returns/return-receive-page'),
      import('../layouts/bench-app-layout'),
    ]);
    function BenchReturnsRouteComponent(): ReactElement {
      return (
        <BenchAppLayout>
          <div className="bench-returns">
            <ReturnReceivePage />
          </div>
        </BenchAppLayout>
      );
    }
    return { Component: BenchReturnsRouteComponent };
  },
};
