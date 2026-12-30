/**
 * Release showcase catalog
 *
 * Tour-only items: nothing to configure, just "here is what is new and where".
 * Each showcase has 1 to 3 stops; a stop is a route and a `data-tour` target.
 * Text lives in `locales/{en,pl}/release-center.json` under
 * `showcases.<id>.{title,why,stops.<n>.{title,body}}`, never here.
 * `scripts/check-release-center-catalog.mjs` reads this file textually, so keep
 * each entry's `id` and `introducedIn` as plain string literals and write every
 * stop as one `{ routePattern: '...', target: '...' }` object on its own line (`search` and `follow` go after).
 * Array order is the order on the release card and in "Start the guide".
 *
 * @module features/release-center
 */
import type { ReleaseShowcaseEntry } from './release-step.types';

export const RELEASE_SHOWCASES: readonly ReleaseShowcaseEntry[] = [
  {
    id: 'release-center-tour',
    introducedIn: '0.21.0',
    appliesWhen: () => true,
    stops: [
      { routePattern: 'whats-new', target: 'release-bell' },
      { routePattern: 'whats-new', target: 'whats-new-setup' },
    ],
  },
  {
    id: 'pack-bench-setup',
    introducedIn: '0.22.0',
    // Only an admin can turn packing on.
    appliesWhen: (ctx) => ctx.oms === 'off' && ctx.role === 'admin',
    stops: [{ routePattern: 'settings', target: 'settings-packing' }],
  },
  {
    id: 'pack-bench-view',
    introducedIn: '0.22.0',
    // Every role with a dashboard (a packer has none). It walks a read-only preview parcel, so nothing is packed.
    appliesWhen: (ctx) => ctx.oms === 'on' && ctx.role !== 'packer' && ctx.can('bench:read'),
    stops: [
      { routePattern: 'bench', target: 'bench-queue' },
      { routePattern: 'bench', target: 'bench-parcel' },
      { routePattern: 'bench', target: 'bench-box' },
    ],
  },
  {
    id: 'automations-index',
    introducedIn: '0.22.0',
    appliesWhen: (ctx) => ctx.can('automations:read'),
    stops: [
      { routePattern: 'automations', target: 'automations-groups' },
      { routePattern: 'automations', target: 'automations-money' },
      { routePattern: 'automations', target: 'automations-new' },
    ],
  },
  {
    id: 'order-shipping-tab',
    introducedIn: '0.22.0',
    group: 'more',
    appliesWhen: (ctx) => ctx.can('orders:read'),
    stops: [
      { routePattern: 'orders', target: 'orders-table', follow: { pathPrefix: 'orders', target: 'order-tab-shipping' } },
    ],
  },
  {
    id: 'packing-rules',
    introducedIn: '0.22.0',
    group: 'more',
    appliesWhen: (ctx) => ctx.oms === 'on' && ctx.can('connections:read'),
    stops: [{ routePattern: 'settings/packing/rules', target: 'packing-rules-flow' }],
  },
  {
    id: 'sales-documents-per-channel',
    introducedIn: '0.23.0',
    // The page is readable by every role with invoices; the API answers what each may change.
    appliesWhen: (ctx) => ctx.can('invoices:read'),
    stops: [
      { routePattern: 'settings/sales-documents', target: 'sales-documents-scope' },
      { routePattern: 'settings/sales-documents', target: 'sales-documents-last-row' },
      { routePattern: 'settings/sales-documents', target: 'sales-documents-check' },
    ],
  },
  {
    id: 'sidebar-and-start',
    introducedIn: '0.24.0',
    appliesWhen: () => true,
    stops: [
      { routePattern: '', target: 'shell-sidebar' },
      { routePattern: '', target: 'start-page' },
    ],
  },
  {
    id: 'returns-page',
    introducedIn: '0.25.0',
    appliesWhen: (ctx) => ctx.can('orders:read'),
    stops: [
      { routePattern: 'returns', target: 'returns-views' },
      { routePattern: 'returns', target: 'returns-actions' },
    ],
  },
  {
    id: 'order-status',
    introducedIn: '0.26.0',
    appliesWhen: (ctx) => ctx.can('orders:read'),
    stops: [{ routePattern: 'orders', target: 'orders-table' }],
  },
  {
    id: 'sales-spaces',
    introducedIn: '0.26.0',
    appliesWhen: (ctx) => ctx.can('connections:read'),
    // `?space=` folds every space and no query opens the only one, so both views show with one space or many.
    // Each target is on a folded space as well as on an open one: the ring moves on when the operator opens it.
    stops: [
      { routePattern: 'connections', target: 'spaces-list', search: '?space=' },
      { routePattern: 'connections', target: 'space', search: '' },
      { routePattern: 'connections', target: 'space-connection' },
    ],
  },
  {
    id: 'add-connections',
    introducedIn: '0.26.0',
    // The platforms to tick unfold only for somebody who may add a connection.
    appliesWhen: (ctx) => ctx.can('connections:read') && ctx.can('connections:write'),
    stops: [{ routePattern: 'connections', target: 'space', search: '?add=all' }],
  },
  {
    id: 'packer-view',
    introducedIn: '0.26.0',
    // A packer has no tour, so the admin is told what changed on the packer's screen.
    appliesWhen: (ctx) => ctx.oms === 'on' && ctx.role === 'admin',
    stops: [{ routePattern: 'fulfillment', target: 'packing-work' }],
  },
  {
    id: 'buyer-blocklist',
    introducedIn: '0.26.0',
    // The page is for an admin only.
    appliesWhen: (ctx) => ctx.role === 'admin',
    stops: [{ routePattern: 'settings/buyer-blocklist', target: 'buyer-blocklist' }],
  },
  {
    id: 'price-changes',
    introducedIn: '0.26.0',
    // The menu shows it to everybody but a packer, as here.
    appliesWhen: (ctx) => ctx.role !== 'packer' && ctx.can('listings:read'),
    stops: [{ routePattern: 'listings/price-changes', target: 'price-changes' }],
  },
  // Standalone: no `introducedIn`, so it belongs to no release and is started by id.
  {
    id: 'first-steps',
    appliesWhen: () => true,
    stops: [
      { routePattern: 'orders', target: 'orders-table', follow: { pathPrefix: 'orders', target: 'order-detail' } },
      { routePattern: 'orders', target: 'orders-columns' },
    ],
  },
];
