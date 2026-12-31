# Frontend Architecture

## Purpose

The frontend is a separate browser application responsible for operator workflows such as:

- connection and adapter management
- OAuth initiation and callback handling
- sync and validation visibility
- future auth-aware admin flows

The frontend must stay thin. Business orchestration, credential handling, webhook security, and integration-specific side effects remain in the API and core layers.

For visual and interaction guidance, see `docs/frontend-ui-style-guide.md`.

## FE-001 Baseline

For the initial foundation, OpenLinker uses:

- React + TypeScript
- Vite for local development and production builds
- React Router for explicit route definitions
- TanStack Query for server-state management
- React Hook Form + Zod for forms and client-side validation
- Vitest + Testing Library for frontend tests

This is intentionally a browser-first admin SPA baseline. The current platform is API-first, the first UI use cases are operational rather than SEO-driven, and the monorepo does not yet contain any frontend runtime.

## App Boundary

The frontend lives in `apps/web` and talks to the API over HTTP. It should not:

- embed secrets in browser code
- duplicate backend validation or authorization rules as a source of truth
- call platform APIs directly from the browser
- implement domain orchestration that belongs in `apps/api` or `libs/core`

## Folder Conventions

The `apps/web/src` folder is organized as:

- `app/`: application shell, providers, router, layouts, and route registration
- `pages/`: route-level page composition
- `features/`: vertical slices with feature-specific API hooks, mutations, and UI
- `plugins/`: build-time plugin registry — named extension points (routes, nav items, typed API namespaces) iterated by the host. The barrel at `plugins/index.ts` is the **single edit point** an OSS contributor touches to enable a new in-tree plugin. Mirrors the BE `apps/api/src/plugins.ts` shape (#604/#605).
- `shared/`: reusable UI, utilities, config, and cross-feature types
- `test/`: shared frontend test setup and helpers
- `build-time/`: build-tool-only modules consumed by `vite.config.ts` (never imported by application code, so it's exempt from the `app → pages → features → shared` dependency rules above). Kept in TypeScript project-checked (`tsconfig.app.json` includes `src`) but framework-free so it can also be unit-tested directly.

Conventions:

- Pages compose features and shared UI, but do not perform raw API calls.
- Features own query hooks, mutations, view-model mapping, and feature-local components.
- Shared UI must stay domain-agnostic.
- Types that mirror backend contracts should preserve backend `camelCase` naming.

## Feature Public Surface

Every feature that is consumed by another feature or by a plugin exposes a single public barrel at `features/<name>/index.ts`. Cross-boundary callers import only from the barrel — never from `api/`, `hooks/`, `components/`, `lib/`, or `types/` subpaths inside the feature. Same-feature internals continue to use ordinary relative imports.

The barrel is the seam: anything not re-exported there is private. Adding a new public export is a deliberate edit (one line in the barrel) and shows up in the diff. Removing or renaming an internal file no longer breaks unrelated features.

```ts
// apps/web/src/features/connections/index.ts
export type { Connection, ConnectionStatus, /* … */ } from './api/connections.types';
export { useConnectionsQuery } from './hooks/use-connections-query';
export { ConnectionEntityLabel } from './components/ConnectionEntityLabel';
```

```ts
// ✅ Consumer (another feature or a plugin)
import { useConnectionsQuery, type Connection } from '../../connections';

// ❌ Banned — fails `pnpm lint`
import type { Connection } from '../../connections/api/connections.types';
```

**Enforcement.** Two `no-restricted-imports` patterns in `.eslintrc.js`:
- `apps/web/src/features/**/*.{ts,tsx}` — bans deep cross-feature imports (a feature reaching into another feature's internals).
- `apps/web/src/plugins/**/*.{ts,tsx}` — bans plugin → feature deep imports for the same reason.

The matcher does not support brace expansion, so each `<slug>/<part>` combination is enumerated explicitly, where `<part>` is one of the **canonical feature subdirectories**: `api`, `hooks`, `components`, `lib`, `types`. Same-feature relative imports (`../api/foo`, `../hooks/use-bar`) are unaffected because the import string has no `<slug>` segment.

A feature must keep its public-facing modules inside the canonical subdirectory set. If a new subdirectory (e.g. `schemas/`, `utils/`) is genuinely needed, extend the canonical set in the convention here and in the ESLint patterns at the same time — otherwise the rule will silently fail open for the new subdirectory.

**Adding a new public feature surface.**
1. Create `features/<name>/index.ts` and re-export the minimal set of symbols cross-feature/cross-plugin callers need (start narrow — adding an export later is one line).
2. Add the slug to both `no-restricted-imports` pattern groups in `.eslintrc.js` (the `features/**` rule and the `plugins/**` rule) for every canonical subdirectory.
3. Migrate existing consumers from deep imports to barrel imports.
4. `pages/` and `app/` remain free to deep-import from features for now — migrating those layers is a follow-up.

**Out of scope today.** Pages still deep-import from features (≈128 imports), and `app/api/api-client.ts` deep-imports each feature's `createXApi` factory to compose the host API client. Both are documented gaps — extending the rule to `pages/**` and `app/**` is a follow-up that doesn't change the architectural model, just expands enforcement scope.

**Cross-feature consumption example (#1938):** `demo` imports `useUpdateAnalyticsConsentMutation` from `features/auth`'s barrel (`import { useUpdateAnalyticsConsentMutation } from '../../auth';`) for the `/consent` page, and `users` imports the `RegisterRequest` / `OkResponse` types from the same barrel. `auth` was one of the last features without a barrel, so both were deep imports before; the slug is now in both ESLint pattern groups. `pages/auth/*` and `app/api/api-client.ts` still deep-import `auth/components/` and `auth/api/` — that is the documented app/pages gap below, not an exception to the rule.

**Cross-feature consumption example (#1787):** `posthog-settings` imports `DemoEventCatalog` and `DemoEventGroup` from the `demo` feature's public barrel (`import { DemoEventCatalog, type DemoEventGroup } from '../../demo';`) to auto-derive its Product-events settings panel's group toggles from the event catalog, rather than hand-maintaining a duplicate group list. This is the intended shape of cross-feature consumption described above, not an exception to it.

**Slug registered ahead of a cross-feature consumer (#2364):** `features/automation` (singular —
serving the `/automations` route, plural) ships its public barrel and is registered in both
`no-restricted-imports` pattern groups for every canonical subdirectory, even though its only
consumers today are its own pages (which may deep-import). The slug is registered up front because
it must match the `features/automation` folder name. Since #2737 `scripts/check-ui-vocabulary.mjs`
scans every `features/*` slice by discovery rather than from a list, so a singular/plural drift no
longer makes that gate skip the folder - but the barrel slug and the folder must still agree. The
composer (#2365) and the dry run + fired log (#2366) consume the barrel.

**Cross-feature consumption example (#2411):** `fulfillment` — the work-grain
fulfilment-task panel on the order-detail page — imports `HoldReasonValues`,
`HOLD_REASON_COPY` and `holdReasonLabel` from the `orders` barrel rather than
mirroring them. Order holds and work holds are two grains of ONE vocabulary
(`HoldReason`, `@openlinker/core/order-lifecycle`), already pinned against core
by `scripts/check-hold-reason-mirror.mjs`; a second frontend copy would need a
second guard script for one union. The `fulfillment` slug is in both
`no-restricted-imports` pattern groups for all five canonical subdirectories,
and the folder is a scan root of `scripts/check-ui-vocabulary.mjs` — the
epic-#2412 UI naming rule (the internal aggregate name never reaches operator
copy; it is a **fulfilment task**) is binding on it. Note the gate reads string
literals only from a file whose name ends `*.copy.ts`, and otherwise only JSX
text and a whitelist of JSX attributes in a `.tsx`. So this slice keeps every
operator sentence — action labels, hints, status words AND the dialog's
titles/descriptions — in `lib/fulfillment-task.copy.ts`. A copy table named
`…-copy.ts`, or left as a `Record` inside a component, is scanned by nothing:
adding the scan root does not by itself make the copy covered.

**A routed task detail, beside the worklist (#3096).** `/fulfillment/works/:workId`
is a second page, reached by clicking a task's own id on the assign board or on the
order-detail panel — not a split screen. The detail is two columns of cards
(`DetailSection`) on the order page's own grid (`.order-detail__primary-grid--split`):
the left column is the mockup — hero, holds, lines, facts, the action card — and the
right column is the Packer card plus the order page's own `OrderShipmentPanel`,
`SalesDocumentPanel` and `OrderTotalsPanel`, fed by one `useOrderQuery`, rather than
new variations of them (#3096). The assign board is already lane-grouped with its own
filters and paging, so side by side collapses one of them at every width an operator
actually uses; a page also has an ADDRESS an operator can paste into a ticket, which
"the third row I had selected" cannot be. Its own copy lives in `lib/fulfillment-work-detail.copy.ts` —
the same `*.copy.ts` gate rule as `fulfillment-task.copy.ts` above, and load-bearing
for the same reason: `scripts/check-ui-vocabulary.mjs` does not scan
`apps/web/src/pages` at all, so the page file itself (`pages/fulfillment/fulfillment-work-detail-page.tsx`)
carries no string literal of its own. Both the detail page and the assign board share
ONE toast surface (`useToast()`) for reporting an action's outcome — there is
deliberately no page-local result banner on either, because a second place for an
outcome to be reported is a second place for it to drift. The back link between the
two pages is built from one shared whitelist
(`fulfillmentWorkDetailPath` / `fulfillmentWorklistPath`, `lib/fulfillment-filters.ts`)
so the assign board's filters, paging and `?groupBy=` axis survive a round trip through
the detail page rather than being lost the moment an operator drills into one task.

**The "vs Orders" framing is stated once, here, not only inside a component
(#3096/#3102).** An order is one commercial row always; a fulfilment task is one
physical packing job, and one order becomes more than one task the moment it ships
from more than one place. `FulfillmentVsOrdersExplainer` renders this distinction —
always visible on the detail page, never behind a disclosure, because the operator
who needs the explanation is the one who does not know they need it.

**A frontend derivation may narrow the "server decides, frontend renders" rule for
DISPLAY only, never for legality (#3099, ADR-076).** `fulfillment-work-summary.ts`
derives one plain-language sentence from `status`, `requestStatus`, `activeHolds.length`,
`locationId`, `expeditedAt` and `cancellationReason` — a held task reads
`status: 'open'` with a non-empty `activeHolds`, since nothing writes `status: 'on_hold'`,
so the raw status alone can mislead. The function takes a narrow six-field struct, never
the whole `FulfillmentTask`, so `supportedActions` is structurally unreachable from
inside it; an unrecognised `(status, requestStatus)` combination returns `null` rather
than a guessed sentence, and the hero's two raw axis labels render regardless, so the
page is never blank. See ADR-076 for the decision, the rejected alternatives and the
fail-closed rule in full.

**The board and the detail are readable by admin, operator and viewer; writes stay admin + operator (#3096, #3736).**
Both pages render inside `AccessGate require="fulfillment:read"` with an `AccessDeniedState`
fallback, so no query mounts for a session that would be refused. `fulfillment:read` is held by
admin, operator and viewer and never by `packer`, and must stay identical to the `@Roles` lists
on `FulfillmentWorkController`'s GET routes and `GET /users/packers` (the roster the board names
packers with). `scripts/check-bench-write-roles.mjs` compares the permission against the UNION of
roles across the controller's routes and against `GET /users/packers` alone; it cannot see a single
GET narrowed back to admin + operator (the list route would keep `viewer` in the union), so the
per-route lists are pinned by `fulfillment-work.controller.spec.ts`. The API matches:
`GET /fulfillment/works`, `GET /fulfillment/works/:workId` and its `/shipments` are
`@Roles('admin', 'operator', 'viewer')`, while `POST .../actions/:action` and
`PATCH .../assignment` stay `@Roles('admin', 'operator')`. Every write control (assign/move,
self-serve toggle, actions, drag-and-drop) stays behind `useWriteAccess('orders:write')`, so a
regular viewer sees none and the public-demo viewer keeps the locked-but-visible rendering. The
one disclosure a viewer gains is `GET /users/packers`: each active packer's id and username, so
assignments render as names. The board asks for `active=true`, a server-resolved alias for "every
status outside the domain's terminal set", so closed and cancelled work never reaches its lanes
without this app mirroring the status vocabulary.

**A bench-only session never renders the app shell (#3096, F-9).**
`resolveSessionSurface` (`shared/auth/session-surface.ts`) derives "bench-only" from
`permissions[]` — `bench:write` without `orders:read` — never from the role name, and
`AuthenticatedAppLayout` redirects such a session to `/bench` BEFORE its loading branch
(which already renders `AppShell`). `/bench` sits outside that layout, so one check
closes every core and plugin route. `GuestLayout` sends a signed-in bench-only session
to `/bench` and everyone else to their `?next=` deep link, sanitised by
`shared/lib/resolve-next-path.ts`. `role.types.spec.ts` pins that exactly one role
matches the predicate.

**A 403 is a role fact, not an outage (#3096).** `QueryErrorState` (`shared/ui`) picks
`AccessDeniedState` for a 403 (`isAccessDeniedError`, which excludes the demo-consent
403 that has its own redirect), `EmptyState` for a 404 when the caller supplies copy,
and `ErrorState` with a Retry for anything else — so no 403 offers a Retry that cannot
succeed. The fulfilment pages, the Analytics coverage card and `/users` use it; the
remaining `ErrorState` call sites migrate to it as they are touched.

**Cross-feature consumption example (#2150):** `invoicing` type-imports `OrderRecord` from the `orders` feature's public barrel (`import type { OrderRecord } from '../../orders';`) in `order-invoice-panel.tsx` and `sales-document-block-copy.ts`, and `shipments` imports `ordersQueryKeys` the same way in `use-notify-dispatched-mutation.ts`. `orders` is now the most cross-imported feature barrel in the app — five call sites (Orders, Shipments, Invoices, Products, Customers) render its `OrderIdentityCell` — so the slug was added to both `no-restricted-imports` pattern groups (`features/**` and `plugins/**`) in `.eslintrc.js`, for every canonical subdirectory (`orders/api`, `orders/hooks`, `orders/components`, `orders/lib`, `orders/types`).

**Cross-feature consumption example (#2761):** `orders` imports `resolveSalesDocumentReasonCopy` and the `SalesDocumentReasonTone` type from the `sales-documents` feature's public barrel (`import { resolveSalesDocumentReasonCopy } from '../../sales-documents';` in `sales-document-cell-state.ts`) to resolve the orders-list sales-document cell's persisted block/unresolved reason into operator copy, reusing the same reason vocabulary the settings-page routing rules render. The `sales-documents` slug is now registered in both `no-restricted-imports` pattern groups for every canonical subdirectory — it was a pre-existing omission (every other cross-imported feature was already enumerated), newly load-bearing once this consumer appeared.

## Routing Conventions

Routing uses explicit React Router definitions under `src/app/routes`. Avoid file-system routing for FE-001 so the first app stays predictable and easy to refactor inside the monorepo.

Initial route set:

- `/`
- `/connections`
- `/connections/new`
- `/connections/:connectionId`
- `/integrations/allegro/connect/callback`
- `/settings`

Each route should have:

- a route module in `src/app/routes`
- a page component in `src/pages/<domain>`
- feature-level data hooks and UI under `src/features/<domain>`

Page-bearing route modules use React Router's `lazy` field so each page becomes its own bundle chunk (#606):

```ts
export const startIndexRoute: RouteObject = {
  index: true,
  lazy: async () => {
    const { StartPage } = await import('../../pages/start/start-page');
    return { Component: StartPage };
  },
};
```

Exceptions kept intentionally eager:

- `loginRoute` — first paint for unauthenticated cold visits; a lazy chunk there adds a blank-screen window for the most-common first impression.
- `prompt-templates-legacy-redirects.route.tsx` — inline `<Navigate>` element, no page module to defer.

A parameterized test at `apps/web/src/app/routes/route-lazy.test.ts` asserts the exact lazy-route count; bump `EXPECTED_LAZY_ROUTE_COUNT` when intentionally adding or removing a lazy route.

### First paint (#4029)

A screen never shows a loader for a check that takes a moment: the session-check placeholders (`.guest-layout--pending`, `.shell--pending`) stay invisible for 400 ms and only then fade in, so a quick check shows the plain page background. The page that follows fades in once (`.shell--app`, `.login-stage`, 320 ms, no delay of its own). Nothing waits on purpose. A new top-level layout's loading branch takes the `--pending` class.

Every page lets its content rise in: each block of the page (the outermost `.page-section`'s children) and each card of a KPI row (`.status-strip`, `.ds-grid`) rises 8 px while it fades in, 50 ms after the one before. `AppShell` re-keys its content per route (`key={location.pathname}`), so each page plays it once when it mounts, while a filter or search-param change does not. Any container can take `.reveal-stagger` to give its children the same reveal. CSS only, transform and opacity, nothing left behind when it ends, off under reduced motion.

### A new release while a tab is open (#4466)

`apps/web/src/app/new-version/` owns this. Every build has an id (`BUILD_ID`, from `VITE_BUILD_ID`, the git commit, or the build time) and publishes it as `/version.json`. An open tab compares the two every five minutes while it is visible and on return (at most once per 30 seconds), and shows a bar at the next quiet moment.

The answer lives in a module store (`published-build.ts`, read with `useSyncExternalStore`), not in TanStack Query: `main.tsx` asks for a check from its `vite:preloadError` handler, outside React and its query client.

- **Only navigation may reload by itself.** `reload-on-stale-build.ts` reloads once when the chunk of the page being opened is gone. A chunk imported by a page already on screen never reloads: the operator may be in the middle of a parcel or a form.
- **A form that would lose work registers a `beforeunload` listener.** That is the whole contract: the bar asks those listeners whether anything is unsaved, so a form needs no other wiring. While the bar is shown the listeners run on every click and input, so a listener must only answer that question: no flushing, no requests. Check this before adding an SDK that listens to `beforeunload`.
- **A page that fails is replaced inside the shell** by `PageLoadError`, the `errorElement` of the pathless route in `root.route.tsx`. Keep new routes under it.
- **Anything sticky or viewport-high inside `.shell-content` must read `--shell-topbar-height`.** It includes the bar while the bar is shown.

### Breadcrumb metadata on routes (#610)

Each authenticated route module declares its breadcrumb metadata inline via `route.handle` using the `RouteCrumbHandle` shape from `apps/web/src/app/nav-registry.types.ts`:

```ts
import type { RouteCrumbHandle } from '../nav-registry.types';

export const ordersRoute: RouteObject = {
  path: 'orders',
  children: [
    {
      index: true,
      handle: { crumb: { group: 'Operations', title: 'Orders' } } satisfies RouteCrumbHandle,
      lazy: async () => {
        const { OrdersListPage } = await import('../../pages/orders/orders-list-page');
        return { Component: OrdersListPage };
      },
    },
    // … sibling children with their own handles
  ],
};
```

The shell resolves the active crumb by calling `useMatches()` and walking the match chain deepest-first via `resolveCrumbFromMatches` (in `apps/web/src/app/breadcrumbs.ts`). The first match carrying a crumb-shaped handle wins; if no match in the chain carries one, the shell falls back to `{ group: 'OpenLinker', title: '' }`.

**Rules**:

- Leaf routes (including index children like `startIndexRoute`) own their crumb metadata. Parent shells with no semantic title carry no handle — `useMatches()`'s deepest-first walk picks the right one.
- Guest routes (`loginRoute`, `forgotPasswordRoute`, `resetPasswordRoute`) render outside `AppShell` and have no `handle.crumb`. They are excluded from the route-handle contract test.
- Marketplace-specific breadcrumbs (e.g. `Connect Allegro`, `Connect PrestaShop`) ship with the plugin route module — never with the host shell.
- A parameterized contract test at `apps/web/src/app/routes/route-handle.test.ts` asserts every authenticated leaf route declares a crumb. Same enforcement shape as `route-lazy.test.ts`.

Plugins contribute breadcrumbs the same way: a plugin route module's `RouteObject` carries its own `handle.crumb`. See [Platform Plugins](#platform-plugins-plugins) for the `OpenLinkerPlugin.build.routes` contribution shape and the optional `requiresRole` gate available on `NavContribution`.

## API Client Conventions

The frontend consumes the Nest REST API exposed by `apps/api`.

Rules:

- Use a single `createApiClient()` entrypoint configured from environment and session state.
- Split resource access into thin modules such as `connections.api.ts`, `adapters.api.ts`, `allegro.api.ts`, and `sync.api.ts`.
- Normalize HTTP, validation, and network failures into a shared `ApiError`.
- Use TanStack Query for server-state reads and writes.
- Do not call `fetch()` directly from pages or presentational components.

The first version should use hand-written request and response types for the endpoints the UI actually needs. Swagger-based generation can be evaluated later once the contract is stable enough to support it.

Contract strategy:

- start with hand-written feature contracts for early slices
- evaluate generated types once the API surface stabilizes
- do not mix generated and hand-written types for the same endpoint group
- keep transport types close to the API layer and map them to UI-friendly view models inside features when needed

## State Management

OpenLinker should avoid a catch-all frontend store. State must live in the narrowest layer that naturally owns it.

State ownership rules:

- server state: TanStack Query
- URL state: route params and search params
- form state: React Hook Form
- session state: `SessionProvider`
- local UI state: component-local `useState` or `useReducer`
- locale: `LocaleProvider` (persisted in `localStorage`; not session state)

Locale passes the global-store test without a store: it is client-owned, app-wide, must survive route changes and is kept out of the URL on purpose. It is a single scalar context, like the theme, so it needs no general-purpose store. The "must not assume localStorage" rule below is about the session and does not apply to it.

The pack bench keeps the choices of the station itself in `localStorage`, under `ol.bench.*`: printing and sound settings, the folded queue, and the sales space the bench is narrowed to (`ol.bench.salesSpace`). The last one is a filter, and every other sales space filter (orders, products, returns, the connection archive) is URL state. The bench is the exception on purpose: the choice belongs to the station, has to outlive a reload, the idle lock and a change of shift, and nobody opens a bench from a shared link.

### Server State

Use TanStack Query for all API-backed data:

- connection lists and detail views
- adapter discovery
- sync job status
- validation results
- future user/session profile reads

Rules:

- query hooks live under `features/<domain>/hooks`
- query keys live beside feature API modules
- pages do not call the API directly
- mutations invalidate or update the Query cache
- do not copy Query data into local component state or Context unless there is a very specific reason

### Paginated Totals As A Second Stage (#2950)

Some list totals are expensive. A paged read stops after its `LIMIT`; the `COUNT` beside it cannot stop at all, so under a filter no plain index serves it scans the table however small the page is — measured at 142 ms of a 149 ms `/orders` request against a million rows (#2843). `docs/engineering-standards.md` § When A Paginated Total Is Expensive is the backend half: which filters cost this, and how the read is split.

**The convention: render the rows from the paged query, and render the total as a second stage.** `usePaginatedTotal` (`shared/hooks/use-paginated-total.ts`) with `<ListPagination>` (`shared/ui/list-pagination.tsx`) is that mechanism; a new list adopts it rather than reinventing it, because four things have to be right or the change is a regression.

- **Debounce the total's own key.** A total re-fetched on every keystroke turns one slow page into a request storm against the most expensive query in the system. The first mount is not debounced — there is nothing to settle, and making the operator wait for the initial count would be worse than the problem.
- **Cancel the in-flight request when the filter changes again**, and never render a superseded answer. A slow earlier response arriving after a fast later one shows a total belonging to a filter the operator has already left, which is worse than a missing number because it looks authoritative. Keying the query on the filters is what makes that unrepresentable — a late answer lands in a different cache entry. **`placeholderData: keepPreviousData` is the one thing you must not add here**: it is precisely the mechanism that surfaces the previous filter's total. It is right for the ROWS and wrong for the number beside them.
- **Delay the loader by ~150–200 ms** (the hook uses 175). At small row counts the total returns in about 11 ms, and a spinner that appears and vanishes inside that window is a flicker — worse than no state change at all. This is what keeps the change invisible on an install that never had the problem. Arm the delay on the fetch alone, never on the debounce, or a keystroke burst produces the very flash the delay exists to prevent.
- **`20+`, never skeleton rows.** The rows are already on screen and only a number is missing; a skeleton claims content is missing and makes the page read as slower than it is. `inferTotalFromPage` goes further: a page that came back SHORT already carries its own exact total, so most small installs never request the count at all.

**If your rows query keeps a placeholder, do not infer from it.** `placeholderData: keepPreviousData` is right for a table that should not blank on a filter change, and it means `query.data` is the PREVIOUS filter's page during every transition. `offset + rowCount` from that page states the old filter's size as the new one's - authoritatively, and while the correct answer may already be cached. Pass `query.isPlaceholderData` and skip the inference when it is true, as `useListingsTotal` does. The same precondition rules out inferring from a page whose rows the caller filters client-side.

**`idle` and `unavailable` are different, and a surface must render them differently.** Both keep the placeholder, but only `unavailable` means the count was asked for and failed - and that has to reach the operator in visible, machine-readable text. A `title` alone is not reliably announced, never appears on touch, and needs a hover-and-wait on desktop; leaving the distinction there makes it a comment rather than a behaviour.

**Pagination degrades per affordance, not as a block.** Disabling the whole pager until the total lands throws away most of the benefit:

| Control | Needs the total |
|---|---|
| Previous | no — `offset > 0` is enough |
| Next | no — a full page means more may follow |
| "of 1,234" | yes — shows the `N+` placeholder until then |
| Page numbers, jump-to-last | yes — **not rendered by any list today**; a list that grows them must gate them on `total !== null`, NOT on this component being present |

That table is `<ListPagination>`'s own, restated here rather than paraphrased —
an earlier draft of this section listed "page numbers already reached" as
*available*, which is the opposite of what the component says and describes a
control that does not exist. The component's docblock is the source; keep the
two identical or delete one of them.

**A failed count leaves the placeholder, and never renders `0`.** Absence and "none matched" are different claims, and only one of them is safe to make from a failed read — the same principle `docs/architecture-overview.md` records for the returns surfaces, which catch to empty and never render a positive claim from an absent value. The hook keeps `idle` (not asked for yet) distinct from `unavailable` (asked, and failed) for the same reason: only one of those may tell an operator the count could not be loaded.

### URL State

Use the URL for state that should be linkable, shareable, restorable, or browser-navigation-friendly:

- filters
- sort order
- pagination
- selected tab
- view mode

Examples:

- `/connections?platformType=allegro`
- `/connections?status=active&page=2`

### Form State

Use React Hook Form and Zod for draft and edit flows:

- create connection
- edit connection
- OAuth setup forms
- future settings screens

Rules:

- draft values stay inside the form
- submissions go through feature mutations
- server-side validation remains the source of truth
- server validation errors should be mapped back to fields where practical

`FormField` has two modes, chosen by its children:

- **One control element** - cloned with `id`, `aria-describedby` and `aria-invalid`
  automatically; the control must forward them to its native element.
- **Anything else** (a fragment, an array, several controls on one row, a conditional that
  can be `null`) - rendered as-is and nothing is cloned. The one control that owns the
  label and error must spread `useFormFieldControl()` itself. Call the hook in a **child**
  component: called in the parent that renders `<FormField>`, it reads the context above
  itself and silently returns `{}`. In dev, a multi-child field with an `error` whose
  children never called the hook logs a `console.warn`.

### Local UI State

Use local component state for short-lived interaction state:

- modal open or closed
- row expansion
- selected item inside one page
- inline edit mode
- wizard step inside one composed flow

### Global Store Policy

Do not introduce a general-purpose global store for FE-001.

A global client store is only justified when all of the following are true:

- the state is client-owned, not API-owned
- it must be shared across distant branches of the app
- it must survive route transitions
- it does not belong naturally in the URL
- it is not session state and not just form draft state

Until those conditions are met, prefer Query, URL, form state, or local component state instead.

## Saved list views (#4241)

Named, restorable arrangements of a list page: filter query and sort. Feature: `features/saved-views` (public barrel `index.ts`); backend in `libs/core/src/saved-views` and `apps/api/src/saved-views` (see `docs/architecture-overview.md` § 32). Design of record: `docs/plans/mockups/saved-views/`.

### State ownership

| State | Owner |
|---|---|
| The list as it is now (filters, sort, view id) | the URL |
| Named views (personal, shared, per-user default) | TanStack Query (`/saved-views`) |
| Pinned tabs, and column drafts of a list with built-in views only | `localStorage` (`ol.saved-views.pinned.<pageKey>`, `ol.saved-views.<pageKey>.draft.v1`), every access guarded |
| The column layout (which fields show, in which columns, in what order) | `localStorage`, per person, list and view (`ol.saved-views.layout.<userId>.<pageKey>.<viewId>`), every access guarded |
| Search text, page, density, theme | never part of a view and never stored with one |

**A view carries filters and sort; its columns are only a suggestion (#4557).** The stored definition still has `columns` and `parts`, but they are fixed when the view is created and nothing in the UI edits them afterwards: the Columns panel changes the person's own layout, which overrides the view's suggestion for that person only. A shared view therefore cannot push a column layout onto anyone, and the save dialog says so instead of counting columns. Choosing the suggested layout again clears the personal one, so it follows the view once more.

System views are code (the registry), never rows. A view applies by writing its query into the address, so a link always reproduces what is on screen. A deep link (a view param or any filter) wins over the default view; the default chain (own default, workspace default, first built-in view) applies only to a bare address.

### How a page adopts it

1. Declare a `ListRegistry<Row>` in `features/<feature>/lib/<feature>.list-config.ts`: `pageKey`, the `locked` identity column, `columns` (with `parts` for stacked cells), `filters`, `sorts`, `defaultSort`, `systemViews`. A registry whose cells close over query data must be built in `useMemo` keyed on that data: the engine memoizes on registry identity.
2. Call `useListView({ registry, pageTitle, counts })` and render what it returns: `viewsBar`, `editedBar`, `repairBanner`, the columns panel props and dialogs, with `toColumns()` feeding `DataTable`.
3. Add the page to `SAVED_VIEW_PAGES` in `apps/api/src/saved-views/saved-view-page-keys.ts`, with its existing list-query DTO.
4. Copy lives in the `saved-views` i18n namespace; per-page labels (column, sort and system view names) in the page's own namespace.

Registry options that matter: `customViews: false` keeps built-in views only (Customers, Sales documents, Sync jobs, Webhook deliveries: no save, no per-view menu); `nonViewParams` / `extraNonViewParams` name params that are never part of a view (search, paging, page-specific modes); `sortCodec` keeps a page's existing sort spelling (Orders keeps `sort=total&dir=asc`; the default is `sort=key:dir`); `storedQuery` encodes and decodes the filter query for storage; `viewParam` renames the param carrying the applied view id when the page's own `view` param is taken (Listings uses `savedView`).

### Rules

- **A stored query is validated by the page's list DTO**, so its keys must be names that DTO accepts. When a page's URL params differ from the DTO's (Orders: `invoicing=blocked` vs `salesDocumentBlocked=true`), supply a `storedQuery` codec. The server refuses unknown keys by name rather than storing them.
- The server strips `search`, `offset`, `cursor`, `limit` and `withTotal` from every stored query, and the client treats them as non-view params. Search is free text (often an email or a name) and a shared view would show it to every role.
- Selection is cleared when the view changes: the rows underneath are different.
- Column and part ids in a stored view that the registry no longer knows are reconciled on load and reported by the repair banner; they are never refused on write.
- Orders adopts views behind `VITE_OL_ORDERS_SAVED_VIEWS_ENABLED` (build-time, on by default, only the literal `false` turns it off, restoring the health tabs and column presets). The legacy `ol.orders-list.visible-columns.v1` key is read once into the draft and removed. A "Late to ship" system view was deliberately not shipped: it needs a relative date, which a stored query cannot express.
- Not done: views for `failed-orders` and `dispatch-risk`; the Orders export dialog still reads the old column-preset endpoints.

## Auth And Session

The backend does not yet expose a production-ready user session flow, so the frontend must define an abstraction without coupling the app to a premature implementation.

Baseline design:

- `SessionProvider` exposes session state and auth actions to the app
- `SessionAdapter` hides storage and transport details
- `NoopSessionAdapter` is the initial implementation for anonymous or mock mode
- `JwtBearerSessionAdapter` is the planned future implementation once API auth is active

FE-001 must not assume localStorage, cookies, or a BFF. Persistence decisions stay behind the session adapter boundary.

Session scope:

- current auth status
- current user/session data
- session refresh and clear actions
- auth header injection source for the API client

The session layer must not become a general app store.

### Preferred Evolution Path

The preferred future direction is:

1. secure HttpOnly cookie session if the backend supports it cleanly
2. refresh cookie plus in-memory access token if needed
3. browser-stored bearer token only if backend constraints require it

This means FE-001 intentionally preserves the adapter boundary while avoiding an early commitment to localStorage or sessionStorage.

### Access Control And UI Visibility

The session's `permissions[]` array (derived backend-side from `ROLE_PERMISSIONS`, `libs/core/src/users/domain/types/role.types.ts`) is the authorization input the frontend reads **wherever a permission exists to read**. `session.user.role` is typed `string` and must never be compared inline — a typo type-checks and silently evaluates false. Backend endpoint authorization is a **separate** axis (`@Roles(...)` guards); a permission drives UI visibility only, and some permissions exist for exactly that purpose (`shipments:write` is documented display-only, #1826).

Four primitives cover every case, chosen by **what** is being gated, plus one role helper for the case the fifth row names:

| Gating | Primitive | Behaviour for a session lacking it |
|---|---|---|
| Content — a banner, panel, section, table column, tooltip copy | `AccessGate` (`shared/ui/access-gate.tsx`) | renders `fallback`, or nothing when omitted |
| A write affordance — button, checkbox, form, menu item | `useWriteAccess` (`shared/auth/use-permission.ts`) + `ReadOnlyLock` (`shared/ui/read-only-lock.tsx`) | in demo mode: rendered **disabled** with a tooltip; otherwise hidden |
| Anything that is not a subtree — a query's `enabled:`, a computed `disabled`, derived copy | `usePermission` (`shared/auth/use-permission.ts`) | plain `false` |
| A nav entry whose audience has **no permission to gate on** | `LiveNavItem.requiresRole` (`app/nav-registry.types.ts`), applied by `isNavItemVisible` | the item is hidden — from the sidebar *and* ⌘K, which read the same function |
| A control whose endpoint's `@Roles(...)` is strictly narrower than any permission that implies it (e.g. an admin-only route under `orders:write`) | `useIsAdmin` (`shared/auth/use-permission.ts`), **paired with** the permission, never replacing it | plain `false`, including while the session hydrates — render the affordance or nothing, never a denial |

**Cost price edit is a second, deliberate exception to row two (#3588, G11-B).** Outside demo mode, row two hides a write affordance from a session that lacks the permission. The variant cost control does not: an operator or a viewer must see that a cost exists and that only an admin can change it, because margin shows them the figure either way and a missing control would read as a missing feature. So the "Edit cost" button is rendered disabled with the visible reason "Only an admin can change cost prices." (`variant-cost-readonly-reason`) and gated on `products:write`. In demo mode the same button is wrapped in `ReadOnlyLock` and shows the demo tooltip instead of that sentence. Do not copy this to other affordances: the default stays hidden.

**The fourth row is the exception the first sentence now allows for, and it is narrow.** `packer` (ADR-071/#2413) holds an intentionally EMPTY `ROLE_PERMISSIONS` grant — its access is enforced route-by-route by `@Roles(...)` and nothing else — so there is no permission in existence that "a packer may open the pack bench" could be expressed as. `requiresPermission` is still the default and still correct everywhere a permission exists; reach for `requiresRole` only when none does.

It does not breach the never-compare-inline rule, and the reason is worth stating because the rule's stated hazard is precisely what the typing removes: the role is declared as `readonly Role[]` **data** on the nav registry and compared in exactly one function, so a typo is a compile error rather than a silently-false expression. A hand-rolled `session.user.role === 'packer'` at a call site remains banned. Note also that this gate is one-directional — it hides an affordance and grants nothing; the API refuses the request either way.

Two related gates are deliberately narrower than they look, and the type now says so (#3107 review): `LiveNavGroup.requiresRole` and `NavContribution.requiresRole` are typed `GroupRoleGate = 'admin'`, not `Role`, because both consumers test equality against `'admin'` alone. Typed as the full union they let a declaration type-check and then show the group or contribution to **everyone** — the same defect as a mistyped role, failing in the worse direction.

**Exception to the second row: the stock panel's "Adjust stock" (#3569, decision G-2).** A session without `inventory:write` sees the button *disabled* with the hint "Only admins and operators can adjust stock." and a view-only notice, in every mode, not hidden. The reason is the product intent recorded in the M25 mockup and the issue's acceptance criteria: stock is readable by admin, operator and viewer (`stock-view` and `/inventory/movements` are `@Roles('admin', 'operator', 'viewer')`, not `@AnyRole()`), and a viewer has to be able to see that stock can be corrected and by whom, rather than conclude the capability does not exist. It is a per-surface decision, not a new default: the stock panel gates with `usePermission` (a plain boolean) instead of `useWriteAccess`, and any other write control keeps the hide-when-missing behaviour. A role without `inventory:read` (a `packer`) is a different case: the panel gates its stock-view query on that permission, renders the master stock the page already holds with an access notice instead of "available to promise is unknown" plus Retry (a retry never fixes a role), and the stock history and `/inventory/movements` say the same with `AccessGate` / `AccessDeniedState`; the sidebar entry is hidden for those roles.

**Demo mode inverts the policy between the first two rows, deliberately.** A public-demo viewer is *shown* write controls, disabled, because the point of the demo is to advertise that the capability exists (#1615). Informational content is the opposite: an explanation addressed to someone who cannot act is noise at best and misleading at worst — the MCP capabilities hint told a demo viewer to reconnect an agent it could not have, over a toggle it could not operate (#1993). So `AccessGate` does not read demo mode at all, and must not grow a prop to do so; a call site that wants the disabled-but-visible treatment is gating an affordance and belongs in row two.

Not reading demo mode is also what keeps `AccessGate` in `shared/`: `useDemoMode` lives in `features/system`, and `shared` may not import `features` (see § Dependency Rules). `useWriteAccess` takes `demoMode` as an argument for the same reason.

`AccessGate` owns the session-hydration window centrally. While `isReady` is false, `permissions` is still `[]`, so a naive gate would flash the denied branch and then reveal the content; the component renders **neither** branch until the session resolves, because "not known yet" is not "denied". Call sites do not repeat that check — it was previously spelled at only 2 of 13 identity call sites, which is precisely why it belongs inside the primitive.

There is no `useAccess` hook: it would return the same boolean as `usePermission`. One primitive per shape, no overlapping surface.

## Environment Variables

Frontend environment variables are public build-time inputs. Only `VITE_*` variables may be consumed by browser code.

Initial variables:

- `VITE_API_BASE_URL`
- `VITE_APP_ENV`
- `VITE_DEFAULT_UI_LOCALE` - the language a session opens in when the operator has not chosen one and the browser asks for no language the app ships (`pl` or `en`; a blank or unsupported value counts as unset, which means `en`; see § Internationalization). Available from #3856.
- `VITE_I18N_HIGHLIGHT_MISSING` - `true` turns on the development-only missing-translation inspector (see § Internationalization, Guardrails). Default `false`; it has no effect in a production build. Available from #4017.

Rules:

- keep secrets and credential references out of frontend env files
- use `apps/web/.env.example` to document required variables
- keep local overrides in `.env.local`
- prefer explicit API base URLs over implicit same-origin coupling for the initial baseline

## Runtime Configuration

Vite environment variables are injected at build time, not runtime. Two settings
can also be given to a finished image when its container starts (#1497), because
one published image has to work at every installation's address:

| Container variable | Overrides |
|---|---|
| `OPENLINKER_API_BASE_URL` | `VITE_API_BASE_URL` |
| `OPENLINKER_DEFAULT_UI_LOCALE` | `VITE_DEFAULT_UI_LOCALE` |

nginx answers `/config.js` with them, `index.html` loads that file before the
application, and `shared/config/env.ts` reads them through `runtimeSetting()`. An
empty value keeps the built-in one, so an image built per environment works as before.
The dev server and `vite preview` serve the empty `public/config.js` instead.

Read settings from `env`, never from `window.__OPENLINKER_CONFIG__` directly. Keep
this list short: everything in it is public, and everything else stays a build-time
`VITE_*` variable. Do not assume same-origin API hosting.

## Design tokens (`shared/theme/tokens.ts`)

The frontend ships a typed catalog of every public design token at `apps/web/src/shared/theme/tokens.ts` (#611). The catalog is the contract plugin authors and host code bind against for TS-side discovery and typed inline styles.

```ts
// apps/web/src/shared/theme/tokens.ts
export const tokens = {
  'bg-canvas': 'var(--bg-canvas)',
  'bg-shell': 'var(--bg-shell)',
  // ... ~98 entries (post #775 — accent group expanded with -active /
  // -soft-strong / -ring, shadow scale grew -lg, tracking-* added)
} as const satisfies Record<string, `var(--${string})`>;

export type TokenName = keyof typeof tokens;
```

**Consumption model**: component CSS keeps writing `var(--name)` directly against `apps/web/src/index.css`. `tokens.ts` does NOT replace that path and isn't loaded by the runtime CSS engine — it's for:

- Plugin authors who need a typed list of supported token names.
- Inline styles in TS (`style={{ background: tokens['bg-canvas'] }}` — rare but valid).
- Discoverability via autocomplete + go-to-definition.

**Drift guarantee**: `scripts/check-design-tokens.mjs` runs under `pnpm lint` (chained into `check:invariants`). It asserts every token in `tokens.ts` is declared in `index.css` — adding a catalog entry without a corresponding CSS declaration fails the build. The check is one-directional in v1 (catalog → CSS); orphaned `--*` declarations in CSS that aren't in the catalog are tolerated as potentially internal-only.

**Adding a token**: declare it in `index.css` first, then add an entry to `tokens.ts` matching the name verbatim, then re-run `pnpm lint` to confirm the drift check passes. **Removing a token**: drop both sides in the same PR.

**Structural guarantee (#2674)**: the token check reads `index.css` by regex and says nothing about whether the file is *well-formed*, so a second guard covers that — `scripts/check-css-structure.mjs`, also chained into `check:invariants`, parses every stylesheet in the repo and fails on an unclosed block, a stray `}`, an unclosed comment or an unterminated string, reporting `file:line:column`. It exists because a merge resolution once dropped a closing brace in `index.css` and the result passed lint, type-check, 4142 web tests and 130 integration suites: under CSS nesting a missing `}` does not error, it silently re-scopes every following rule as a descendant, so the styles are still present in the file and simply never apply. Class-presence assertions cannot catch that — the class still appears.

## Shared UI catalog (`@openlinker/ui`)

The shared components live in their own workspace package, `libs/ui` (`@openlinker/ui`, #4436), so other projects and the claude.ai design project use the same components the app does. Its barrel, `libs/ui/src/index.ts`, is the public catalog (#611): anything re-exported there is part of the contract plugin authors and host code can compose against; anything not in it is internal.

- **Consumed from source.** `apps/web` depends on it as `workspace:*` and its `exports` point at `src`, so there is no build step in development. `pnpm --filter @openlinker/ui build` emits `dist` with `.d.ts` for tooling that needs it (design-sync).
- **`apps/web/src/shared/ui/index.ts` stays** and re-exports the package plus the components that are app-specific (access gate, read-only lock, query error state, environment and demo banners, toast provider, file upload, category pickers). App code keeps importing from `shared/ui`.
- **Text comes from the host.** Components never read a translation catalog. Content arrives as `children` or props; a component's own mechanics text (a dialog's "Close", pagination's "Next") comes from `UiLabelsProvider`, which `LocaleProvider` fills from the app's `ui` namespace. `default-ui-labels.test.ts` keeps the package's English defaults equal to `locales/en/ui.json`.
- **CSS ships with the component** and ranks under the app through cascade layers; see `libs/ui/DESIGN.md`.
- **Design book:** `pnpm --filter @openlinker/ui storybook` (stories next to each component).

**v1 scope** is narrow (~30 primitives covering the cockpit vocabulary documented in `docs/frontend-ui-style-guide.md` § Core Component Patterns). Adding a primitive is a one-line edit — keep the list scannable and add only what real consumers need.

Components that wrap headless libraries (Radix, TanStack) sit on the same footing as native-HTML wrappers — the wrapper is the public surface, the underlying library is an implementation detail.

**Live reference**: navigate to `/dev/ui` in a running app (admin tree, hidden from nav) for the brandbook + primitives gallery + composed patterns. Source under `apps/web/src/pages/dev-ui/`. The standalone HTML mockup at `docs/plans/ui-overhaul-mockup.html` is the offline reference.

### Test-introspection `data-testid` prop (the `Combobox` convention)

A shared primitive that renders as the ROOT of a spec-addressable unit (a notice, a badge, a control) may accept an optional `'data-testid'?: string` prop, forwarded onto the same element a test needs to name — never onto an internal wrapper `<div>`/`<span>`, since that changes how the primitive lays out inside its parent's flex/grid context. `Combobox` established the shape; `Alert` and `StatusBadge` adopted it together in the same change (#3268 review, S3).

**Add it only when a real spec needs to name one instance among several of the same primitive on a page** — not defensively on every primitive up front. When adding it to a new primitive, update the running count in this paragraph in the same commit, so the next author has an accurate precedent count rather than a docblock that says "third" while a fourth already shipped:

Primitives carrying the prop today (in the order adopted): `Combobox`, `Alert`, `StatusBadge`.

## UX Mockups (`docs/plans/mockups/`)

A high-fidelity, interactive HTML mockup produced while designing a non-trivial feature (via the `artifact-design` skill or equivalent) **must be committed to the repo** under `docs/plans/mockups/{feature-name}.html`, not left as an ephemeral Claude Artifact link. The Artifact URL is for live iteration with the requester during design; the repo copy is the durable spec that implementation and E2E tasks reference for the life of the feature.

Rules:

- Use real design tokens (`apps/web/src/index.css` custom properties) and real component conventions (`docs/frontend-ui-style-guide.md`) so the mockup reads as "this app," not a generic prototype.
- Every distinct UI state the mockup demonstrates (a dialog, a panel state, a row status) gets a stable `data-state` (or equivalent) attribute value and a corresponding button in an in-page state switcher. Task descriptions and E2E specs reference these values by name — never by a free-text description of "the screen where X happens" — so there is exactly one unambiguous way to find the state.
- Backend and frontend implementation tickets for the feature must cite the specific mockup file path and `data-state` value(s) they implement, in their issue description.
- The final E2E task for the feature takes its comparison screenshots from the **repo-committed** mockup file (e.g. via a local static server or `file://`), never from the Artifact URL — the Artifact can be edited or expire independently of the repo, and a screenshot baseline must be reproducible from a clean checkout.
- Keep the mockup in sync with implementation decisions made after the mockup was drawn (a `/tech-review` finding, a scope cut); a stale mockup is worse than none, because it actively misleads. **This obligation is reviewer-enforced only** - nothing under `pnpm check:invariants` can observe whether a mockup still matches shipped UI, unlike the repo's `check-*-mirror.mjs` contracts. So an implementing PR for a feature that has a committed mockup must either touch the mockup file, or say in its description why the mockup is still accurate without a change; a reviewer treats a PR that does neither as incomplete.

**Example**: `docs/plans/mockups/analytics-display-currency-picker.html` — the Analytics Settings + Data Coverage feature (display-currency picker, tax-rate confirmation, remediation panel).

## Internationalization (i18n)

*See [ADR-081](./architecture/adrs/081-frontend-owned-ui-translation.md) for the decision rationale.*

> This section describes the target state of the #3855-#3859 stack. The hooks, the provider, the `locale` prop and `VITE_DEFAULT_UI_LOCALE` exist from #3856; the formatters from #3857; the language switch and translated primitives from #3858; the lint and copy checks from #3859. Merge the stack as one unit.

The app ships English and Polish. A session opens in the browser's language when the app ships it, and in English otherwise (#3890). Every user-facing word is owned by the frontend; the API never sends translated text. Everything lives behind `apps/web/src/shared/i18n/`, the only import path a component uses.

`LocaleProvider` is mounted once, at the app root in `app/providers/app-providers.tsx`. Tests pin it with `<LocaleProvider locale="en">`.

### Copy files

User-facing text lives in JSON (ADR-081). The application core keeps one file per language and **namespace**, `apps/web/src/locales/<lang>/<namespace>.json`, named after the feature folder (`orders`, `returns`; `ui` for the shared primitives, `format` for the formatters). `locales/en/index.ts` lists every core namespace and is where the `Messages` type comes from:

```jsonc
// apps/web/src/locales/en/orders.json
{
  "header": {
    "needsAttention": { "one": "{n} order needs attention", "other": "{n} orders need attention" },
    "title": "Orders"
  }
}
```

```jsonc
// apps/web/src/locales/pl/orders.json
{
  "header": {
    "needsAttention": {
      "few": "{n} zamówienia wymagają uwagi",
      "many": "{n} zamówień wymaga uwagi",
      "one": "{n} zamówienie wymaga uwagi",
      "other": "{n} zamówienia wymaga uwagi"
    },
    "title": "Zamówienia"
  }
}
```

A new namespace is a new `en/<namespace>.json` plus one line in `locales/en/index.ts`; its Polish file is `pl/<namespace>.json` plus one line in `locales/pl/index.check.ts`. `scripts/check-locales.mjs` fails when a file and its index disagree. Polish files load lazily, one chunk per namespace.

A component reads one namespace, typed from its English file:

```tsx
const copy = useMessages('orders');
<h1>{copy.header.title}</h1>
```

Placement:

- **One namespace per feature folder**, sectioned by component: `orders.header.title`, `orders.filters.status.label`. Pages read their feature's namespace.
- **Shared namespaces**: `ui` for the shared primitives and the rest of `shared/` (`ui.common` holds the few words every feature may use), `format` for the formatters, `app` for the shell (`app/`: sidebar, topbar, layouts, command palette, breadcrumbs). `app.sections` and `app.pages` name the app's sections and pages once; the sidebar and the breadcrumbs both read them.
- **Text held in module-level data** (a nav registry, a route `handle`, a constant passed around as a tooltip) stores a **key** or is a **function**, never the string: a module is evaluated once, so a string would stay in the language it first loaded in. `BASE_NAV_GROUPS` stores `section` / `page` keys and a route crumb `{ group, page }`, resolved at render; `demoReadOnlyActionMessage()` reads its namespace when called. A plugin crumb with no core page passes `title` until its own extraction issue.
- **No reaching into another namespace.** "Cancel" in orders and "Cancel" in returns are two keys; only `ui.common` is shared. Removing a feature removes one block.
- **Plugins** keep their own namespace in their own folder, `plugins/<id>/locales/en.json` and `pl.json`, named after the plugin id, and register it with `definePluginMessages`, which returns the plugin's typed hook. Reference the result from the plugin's `messages` slot in `definePlugin` so the namespace is registered at module load, before the first language load:

  ```ts
  // plugins/allegro/messages.ts
  import { definePluginMessages } from '../../shared/i18n';
  import en from './locales/en.json';

  export const allegroMessages = definePluginMessages('allegro', {
    messages: en,
    loaders: { pl: () => import('./locales/pl.json').then((m) => m.default) },
  });
  export const useAllegroMessages = allegroMessages.useMessages;
  ```

- **Keys are sorted** at every level. `pnpm i18n:sort` sorts every file in place and `scripts/check-locales.mjs` fails on an unsorted one, so parallel PRs add keys in different places instead of all at the end of a namespace.
- **Character budgets** for keys in tight spots live in `locales/limits.json` as `"<namespace>:<key.path>": <max>` (a plugin: its own `locales/limits.json` as `"<key.path>": <max>`).
- Copy not migrated yet still sits in English-only `*.copy.ts` / `-copy.ts` modules in the feature folders; each extraction PR moves its feature's modules into the namespace. `scripts/check-ui-vocabulary.mjs` scans those modules and every English translation file. The vocabulary check reads English only: the Polish counterparts of the banned words are listed in [i18n-glossary.md](./i18n-glossary.md) for review.

Each namespace has exactly one home. The registry refuses a second registration of the same name, so a plugin can never replace a core namespace, and nothing is looked up across files: the only fallback is within a namespace, from the active language to English for that key only. An empty string counts as a gap. `locales/pl/index.check.ts` makes `tsc` reject a Polish shape English lacks (a key English does not have, a string where English has a section or the reverse; a plural missing `few` / `many` is not caught, because the type is partial); a plugin's Polish is checked by `scripts/check-locales.mjs` instead. A missing Polish key is not an error anywhere: it shows the English text, and `check-locales` lists it as a warning (#3891).

English ships in the main bundle. Every other language is a dynamic import: `main.tsx` loads the opening language before the first paint, and `setLocale` loads a new language before it switches, so the screen never shows a blank or a raw key.

An object whose keys are exactly `one` and `other` is read as a plural, so never name a section that way. Plural forms put the count in `{n}`; every language keeps that token.

### Hooks and helpers

| Export | Returns | Used for |
|---|---|---|
| `useLocale()` | `locale`, `setLocale`, `locales`, `bcp47` | the language switch, `<html lang>`, anything that needs the language |
| `useMessages(namespace)` | one core namespace for the active language, typed from `locales/en/<namespace>.json`, English fallback per key | every component that renders text |
| `getMessages(namespace)` / `messagesIn(namespace, locale)` | the same outside React, for the active / a given language | zod schemas, formatters, module-level label maps |
| `definePluginMessages(id, options)` | `{ useMessages, getMessages }` typed from the plugin's own file | a plugin's own namespace |
| `loadMessages(locale)` | a promise that resolves once every namespace has the language | `main.tsx`; the provider calls it on a switch |
| `usePlural()` | `plural(n, forms)` on `Intl.PluralRules` | counts |
| `useFormat()` | `number`, `percent`, `money`, `date`, `time`, `dateTime`, `relativeTime`, `duration`, `list`, `country` | every number, amount and date shown to an operator |
| `renderRich(text, parts, params?)` | React nodes | a link or bold word inside a translated sentence; pass `{name}` values as `params` so a tag inside server text stays text |
| `getLocale()` | the active locale outside React | the API client's `Accept-Language` header |
| `useActiveLocale()` / `getBcp47Locale()` | the active locale / its BCP-47 tag, without requiring a provider | read-only consumers such as shared primitives and formatters |
| `LocaleKeyed` | wrapper | remounts the routed tree on a language change so module-level text refreshes; mounted in `app-providers.tsx` |
| `useNumberFormat()` | a `NumberFormat` | legacy shim like `t()`; new code uses `useFormat()` |
| `LanguageSwitch` (in `shared/ui`) | component | the switch in the sidebar footer and on signed-out pages |

The switch itself is `LanguageSwitch` in `shared/ui` (it animates with Motion, so the headless-library policy puts it there), mounted in the sidebar footer and in the signed-out layouts. Shared primitives read their default labels from the `ui` namespace; outside a `LocaleProvider` the read-only hooks fall back to English instead of throwing.

Plugin authors pin a language with `SupportedLocale` and never build a `LocaleContextValue` by hand. Interpolation uses `{name}` placeholders. A plural or a date is never built by string concatenation.

The pre-existing `useTranslation()` / `t(key, fallback)` seam (#612) was removed in #3891, together with the `catalog` prop of `LocaleProvider`.

### Choosing the language

1. `?lang=pl|en` on any URL - switches and saves, then the parameter is removed from the address bar so a reload cannot overwrite a later choice (support, screenshots, Playwright). In a development build `?lang=xx` turns on the pseudo-language for the session (see Guardrails).
2. `localStorage` - the operator's last choice.
3. The browser - the first entry of `navigator.languages` (or `navigator.language` when the list is empty) that the app ships, matched on the primary subtag, so `pl-PL` is `pl` and `en-GB` is `en`. A language the app does not ship (`de`) is skipped, not taken as an answer. The detected language is never stored: only the switch stores, so a changed browser language shows on the next session (#3890).
4. `VITE_DEFAULT_UI_LOCALE` - the deployment default, read in `shared/config/env.ts`, used only when the browser asks for no shipped language. Build-time, like every `VITE_*` variable. Unset, blank or a language the app does not support all fall through to the same last resort, `en`. A mistyped value therefore never silently picks the other language.

The whole order is one pure function, `resolveLocale` in `shared/i18n/resolve-locale.ts`, which takes the browser's languages as an input so it is testable without a DOM.

There is no locale prefix in the URL: this is a signed-in app with no SEO need, and a link shared between colleagues must open in each reader's own language. A later step stores the choice on the user profile.

### Server text

An API error carries a stable `code` (and `params`, `fields`, `providerMessage`) next to an English `message` that exists only for developers and logs (#3860 to #3865). The frontend never renders that `message`: every failed request reaches the operator through `describeApiError(error, '<namespace>')` (`shared/api/describe-api-error.ts`, #3862, #3867), which picks the sentence in the active language:

1. the feature's own `apiErrors.<CODE>` in its namespace, when a screen needs to say something more specific;
2. the shared `errors.codes.<CODE>` (`locales/<lang>/errors.json`, one entry per code the API sends);
3. the copy for the status family (`errors.status.*`: 404, 409, 5xx, network, timeout, ...) when the code is unknown or absent.

It is never blank, so a caller passes no fallback string. A provider refusal (`PROVIDER_REJECTED`) shows a translated prefix plus the provider's own words verbatim, and in a development build an untranslated code reads `[untranslated:<CODE>] <message>`. Branch on `error.code` (or a typed reader over it), never on the message text. A form maps a 400's `fields` with `applyFieldErrors`.

Stored or returned reasons carry a code beside their English sentence (#3866), and the frontend phrases the code:

- a dead-lettered webhook delivery: `dlqCode` beside `dlqReason` (`webhook-deliveries.dlqCodes.<code>`);
- a sales-document block: `salesDocumentBlockParams` (counts, ids, the routed connection's state, the missing tax-rate counts) beside `salesDocumentBlockDetail`, phrased by `describeSalesDocumentBlockDetail` (`orders.salesDocumentBlockDetail`);
- an operational setting: the reason for each ceiling is the frontend's own copy per setting (`settings.operationalSettingsPage.boundReasons`), and a refused write names `params.rule` and `params.limit`;
- a connection test: `outcome` beside `message` (`connections.testOutcome.<outcome>`, through `describeConnectionTestFailure`).

The English sentence stays in the API for developers and logs. The frontend shows it only when there is no code (a row written before the code existed, a line-total mismatch, `sync_jobs.lastError`) or after the translated sentence, through `ui.apiError.technicalDetailsWith` (`Technical details (not translated): {details}`); a provider's own words the error carries only in `message` are shown the same way. A successful connection test shows no message, since its title already says it passed. The frontend copies of the code lists are held identical to core by `scripts/check-stored-reason-code-mirror.mjs`, which also fails on a code with no English copy.

**Guard:** two `no-restricted-syntax` selectors (`API_ERROR_MESSAGE_SYNTAX` in `.eslintrc.js`) fail on `x.error.message` and on `error.message` / `fooError.message` in `app`, `features`, `pages`, `plugins` and `shared/ui`, outside tests. Form field errors (`fieldState.error.message`) and copy objects (`copy.error.message`) are not matched. Any other legitimate read (a non-API error, a value written to `details`) carries an `eslint-disable-next-line no-restricted-syntax -- <reason>`. `scripts/check-i18n-lint-rule.mjs` resolves the real config for a `.ts` and a `.tsx` in each covered folder and runs fixtures through it, so a later override that replaces `no-restricted-syntax` cannot silence the guard while `pnpm lint` stays green.

### Product rules for copy

- Brand and platform names are not translated (OpenLinker, Allegro, Erli, InPost, Paczkomat, ...).
- English copy uses British spelling ("fulfilment"); identifiers in code keep "fulfillment". Existing US spellings in copy ("Fulfillment routing") are converted when an extraction PR moves that string into a copy file, not in a separate sweep.
- A plain hyphen, never an em dash.
- Copy speaks to operators: no class names, env var names, capability names or roadmap wording.
- Copy addressed to a Polish provider (for example the InPost webhook e-mail template) is bilingual, Polish first, whatever the UI language.
- The KSeF statement (oświadczenie) stays Polish in both languages; it is a legal text.
- Polish terms follow [docs/i18n-glossary.md](./i18n-glossary.md).

### A gap falls back to English

Polish is complete, but completeness is a warning, not a gate: the fallback is per key and never blank, so a new key without a translation shows its English text until someone translates it.

### Tests

Unit tests and Playwright run in English. `src/test/setup.ts` resets the active language to English and clears the stored choice before every test, the vitest config pins `VITE_DEFAULT_UI_LOCALE=en`, happy-dom reports `en-US` as the browser language (a test about detection stubs `navigator.languages` itself), the shared render helper pins `<LocaleProvider locale="en">`, and the e2e fixture stores `en` when nothing is stored yet. The existing text queries keep working whatever the deployment default becomes; Polish gets its own targeted tests.

### Guardrails

- **`scripts/check-locales.mjs`** (in `pnpm check:invariants`) finds every namespace - the top-level keys of `locales/<lang>.json` and every `plugins/<id>/locales/<lang>.json` - and checks each translation against English. It fails on a key English lacks (Polish-only plural `few` / `many` excepted), a placeholder set that differs from English (`few` / `many` compare against `other`), a budget from `limits.json` exceeded in any language, a budget naming a key English does not have, an em dash, an unsorted file, a value that is not a string or an object, a translation file without its English file, or a language not in `LANGUAGES`. It warns when Polish is more than 1.6x and 15+ characters longer than English, when a key's name appears in no source file (a heuristic for an unused key, so a warning only), and for every English key a translation lacks, core and plugins alike, an empty string counting as missing (#3891). None of the warnings changes the exit code. It fails when it finds fewer core namespaces than it expects, so a scan that finds nothing never reads as clean.
  - `node scripts/check-locales.mjs --self-check` runs first in `check:invariants` and proves every rule above fires on a fixture.
  - It also checks that the e2e fixture pins the same `localStorage` key the app reads.
  - **Sorting:** `pnpm i18n:sort` (`--fix`) rewrites every unsorted file in place.
  - **Coverage report (not a gate):** `pnpm i18n:report` (`--report`) prints, for every namespace, how many English keys each other language has translated, most missing first, then a `TOTAL` line per language; add `--missing` to list the missing key paths. A plural counts as one key (translated when its `other` form is non-empty), Polish-only `few` / `many` are never extra keys, and an empty string counts as missing. It always exits 0.
- **`scripts/check-ui-vocabulary.mjs`** reads every `.copy.ts` / `-copy.ts` file under `features/*` and every English translation file (`locales/en/*.json` and `plugins/<id>/locales/en.json`, with a floor). Its banned words are English; the Polish counterparts live in the glossary for review.
- **Budgets**: a key that sits in a tight spot (button, nav item, chip, table header) gets a character budget in `limits.json`.
- **No hardcoded text**: `i18next/no-literal-string` in `.eslintrc.js` fails on JSX text outside copy files, and three `no-restricted-syntax` selectors cover the shapes it skips in JSX children: `{'text'}`, a ternary label and a template literal. It covers every `.tsx` under `app`, `features`, `pages`, `plugins` and `shared` (#3891); only tests, copy files and the developer-only `pages/dev-ui` route are excluded. `scripts/check-i18n-lint-rule.mjs` pins both lists (`EXPECTED_SCOPE`, `EXPECTED_EXCLUDED`) and proves the rule is on in each top-level folder, so narrowing either means editing the script in the same PR.
  - **Known gap:** text in an attribute (`aria-label`, `title`, `placeholder`) or in a variable outside JSX is not caught; review covers it until the extraction PRs move it. A `jsx-only` mode was tried and rejected for now because it also flags every `tone="ghost"`-style prop (53 hits in `shared/ui` alone).
  - **Escape hatch:** a brand name, unit or mixed-case code that trips the rule either goes in the namespace with identical `en` and `pl` values, or gets `// eslint-disable-next-line i18next/no-literal-string -- <reason>` (`eslint-comments/require-description` already demands the reason).
  - `scripts/check-i18n-lint-rule.mjs` resolves the real config for a real `shared/ui` file and fails if the rule is off there or on for tests and copy files, if any `files` glob matches nothing, or if the sentence, `{'text'}`, ternary and template fixtures stop being reported. A typo in `files`, an empty glob or a later override can each silence the rule while `pnpm lint` stays green.
- **Pseudo-language**: in a development build, `?lang=xx` renders English accented, bracketed and about 40% longer, and marks `<html data-pseudo-locale="true">`. It lasts for the browser session until a real language is picked. Plain English on that screen is a string that was never extracted; a broken layout is one that Polish will break too.
- **Missing-translation inspector** (#4017): in a development build with `VITE_I18N_HIGHLIGHT_MISSING=true` and a language other than English active, every text that fell back to English is marked on the real screen. Element text gets a wavy underline (CSS Custom Highlight API; boxes from `Range.getClientRects()` where the API is missing or the text is inside an SVG chart), a fallback placeholder a wavy `::placeholder`, and an element whose `title`, `aria-label`, `aria-description`, `alt`, `value` or `<select>` option fell back a dashed outline with a badge naming the attribute. Hover or focus shows the namespace, key path, text and kind (missing key, empty string, missing plural form). A panel in the bottom corner lists every fallback key read on the current screen, including ones that never reach the DOM (document title, `confirm`, file names, charts), marked "read but not on screen"; a row scrolls to the text, "Copy list" copies `namespace.keyPath` lines, and the list resets on a route change unless "Keep across routes" is ticked.
  - **How:** `mergeOverEnglish` takes an optional tagger; `src/shared/i18n/missing-inspector/` wraps each fallback in zero-width markers carrying a registry id, and a proxy over each merged tree records every marked string that is read. Markers sit outside `{placeholder}` and `<tag>` syntax, so `interpolate`, `usePlural` and `renderRich` are unaffected, and copying text strips them.
  - **Caveat:** while it is on, a marked string is not equal to its English text, so logic that compares, sorts or URL-encodes copy can behave differently. It is a viewing aid; turn it off to test behaviour. A text counts as read when code takes it from the copy tree, so spreading a section (`{ ...copy.header }`), `Object.entries` or `JSON.stringify` marks every key in it as read, and those keys can appear as "read but not on screen" without being used. English and `?lang=xx` are never marked, and tests run in English.
  - **Never shipped:** `main.tsx` loads it with a dynamic `import()` behind `import.meta.env.DEV`. `pnpm --filter @openlinker/web check:i18n-inspector-build` builds with the variable set and fails if the inspector's sentinel string is in the output. It runs in CI, in the `Test (web)` job, and is not part of `pnpm lint` / `check:invariants` because it needs a full `vite build`; run it by hand after changing how `main.tsx` loads the inspector or after adding an import of anything under `missing-inspector/`.
- **Overflow pass**: `pnpm --filter @openlinker/e2e exec playwright test --project=setup --project=i18n` opens the daily screens in English, then in `pl` and `xx`, and fails when a button, header, badge or chip that fits in English no longer fits its text. It first proves it can catch a deliberately overflowing button. Run it against a local stack before merging a translation batch.

### Adding another language

Every translation lives in a namespace: one `apps/web/src/locales/<lang>/<namespace>.json` per core namespace, plus one `plugins/<id>/locales/<lang>.json` per plugin that has copy. `scripts/check-locales.mjs` finds them the same way. The engine is deliberately written for exactly the two shipped languages (ADR-081), so a new language is first a small engine change, then the translations. The steps below use French (`fr`) as the worked example.

**Part A - the engine (once, in this order)**

1. `apps/web/src/shared/i18n/i18n.types.ts`: add the code to `LocaleCodeValues`. Its order is the order the switch lists languages in, and `SupportedLocale` follows from it, so the compiler now points at every place that still has to learn the language.
2. `apps/web/src/shared/i18n/copy.types.ts`: add a shape type for the language, deep-partial the way `PolishCopy` is (a missing key falls back to English and is reported, never a type error), with a plural type that matches its CLDR plural categories (French: `one`, `many`, `other`; look the language up in the [CLDR plural rules chart](https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html)), and extend `PluralForms` if a category is new. Keep the `IsPlural` convention in mind: an object whose keys are exactly `one` and `other` is read as a plural, so never name a section that way.
3. An `apps/web/src/locales/fr/` folder and `fr/index.check.ts` beside `pl/index.check.ts`, so `tsc` checks the shape of every `fr/<namespace>.json` you add.
4. `apps/web/src/shared/i18n/messages.ts`: give every core namespace a loader for the language (the `import.meta.glob` of `pl/*.json` is the template). A plugin adds its own loader to its `definePluginMessages` call.
5. `apps/web/src/shared/i18n/locale.ts`: map the code to its BCP 47 tag in `getBcp47Locale` (for example `fr` to `fr-FR`). The formatters, `Accept-Language` and `<html lang>` all read it.
6. `apps/web/src/shared/i18n/zod-locale.ts`: choose `z.locales.fr()` for the new code in `applyZodLocale`, so Zod's default messages follow the language.
7. `apps/web/src/features/language/hooks/use-language-options.ts`: add the language's native name ("Français") to `LANGUAGE_DETAILS`; `LANGUAGE_OPTIONS` is derived from `LocaleCodeValues`, and the `Record` makes a missing entry a compile error. Add its flag SVG to the `switch` in `libs/ui/src/components/language-flag/language-flag.tsx`.
8. `scripts/check-locales.mjs`: add the code to `LANGUAGES` (this is also what makes the report list it) and teach the placeholder comparison its plural categories (`PLURAL_KEYS`, `englishCounterpart`). Extend the `--self-check` cases to cover them.
9. `docs/i18n-glossary.md`: add a column (or a sibling table) with the language's term for every row, and its writing rules (formality, imperative or not).
10. ADR-081: record the decision to add the language, one line in a new amendment section.

**Part B - the translations**

11. Translate namespace by namespace into `fr/<namespace>.json` files (start with `format`, which holds the formatters' units and relative-time words) and into each plugin's `fr.json`, using the glossary. English stays the fallback per key, so this can land feature by feature.
12. Translate until `pnpm check:invariants` prints no `is not translated` warning for the language (step 8 is what makes it report the gaps, core and plugins alike); `pnpm i18n:report --missing` lists the same gaps per namespace. The shape stays deep-partial, as Polish does (#3891), so a gap is never a build failure.

Tests keep running in English (pinned in `src/test/setup.ts` and the Vitest config), so add only targeted tests for the new language, for example its plural forms and the `locale.ts` mapping. `src/test/setup.ts` loads every language once before the tests run; add the new code there.

To see where each language stands, run `pnpm i18n:report` (add `--missing` to list the missing key paths): it prints, per namespace, how many English keys the language has translated, most missing first, plus a `TOTAL` line, and it picks the new language up as soon as step 8 is done.

## Release center and the settings page template (planned, epic #4131)

*See [ADR-086](./architecture/adrs/086-release-center.md). Described as designed; not shipped yet.*

- **Settings page template** (`shared/ui/settings-page-template.tsx`): one layout for every settings view - eyebrow, title, description, a sticky "On this page" contents, a single card of sections and actions at the bottom; the page title condenses into the sticky contents once the big title scrolls away. It must not import `features` or `pages`, uses tokens only, and respects `prefers-reduced-motion`. Wizards (they have a stepper) and the Mappings page (its own tabbed layout) are deliberately outside it.
- **Plugin `sectionTitle`**: the plugin section contract gains an optional, already-resolved `sectionTitle` (from the plugin's own i18n namespace). A plugin without it appears in the contents as one "Platform settings" entry; a slot that renders nothing is left out. The change is additive. It lives on `PlatformContribution.sectionTitle` (`shared/plugins/plugin.types.ts`); set it as a getter so it follows the operator's language. `EditConnectionForm` wraps the plugin slots (structured section, master-catalog picker, extra section) in one contents entry and drops the entry when the slots rendered nothing; host sections carry fixed titles from `connections.editConnectionForm.sections`.
- **`features/release-center`** owns the dialog (Radix `Dialog`), the bell and panel, the guided tour and the step catalog. `ShellTopbar` takes an `alerts` prop: `AppShell` passes the bell, the pack bench layout passes `null`, so a packer never sees it. The provider mounts inside `AuthenticatedAppLayout` after the password-change and consent redirects.
- **Step completion is observed** through the `MutationCache` by the `mutationKey` of `useUpdateConnectionMutation`; `features/connections` must not import the release center.
- **Guides and notifications.** A feature that wants to tell the operator something imports only `publishNotification` / `registerNotificationRule` from `features/release-center` and never the bell; a guide is a `release-showcases.ts` entry. Notification links must be real routes (checked by `pnpm check:release-center-catalog`). Message content is browser-local per user (ADR-086 amendment); read, archived and deleted are release-state user rows.
- **No browser storage** for release-center state, except the content of message notifications in `lib/notification-store.ts` (ADR-086 amendment) (ESLint `no-restricted-properties` on `localStorage` and `sessionStorage`, plus a test). State comes from `GET /release-state`; a 404 or 500 is treated as "disabled".
- **Registered viewer exceptions to the hide-write-affordance rule (§ Access Control And UI Visibility):** the read-only banner on settings pages ("You have read-only access. An administrator saves changes.", fields disabled) and the "Needs an administrator" chip on a step. A viewer is shown what exists and who can change it, as with the cost-price and stock-adjust exceptions above.

## Components And Pages

Component conventions:

- page components own route composition and layout only
- feature components may depend on feature hooks and feature types
- shared components must not import feature modules
- keep reusable primitives in `shared/ui`
- colocate feature-only components with their feature

Naming conventions:

- components: `kebab-case.tsx` — the named export stays `PascalCase` (e.g. `shared/ui/kpi-card.tsx` exports `KpiCard`). This matches every existing primitive in `apps/web/src/shared/ui/` and `apps/web/src/features/*/components/`. Where a component needs multiple related files (Zod schema, types, test), they share the same kebab-case stem.
- hooks: `use-*.ts`
- route modules: `*.route.tsx`
- tests: `*.test.tsx`

### Order detail tabs (#4378)

The order page has four tabs: `overview`, `shipping` (shown as "Wysyłka i dokumenty", the label and the sales document side by side), `returns` and `history` (notes above the timeline, a closed "Dane techniczne" section at the bottom). The selected tab is the `?tab=` search param. The id `shipping` is kept from the old Shipping tab so `retryShipmentId` links keep working. Ids that existed before the four-tab layout resolve through `LEGACY_TAB_ALIAS` in `features/orders/lib/order-detail-tabs.ts` (`documents` to `shipping`, `packing` to `overview`, `notes` and `technical` to `history`), and the old anchors map through the same file (`#shipment` and `#invoicing` to `shipping`, `#packing` and `#hold` to `overview`, `#order-notes` and `#order-raw-snapshot` to `history`). Add a new alias there rather than breaking a bookmark. Tabs carry an attention dot and no counts.

### Unified publish flow (#1828)

Publishing a product to a channel is a **single operator intent** with one entry
point. The Listings page exposes one **"Publish products"** action (the former
separate "Create offer" + "Publish to shop" CTAs are folded together); the
Products page per-row **"+ Publish"** CTA and bulk **"Publish products / Publish
to {name}"** CTA share the same flow.

- **Eligibility is capability-driven, never `platformType`.** `selectPublishDestinations`
  (`features/listings/lib/publish-destinations.ts`, re-exported from the
  `features/listings` barrel) classifies every active connection as a
  `'marketplace'` (advertises the `OfferCreator` sub-capability, via
  `supportedCapabilities`) or a `'shop'` (has **enabled** `ProductPublisher`,
  via `enabledCapabilities`). It returns `null` for connections that are
  neither.
- **The destination rail groups by kind** (Marketplaces / Online shops) with a
  capability-driven hint (`PUBLISH_DESTINATION_KIND_HINT`), single-select. A sole
  eligible destination auto-resolves. Both pickers render the shared
  `PublishDestinationRail` (`features/listings/components`), which owns the
  WAI-ARIA radiogroup keyboard contract - a single tab stop via roving
  `tabindex` plus Arrow / Home / End to move-and-select (mirroring the
  `SegmentedControl` primitive) - so the markup and its a11y live in one place.
- **Continue dispatches to one route for both kinds (#1829).** Marketplace AND
  shop both navigate to the bulk-create wizard route
  (`/listings/bulk-create/wizard?productIds=…&variantIds=…&connectionId=…`,
  destination-agnostic). Product + variant context is carried through the URL
  identically - a whole-product pick contributes no `variantIds` (the wizard
  seeds all variants), a variant-subset pick contributes its explicit ids.

**Capability-branched bulk wizard (#1829).** `BulkWizard`
(`features/listings/components/bulk/bulk-wizard.tsx`) resolves the destination's
kind from the selected connection via `publishDestinationKind` (capability, never
`platformType`) and branches its step model + submit:

| Destination | Capability | Steps | Config section | Submit |
|---|---|---|---|---|
| Marketplace | `OfferCreator` | Config → Resolve → Review → Confirm | per-platform `bulkOfferConfigSection` (Allegro/Erli) | `useBulkSubmitMutation` → `POST /listings/bulk-create` |
| Online shop | `ProductPublisher` | Config → Review | shared visibility + pricing/stock policy (no category/EAN resolve) | `useBulkShopPublishMutation` → `POST /listings/bulk-shop-publish` |

  `BulkConfigStep` reports the live-selected connection up via `onConnectionChange`
  so the stepper branches before Proceed; it skips the per-platform section (and
  its Proceed gate) for shops. `BulkShopReviewStep` reviews the included variants,
  computes each one's stock (master availability + the batch stock policy) and
  price (variant master price + the batch pricing policy), and submits one item
  per included variant; on success it swaps to `ShopPublishTracker`.
- **`ShopPublishLauncher` disposition.** The launcher is no longer wired to any
  publish CTA - the unified picker + wizard cover the create path end-to-end. It
  and the WooCommerce single-publish wizard are retained (unreferenced by the
  pages).

**Two-axis edit modal: destination kind × variant shape (#1830).** `BulkEditModal`
(`features/listings/components/bulk/bulk-edit-modal.tsx`) is one component that
serves both destination kinds via a `destinationKind: 'marketplace' | 'shop'`
prop, resolved by the caller from `publishDestinationKind(connection)` (capability,
never `platformType`) - never inferred inside the modal itself. Both branches
share the same shell: the two-pane layout (rail = Base + per-variant scopes with
inherit/override semantics) for a multi-variant product, a flat form with no rail
for a simple/single-variant product, and the discard-guard dialog wrapper.

- **Marketplace branch** (`BulkEditModalForm`, unchanged since #1741): category
  tree + parameter schema, EAN self-link, product-card link, grouping-determining
  params locked to base, per-plugin platform sections.
- **Shop branch** (`BulkShopEditModalForm`, #1830): category placement lives in
  the top crumb bar (mounts `ShopCategoryPickerModal`, gated on the connection's
  `ShopCategoryBrowser` sub-capability) rather than a mid-form field; structured
  attributes are collected via `ShopAttributePicker` (gated on `ShopAttributeReader`);
  content (title/description/images), visibility, and price/stock round out the
  base scope. No category-parameter schema, no EAN self-link - a shop product has
  neither. The variant scope keeps the marketplace precedent of no standalone
  "distinguishing" field (the scope heading already names the variant) and makes
  every override-eligible base field (description, price) overridable per variant;
  parent-only fields (title, category, images, attributes) stay base-only, mirroring
  which fields are genuinely shared across a shop's simple-product siblings.
  Per-product content/category/parameter overrides are carried on
  `BulkOfferOverrides` (`destinationCategoryIds` addition, #1830) and threaded by
  `buildBulkShopPublishItems` (`bulk-shop-review-step.tsx`) onto each item's
  `content` / `destinationCategoryIds` / `parameters` - the FE consumer of the
  #1831 per-item transport. Two adds of the same global-attribute id from
  `ShopAttributePicker` (e.g. Color=Red then Color=Blue) are merged by
  `mergeShopParameter` (union term values/ids, last-wins on `section`) rather
  than appended as duplicate `parameters` entries, so WooCommerce never receives
  two `attributes[]` rows for one attribute id. The AI-description toggle for
  shops is a separate follow-up (#1840) - the shop editor's `SuggestionDialog`
  wiring exists but no shop-specific toggle is added here.
### Mapping configuration pairing (#1784)

The order Mapping Configuration page (`connection-mappings-page.tsx`) configures a **source -> destination connection pair**, not a single connection. The pair is **config-stamped**, mirroring the backend `MappingOptionsController.resolvePartnerConnectionId`: a marketplace connection carries a single `config.masterCatalogConnectionId` pointing at its master shop. `useMappingPairing(connectionId)` resolves this into one of `ready | no-catalogue | pick-source | no-source | unsupported | loading | error` and the page renders the pairing route strip (`MappingPairingBar`) plus the resolved-label copy from it. Because a marketplace has at most one master, opening from a source is always unambiguous; the only genuine choice is opening from a shop with several paired marketplaces, which surfaces a source picker and **navigates** to the chosen marketplace's own mappings page (URL state, keeping mapping data keyed to the marketplace connection).

A source in "No catalog" mode (`config.catalogueMode: 'none'`, #4280) with no master resolves to `no-catalogue` (#4575). The page opens the tabs keyed by the order source (Fulfilment, Delivery on documents, Gifts on documents). The tabs that map onto a catalogue (`CATALOGUE_TABS`) show disabled, with a note that links to the connection's catalog setting. A deep link to a catalogue tab falls back to Fulfilment.

An `error` carries a `reason`. `read-failed` is a failed connection read, shown through `describeApiError`. `not-linked` and `catalog-missing` are refusals of the pairing rule, shown with the page's own copy.

Which platform pairs may be mapped is a **front-end-only allowlist** (`features/mappings/supported-source-platforms.ts`, `SUPPORTED_SOURCE_PLATFORMS = ['allegro', 'erli']`). This is deliberate: the mapping API stays open on capability so an operator can add mappings for an unlisted pair via the API in an emergency (as done for presta -> erli). Do not promote it to a server-side guard without an explicit decision.

A carrier account (`ShippingProviderManager` enabled) is never paired with a marketplace, so it resolves to `no-source`. For it the page shows no pairing strip and no "no marketplace is paired" copy: only `CarrierMappingsNotice`, which points to the sales channels where its delivery methods are assigned (#4580).

### UI Library Policy

No **styled** external UI library (no shadcn/ui, MUI, Mantine, Chakra, Ant Design). Visual opinions are ours — every pixel is vanilla CSS against the tokens in `apps/web/src/index.css`.

**Headless** libraries are permitted when they contribute only behavior and accessibility — never visuals — and are always wrapped by a project primitive in `shared/ui/`:

| Library | Purpose | Wrapped as |
|---|---|---|
| `@tanstack/react-table` | sorting / filtering / column model for `DataTable` | `shared/ui/data-table.tsx` |
| `@tanstack/react-virtual` | row virtualization for long lists (Jobs & Logs) | used inside `DataTable` |
| `@radix-ui/react-dialog` | focus trap + a11y for modals | `shared/ui/dialog.tsx` |
| `@radix-ui/react-dropdown-menu` | menu keyboard behavior | `shared/ui/dropdown-menu.tsx` |
| `@radix-ui/react-select` | custom-styled select with keyboard/screen-reader parity | `shared/ui/select.tsx` |
| `@radix-ui/react-tabs` | tab keyboard/roving-tabindex semantics | `shared/ui/tabs.tsx` |
| `@radix-ui/react-tooltip` | hover + focus tooltip with delay group | `shared/ui/tooltip.tsx` |
| `@radix-ui/react-popover` | popover positioning + dismissal | `shared/ui/popover.tsx` |
| `@radix-ui/react-toast` | toast queue + swipe-to-dismiss | `shared/ui/toast-provider.tsx` |
| `cmdk` | headless command-menu (keyboard nav, filtering, composable groups) | `shared/ui/command-palette.tsx` |
| `@tiptap/*` | headless rich-text editing (ProseMirror schema + commands, zero visuals, no shipped CSS) | `shared/ui/rich-text-editor.tsx` |
| `dompurify` | HTML sanitization before render | `shared/ui/rich-text-view.tsx` |
| `motion` | animation (spring transitions, presence, reduced-motion support) | `shared/ui/language-switch.tsx`, app-wide settings in `shared/ui/motion-provider.tsx` |

Rules:

- A headless library may only be imported from the wrapping primitive in `shared/ui/` — never from a page or feature module directly.
- The wrapper is responsible for all CSS. No library-shipped CSS gets imported.
- When a native HTML element covers the use case (`<dialog>`, `<select>`, `<details>`), prefer it over a Radix wrapper.

**Rich text (ADR-046).** Tiptap ships no stylesheet, so the wrapper owns every pixel as usual. One mechanic is worth knowing: `prosemirror-view` ships an optional `style/prosemirror.css` which is **not** auto-injected - it only logs a console warning when `white-space` is unset. It is deliberately NOT imported; its handful of functional declarations are transcribed into `index.css` and its one cosmetic `outline` uses `var(--accent-primary)`. The editor's allowed formatting is not a frontend decision: it is derived from the destination's declared `DescriptionFormat`, fetched per connection, so adding a control means a destination declared a tag rather than a designer picked one.

`shared/ui/rich-text-view.tsx` is the **only** sanctioned `dangerouslySetInnerHTML` in the app, enforced by a `no-restricted-syntax` selector in `.eslintrc.js` with that file as the sole override (`eslint-plugin-react` is not installed). Note the asymmetry with storage, which is deliberate: the inbound boundary (#2198) KEEPS `style` because stripping it would rewrite the operator's own catalogue, while the render pass drops it - arbitrary CSS in the admin page is a UI-redressing vector even where it cannot execute.

## Dependency Rules

Dependency direction must remain simple and enforceable:

- `app` may import `pages`, `features`, `plugins`, and `shared`
- `pages` may import `features` and `shared`
- `plugins` may import `pages`, `features`, `shared`, and type-only from `app/api/api-client` and `app/app-shell` (the public type seam — see [Plugins](#platform-plugins-plugins) for the unified `OpenLinkerPlugin` contract with `build` and `platform` sub-bags). Plugins must not import host internals — router, routes, layouts, hooks, providers, the API client provider hook.
- `features` may import `shared`
- `shared` must not import `features`, `pages`, or `plugins` — with one narrow exemption documented below

These boundaries are enforced by ESLint `no-restricted-imports` rules in `.eslintrc.js` — violations fail `pnpm lint`. Cross-feature and plugin → feature imports must additionally target the feature's public barrel — see [Feature Public Surface](#feature-public-surface) (#609). Raw `fetch()` calls are also blocked in `shared/`, `features/`, `pages/`, and `plugins/` via `no-restricted-globals` to ensure all HTTP calls go through shared API client modules.

> **Note:** Features may import `useApiClient` from `app/api/` — this is the designed dependency-injection boundary for API access. A future refactor may move the hook to `shared/`, but the current crossing is intentional and not restricted by lint.
>
> **Note (#608):** Features may also import an `app/plugin-bindings/` hook (today `useShopPublishWizard`) - same DI-boundary precedent. Features must NOT import `plugins/` directly; per-platform extension points go through the `app/`-tier hook that closes over the registry. The folder is named `plugin-bindings` (not `plugins`) so the `**/plugins/**` lint deny-glob can stay broad without carve-out exceptions.

> **Exemption — `shared/plugins/` (#578/#579):** The FE plugin contract in `shared/plugins/plugin.types.ts` is a feature-aware surface by design — plugins receive `Connection` and `UseFormReturn<EditConnectionFormValues>` shapes from the connections feature. To keep the contract fully typed without hoisting feature-private types into `shared/`, the ESLint rule allows `shared/plugins/**` to type-import `Connection` and `EditConnectionFormValues` (and nothing else) from `features/connections/`. Hoisting the types into a `shared/types/` boundary is the cleaner long-term move; it's deferred until a second consumer needs them.

Additional rules:

- pages compose features but should not contain raw transport logic
- feature modules may define feature-specific types, hooks, and view-model mapping
- shared modules must remain generic enough to be reused across features

## Platform Plugins (`plugins/`)

The in-tree plugins live in `apps/web/src/plugins/<name>/`. Each plugin is a single `OpenLinkerPlugin` object (#702) that contributes both build-time concerns and platform-side UI affordances through namespaced sub-bags:

```ts
interface OpenLinkerPlugin {
  id: string;                    // unique kebab-case key; required
  platformType?: string;         // present iff `platform` is set; runtime lookup key
  build?: BuildContribution;     // composed at module load
  platform?: PlatformContribution; // resolved at render time via React context
}
```

- **Build-time `build`** (#604/#605) — host composition: routes, nav contributions, typed API client namespaces, offer-creation wizard. Iterated by the router, `nav-registry.ts`, and `createApiClient` at boot. Both runtime composition AND TS declaration-merging require the plugin to be in the `plugins` array (its declare-module block enters the import graph through that reference).
- **Platform-side `platform`** (#578/#579) — per-platform UI affordances: setup card, callback-URL default, structured edit-form sections, extra sections, credentials panel, connection actions, content publish-error extractor. Resolved at render time via `usePlatform(platformType)` / `usePlatforms()` from `shared/plugins/`.

Both bags are exported from one barrel (`apps/web/src/plugins/index.ts`) as a single `plugins: readonly OpenLinkerPlugin[]` array. The runtime hooks see a flattened `Platform = { platformType } & PlatformContribution` view — call sites read `platform.displayName`, `platform.setupCard`, etc. directly without a `.platform.` chain.

A plugin author writes one file per plugin (`plugins/<name>/index.ts`) containing one `definePlugin({...})` call. Adding a new in-tree platform is a single edit point: drop a new directory under `plugins/` and append one entry to the `plugins` array.

`build.navItems` accepts an optional `requiresRole` typed `GroupRoleGate` (today: `'admin'` only, a single role) — admin-only contributions are filtered out for non-admin sessions, mirroring the declarative gate the in-tree `AI` group uses on `BASE_NAV_GROUPS` (#610). Item-level gating on the in-tree registry (`LiveNavItem.requiresRole`, `ItemRequiresRole`) is different: it takes a plural `readonly Role[]` (e.g. `['admin', 'operator', 'viewer']`), not a single role. Group-level and contribution-level gates stay the singular admin-only form. Authorization is still enforced backend-side; the gate only hides the nav affordance. Plugin route modules contribute breadcrumb metadata the same way host routes do — via `handle: { crumb: { group, title } } satisfies RouteCrumbHandle`. See [Breadcrumb metadata on routes](#breadcrumb-metadata-on-routes-610).

Literal-equality dispatch on `platformType` (`connection.platformType === 'allegro'`) is forbidden outside `plugins/<platformType>/` — use `usePlatform()`, `usePlatforms()`, or capability checks (`supportedCapabilities.includes('OfferManager')`) instead. The ESLint rule `no-restricted-syntax` enforces this. The same rule bans re-introduction of the old `WebPlugin` / `PlatformPlugin` / `IN_TREE_PLUGINS` identifiers (#702).

Provider **names** are held to the same boundary (#3272): `scripts/check-provider-name-boundary.mjs` (under `pnpm check:invariants`) fails the build when `eparagony`, `ksef`, `paragon` or `kasa` appears in operator-facing copy (JSX text, user-facing JSX attribute values `*-copy.ts` / `*.copy.ts` strings and translation file values) anywhere in `apps/web/src` outside `plugins/`; in `locales/pl.json` the ordinary Polish words `paragon` and `kasa` are allowed. Identifiers, comments and imports are deliberately unscanned, so a shared component may still explain in a docblock why it is neutral. Its exemption table is empty and must stay empty: an unavoidable hit means the surface is in the wrong folder (or the copy should be provider-neutral). Provider setup screens therefore live under `plugins/<name>/components/`. Hooks that call the API client stay in the feature that owns the neutral endpoint (e.g. `features/invoicing`) with a provider-neutral name, because plugins may not import `useApiClient` (see the plugin `no-restricted-imports` rule).

### `BuildContribution` slot reference

Every slot is optional.

| Slot | Type | Consumed by | Purpose |
|---|---|---|---|
| `routes` | `RouteObject[]` | `root.route.tsx` | React Router route objects appended to the root route's children. |
| `navItems` | `NavContribution[]` | `nav-registry.ts` | Sidebar nav items merged into existing nav groups by label. |
| `apiNamespaces` | `(request) => Partial<PluginApiNamespaces>` | `createApiClient` | Factory that produces typed API client namespaces. Plugins extend `PluginApiNamespaces` via TS declaration merging. |

### `PlatformContribution` slot reference

Every slot is optional. A plugin contributes only the affordances its platform actually needs; the consuming surface falls back to a generic rendering (or hides the affordance entirely) when the slot is absent.

| Slot | Type | Consumed by | Purpose |
|---|---|---|---|
| `displayName` | `string` | dropdowns, alerts | Human-readable label. Required. |
| `setupCard` | `PlatformSetupCard` | `PlatformPicker` (`features/connections`) | One card on `/connections/new`. Omit for advanced-only platforms. |
| `hideFromCreateConnection` | `boolean` | `PlatformPicker`, `CreateConnectionForm` (`features/connections`) | When true, the platform is omitted from the create-connection platform list and inline form because its connection is created by a dedicated flow, not by hand (#3457: the `openlinker` OMS connection, created by the onboarding wizard's Confirm step). Independent of `setupCard`; a platform with no `setupCard` is already absent from the picker, and this flag additionally keeps it out of the inline form's platform select. |
| `requiresExternalAuthRedirect` | `boolean` | `CreateConnectionForm` | When true, the inline create form swaps in an Alert linking to the guided wizard (today: Allegro OAuth). Named broadly so non-OAuth redirect flows can opt in. |
| `getCallbackUrlDefault` | `() => string \| undefined` | `EditConnectionForm` | Default for the OL callback URL field when the connection has none stored. Shoper, PrestaShop and Erli return `publicApiBaseUrl()` (`shared/config/public-api-base-url.ts`, i.e. `VITE_API_BASE_URL` without a trailing slash), never `window.location.origin`: on a split-origin deployment the page origin is the web app, which answers a webhook with 405. |
| `StructuredConfigSection` | `ComponentType<StructuredConfigSectionProps>` | `EditConnectionForm` | Platform-specific structured-config inputs (PS: shop URL / storefront / shop ID / OL callback / fallback carrier). When absent, the form falls back to raw JSON. |
| `connectionConfig` | `ConnectionConfigContribution` | `EditConnectionForm`, `mergeStructuredIntoConfig` | The non-render half of structured-config editing (#1330): Zod schema fragment merged into the edit-connection resolver, read-side hydration (`readConfigToForm`), and write-side partial-patch assembly (`applyToConfig`). Field names are declaration-merged into `PluginEditConnectionFields` (mirrors `PluginApiNamespaces`); `schemaShape` keys are compiler-constrained to those merged names, and cross-plugin field-name collisions throw at module load (`assertUniquePluginInvariants`) - prefix field names with the platform (e.g. `ksefEnvironment`). A platform whose `StructuredConfigSection` registers its own form fields must also contribute this bag (a synced field with neither a host merge clause nor a `schemaShape`-declared contribution entry is silently dropped; dev builds log a `console.warn` in both the missing-contribution and undeclared-field cases). KSeF is the first migrated platform; other platforms' inline fields in `edit-connection.schema.ts` migrate as follow-ups. |
| `ExtraConfigSection` | `ComponentType<ExtraConfigSectionProps>` | `EditConnectionForm` | Extra section below the structured/raw block (Allegro: GPSR seller defaults). |
| `CredentialsPanel` | `ComponentType<{ connection }>` | `EditConnectionForm` | Full credentials panel including the rotate-key UI shape that fits the platform's credential model. When absent, the form renders a read-only "Stored securely (managed by integration)" / "Environment variable" affordance. |
| `describeTestFailure` | `(failure: ConnectionTestFailure) => string \| null` | `ConnectionTestResultLine` | The platform's own sentence for a failed connection test, naming what to fix and where (InPost Von Halsky). `null` or absent: the host's sentence for the outcome, followed by the tester's English detail. |
| `ConnectionActions` | `ComponentType<{ connection }>` | `ConnectionActionsPanel` | Extra platform-specific actions on the connection-detail page (PS: "Configure webhooks"). |
| `supportsListingEdit` | `boolean` | `ListingDetailPage` | Gates the "Edit offer" button on the listing-detail page. |
| `pickupPointResolvesAsync` | `boolean` | `OrderShipmentPanel`, `GenerateLabelForm` | `true` when the platform's order pickup-point (locker) resolves asynchronously after the order is received — the buyer selects it on-platform and it arrives on a later poll. Drives the paczkomat-row caption ("buyer-selected via {displayName}" vs "operator-selected") and the pickup-point retry hint (#839 AC-3 / #893). |
| `extractContentPublishErrors` | `(err: unknown) => StructuredError[] \| null` | `extractPlatformErrors` | Optional platform-specific structured-error extractor for content-publish failures (#613). |
| `invoiceDetailSection` | `ComponentType<InvoiceDetailSectionProps>` | `OrderInvoicePanel`, `/invoices` rows, `InvoiceDetailPage` | Content-only per-provider regulatory region of an invoice (#1240). KSeF renders UPO + FA(3) + KSeF number; Subiekt renders read-only KSeF status + PDF. Host owns the card chrome + capability gate. Absent ⇒ no provider region renders. Mirrors the `bulkOfferRowSection` content-only precedent. |
| `invoiceCorrectionFlow` | `ComponentType<InvoiceCorrectionFlowProps>` | `OrderInvoicePanel`, `InvoiceDetailPage` | Content-only per-provider correction form (#1240, Wave C). KSeF emits a KOR linked to the original KSeF number; Subiekt issues a correcting document by adjusted quantity + price. Host owns the Dialog chrome. Absent ⇒ the correction affordance is hidden for that provider. |
| `shipmentDetailsSection` | `ComponentType<ShipmentDetailsSectionProps>` | `OrderShipmentPanel` (label card details) | Content-only carrier facts on the order page's label card (#4326): service, locker, COD, parcel as the carrier names them. The host owns the card and the "from {provider}" disclosure; the section never draws actions or restates the label's state. Absent => neutral facts only. |
| `receiptDetailsSection` | `ComponentType<ReceiptDetailsSectionProps>` | `SalesDocumentPanel` (registered receipt) | Content-only provider facts on a registered fiscal receipt (#4330): device, mode, document ids. Never says the buyer received the receipt. The bench's receipt body is the separate `benchReceiptSection`. |

Module-load validation in `apps/web/src/plugins/index.ts` rejects duplicate plugin `id`s and duplicate `platformType`s before any provider mounts. `PluginRegistryProvider` re-runs the same check at mount time as belt-and-suspenders for test fixtures.

## Label and sales document cards

A parcel's label and an order's sales document each have ONE card, shared by every surface that shows them (the pack bench and the order page). A third copy is the failure this section exists to prevent.

- **One resolver per card.** `resolveLabelCardState` (`features/shipments/lib`) and `resolveSalesDocumentCardState` (`features/sales-documents/lib`) are pure: a neutral input in, a state out. They return copy KEYS and decisions (stage, facts, callout, which actions exist), never strings and never i18n, so the bench and the order page cannot name one parcel or document in two states. An unrecognised status resolves to `unknown`, never to `none`: "no label" is a claim, and a status this build does not know is not evidence of one.
- **One adapter per surface.** Each surface maps ITS data into the neutral input (`features/bench/lib/to-*-card-input.ts` from the bench read, `features/orders/lib/to-*-card-input.ts` from `Shipment[]`, `InvoiceRecord` and `FiscalRegistrationRecord`). The card fetches nothing; a fact a surface cannot read is `null`, and a `null` fact is hidden rather than rendered as a negative.
- **Two variants, one component.** `variant="bench"` is the compact packer card (print first, one state line, no office actions); `variant="panel"` is the order page's card (rail, facts, callout, actions). Both are built from the shared primitives in `shared/ui` (`StatusCard`, `StatusCardBadge`, `StageRail`, `FactList`, `Callout`, `CardActions`, `ProviderDetails`, `PlatformChip`).
- **Actions are the resolver's decision, the host's flow.** The resolver lists which actions exist for a state; the host supplies a handler per action id and an action with no handler is not drawn, so a card never promises what the page cannot run. Print is never offered for a label whose void is in doubt, even before a refetch.
- **Provider parts go in plugin slots.** Carrier and integration facts are content-only plugin sections (`shipmentDetailsSection`, `receiptDetailsSection`, plus the existing `invoiceDetailSection` and `benchReceiptSection`), rendered by the host inside `ProviderDetails`. They return facts and never decide state.
- **Looking is not printing.** The bench shows a label through the preview route, which never marks it printed; only the print route stamps `labelPrintedAt`.

## Async UX Conventions

All API-driven screens should implement the same baseline UX states:

- loading state for initial fetch
- empty state when no data exists
- error state with actionable messaging
- success feedback for mutations
- predictable retry behavior

FE-001 defaults:

- Query retries disabled by default unless a feature explicitly justifies retries
- no optimistic updates by default
- mutations should prefer explicit invalidation over clever cache mutation until workflows are well understood
- every list and detail screen should render loading, empty, error, and success-aware states deliberately
- a list whose TOTAL is expensive renders it as a second stage rather than making the rows wait — see § Paginated Totals As A Second Stage, which also covers why a failed count must leave its placeholder rather than render `0`

## Testing Baseline

The frontend must ship with:

- `lint`
- `type-check`
- `test`

Minimum test coverage for FE-001:

- one app-shell smoke test
- one feature-oriented test around the connections area or API hook behavior

## Relationship To Existing Architecture

This frontend baseline complements, but does not replace, the backend architecture described in `docs/architecture-overview.md`.

- API and core remain the source of truth for domain logic
- the frontend optimizes for operator workflows
- integration secrets, credential resolution, and sync orchestration remain server-side
