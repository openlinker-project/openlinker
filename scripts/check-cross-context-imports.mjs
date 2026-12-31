#!/usr/bin/env node
/**
 * check-cross-context-imports.mjs
 *
 * Lint-time invariant for the cross-context coupling policy documented at
 * docs/architecture-overview.md § Cross-context dependencies in core.
 *
 * Rule. When a file imports from `@openlinker/core/<ctx>` and the file
 * is in a scope this script walks (`libs/core/src/<ctx>/**`,
 * `libs/integrations/**`, `libs/oms/src/**`, `apps/{api,worker}/**`), the imported symbols
 * MUST be on the published-contract surface:
 *
 *   - `I*Service` service interfaces                  (e.g. IIntegrationsService)
 *   - `is*` capability type-guards                    (e.g. isOfferCreator)
 *   - `*Port` capability ports                        (e.g. OfferManagerPort)
 *   - `*Module` NestJS module classes                 (for `imports: [...]` only)
 *   - `*Exception` / `*Error` domain exceptions       (e.g. ConnectionNotFoundException)
 *   - `UPPER_SNAKE_CASE` constants (incl. *_TOKEN)    (e.g. CORE_ENTITY_TYPE, EVENT_PUBLISHER_TOKEN)
 *   - any other identifier (domain entities, value objects, plain types) —
 *     these are part of the contract surface and may be value-imported.
 *
 * Deny patterns (always rejected, including for value imports):
 *
 *   - `*RepositoryPort` — repository ports are intra-context; cross-context
 *     callers go through the service interface seam.
 *   - `*OrmEntity`      — TypeORM-decorated; infrastructure detail.
 *   - `*Adapter`        — adapter classes are infrastructure; sibling
 *                         contexts get behaviour via service interfaces.
 *   - `*Dto`            — application DTOs are owned by the source context.
 *   - default imports, namespace imports — barrels don't have defaults;
 *     wildcard introspection is reserved for the barrel-purity spec.
 *
 * The matcher fires ONLY on bare `@openlinker/core/<ctx>` (no subpath).
 * Documented sub-barrels are out of scope here and governed elsewhere:
 * `/services`, `/orm-entities` and `/testing` by ESLint rules in
 * `.eslintrc.js`, and the `/types` cycle-breaker family by
 * `scripts/check-types-sub-barrels.mjs`, which bounds what those files may
 * re-export at the source instead of policing every consumer.
 *
 * Scope. The walker descends into:
 *   - `libs/core/src/<ctx>/**`                          (#713/#721)
 *   - `libs/integrations/<plugin>/**`                   (#719)
 *   - `libs/oms/src/**`                                 (#2390)
 *   - `apps/{api,worker}/**` (covers src + integration tests)  (#719)
 *
 * Same-context skip applies ONLY when the importer is under
 * `libs/core/src/<ctx>/` — plugins, `libs/oms` and host apps have no "context" they
 * could match against, so every `@openlinker/core/<ctx>` import from
 * those scopes is by definition cross-context and is always checked.
 *
 * `libs/plugin-sdk/src/**` is out of scope today (no current violations);
 * extending the walker if a violation surfaces is a one-line change.
 *
 * Allow-list. Pre-existing cross-context repository-port couplings are
 * allow-listed here BY (file, symbol) pair until they're rewired through
 * the proper service-interface seam:
 *   - Core-to-core entries → tracked in #718.
 *   - Plugin + app entries → tracked in #722 (filed alongside #719).
 * Allow-listing a path only silences the specific repository-port name
 * listed against it — any new deny-pattern import added to the same
 * file still fails the build. When a rewire ships, drop its entries
 * together.
 */

import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = join(__dirname, '..');

/**
 * Directory roots the walker descends into. Each entry is a path-segment
 * tuple resolved against `repoRoot`. Same-context skip applies only to
 * files under `libs/core/src/` (see `importerScope` below).
 */
const WALKER_ROOTS = [
  ['libs', 'core', 'src'],
  ['libs', 'integrations'],
  ['libs', 'oms', 'src'],
  ['apps', 'api'],
  ['apps', 'worker'],
];

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'coverage',
  '.git',
  '.turbo',
]);

const VALID_EXTS = new Set(['.ts', '.tsx']);

/**
 * Per-(file, symbol) allow-list. Each entry exempts a single repository
 * port name on a single file. New deny-pattern imports added to one of
 * these files still fail the build — the gate is the specific name, not
 * the path. Grouped by rewire target so each rewire's entries drop
 * together when its corresponding PR lands (core-scope: #718; plugin +
 * app scope: #722).
 */
const ALLOW_LIST = new Map([
  // (Slice 1 of #718 — products repository-port callers — rewired via
  // IProductsService and dropped from this list. See PR for #718.)
  // ─── Core-scope (#713/#721) — tracked in #718 ───────────────────────

  // (Slice 2 of #718 — sync repository-port callers — rewired via
  // ISyncJobsService + ISyncCursorsService and dropped from this list.
  // See PR for #718 slice 2.)

  // (Slice 3 of #718 — content → listings.OfferMappingRepositoryPort —
  // rewired via IOfferMappingsService and dropped from this list.)

  // (Slice 4 of #718 — ai → integrations.IntegrationCredentialRepositoryPort —
  // rewired via ICredentialsService and dropped from this list. With this
  // slice merged, the core-scope half of #718 is fully cleared.)

  // ─── Plugins + apps (#719) — tracked in #722 ────────────────────────

  // apps → users.UserRepositoryPort — rewire via IUsersService
  ['apps/api/src/auth/auth.service.ts', new Set(['UserRepositoryPort'])],
  ['apps/api/src/auth/auth.service.spec.ts', new Set(['UserRepositoryPort'])],
  ['apps/api/src/auth/bootstrap-admin.service.ts', new Set(['UserRepositoryPort'])],
  ['apps/api/src/auth/bootstrap-admin.service.spec.ts', new Set(['UserRepositoryPort'])],

  // apps → users.PasswordResetTokenRepositoryPort + UserRepositoryPort — rewire via IUsersService
  [
    'apps/api/src/auth/password-reset.service.ts',
    new Set(['PasswordResetTokenRepositoryPort', 'UserRepositoryPort']),
  ],
  [
    'apps/api/src/auth/password-reset.service.spec.ts',
    new Set(['PasswordResetTokenRepositoryPort', 'UserRepositoryPort']),
  ],

  // apps → users.RefreshTokenRepositoryPort — rewire via IUsersService
  ['apps/api/src/auth/refresh-token.service.ts', new Set(['RefreshTokenRepositoryPort'])],
  ['apps/api/src/auth/refresh-token.service.spec.ts', new Set(['RefreshTokenRepositoryPort'])],

  // apps → users.EmailConfirmationTokenRepositoryPort + UserRepositoryPort — rewire via IUsersService
  // (#1624, mirrors the pre-existing PasswordResetTokenRepositoryPort entry above;
  // #1649 added the direct UserRepositoryPort lookup used to unstick pending accounts)
  [
    'apps/api/src/auth/email-confirmation.service.ts',
    new Set(['EmailConfirmationTokenRepositoryPort', 'UserRepositoryPort']),
  ],
  [
    'apps/api/src/auth/email-confirmation.service.spec.ts',
    new Set(['EmailConfirmationTokenRepositoryPort', 'UserRepositoryPort']),
  ],
  [
    'apps/api/test/integration/email-confirmation.int-spec.ts',
    new Set(['EmailConfirmationTokenRepositoryPort', 'UserRepositoryPort']),
  ],

  // apps → users.PasswordResetTokenRepositoryPort + UserRepositoryPort — rewire via IUsersService
  // (#1635, mirrors the pre-existing password-reset.service.spec.ts entry above)
  [
    'apps/api/src/auth/password-reset-round-trip.spec.ts',
    new Set(['PasswordResetTokenRepositoryPort', 'UserRepositoryPort']),
  ],

  // apps → users.UserRepositoryPort — rewire via IUsersService
  // (#1641, mirrors the pre-existing UserRepositoryPort entries above)
  [
    'apps/api/test/integration/user-email-uniqueness.int-spec.ts',
    new Set(['UserRepositoryPort']),
  ],

  // apps + worker → sync.SyncJobRepositoryPort — rewire via ISyncJobsService
  // (#3179 moved the connection diagnostics fan-out off the controller and into
  // ConnectionDiagnosticsService, so the coupling moved with it.)
  [
    'apps/api/src/integrations/application/services/connection-diagnostics.service.ts',
    new Set(['SyncJobRepositoryPort']),
  ],
  [
    'apps/api/src/integrations/application/services/connection-diagnostics.service.spec.ts',
    new Set(['SyncJobRepositoryPort']),
  ],
  ['apps/api/src/sync/http/sync.controller.ts', new Set(['SyncJobRepositoryPort'])],
  ['apps/api/src/sync/http/sync.controller.spec.ts', new Set(['SyncJobRepositoryPort'])],
  ['apps/worker/src/sync/job-intake.consumer.ts', new Set(['SyncJobRepositoryPort'])],
  [
    'apps/worker/src/sync/__tests__/job-intake.consumer.spec.ts',
    new Set(['SyncJobRepositoryPort']),
  ],
  ['apps/worker/src/sync/sync-job.runner.ts', new Set(['SyncJobRepositoryPort'])],
  // #3986: the webhook drain claims queued peer jobs through the same port the runner uses.
  ['apps/worker/src/sync/handlers/master-product-sync.handler.ts', new Set(['SyncJobRepositoryPort'])],
  // #4764: the price-change drain claims and settles its peers through the same port.
  ['apps/worker/src/sync/handlers/drained-peer-settler.ts', new Set(['SyncJobRepositoryPort'])],
  ['apps/worker/src/sync/handlers/price-change-apply.handler.ts', new Set(['SyncJobRepositoryPort'])],
  [
    'apps/worker/src/sync/handlers/__tests__/master-product-sync.handler.spec.ts',
    new Set(['SyncJobRepositoryPort']),
  ],
  ['apps/worker/test/integration/hook-sync-scope-claim.int-spec.ts', new Set(['SyncJobRepositoryPort'])],
  ['apps/worker/src/sync/__tests__/sync-job.runner.spec.ts', new Set(['SyncJobRepositoryPort'])],
  [
    'apps/worker/test/integration/allegro-offer-quantity-update-e2e.int-spec.ts',
    new Set(['SyncJobRepositoryPort']),
  ],
  [
    'apps/worker/test/integration/inventory-propagate-offer-key-e2e.int-spec.ts',
    new Set(['SyncJobRepositoryPort']),
  ],
  [
    'apps/worker/test/integration/job-intake-execution.int-spec.ts',
    new Set(['SyncJobRepositoryPort']),
  ],
  [
    'apps/worker/test/integration/marketplace-offers-sync-e2e.int-spec.ts',
    new Set(['SyncJobRepositoryPort']),
  ],
  [
    'apps/worker/test/integration/master-inventory-sync-all-e2e.int-spec.ts',
    new Set(['SyncJobRepositoryPort']),
  ],
  [
    'apps/worker/test/integration/product-sync-e2e.int-spec.ts',
    new Set(['SyncJobRepositoryPort']),
  ],

  // apps + worker → sync.ConnectionCursorRepositoryPort — rewire via ISyncCursorsService
  ['apps/api/src/cursors/http/cursors.controller.ts', new Set(['ConnectionCursorRepositoryPort'])],
  [
    'apps/api/src/cursors/http/cursors.controller.spec.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  ['apps/api/src/integrations/http/allegro.controller.ts', new Set(['ConnectionCursorRepositoryPort'])],
  [
    'apps/api/src/integrations/http/allegro.controller.spec.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/src/sync/handlers/marketplace-offers-sync.handler.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/src/sync/handlers/__tests__/marketplace-offers-sync.handler.spec.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/src/sync/handlers/marketplace-offer-status-sync.handler.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/src/sync/handlers/__tests__/marketplace-offer-status-sync.handler.spec.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  // #2330 returns pass 2 — the same scan-offset dance as its
  // `marketplace.offer.statusSync` sibling directly above, and listed for the
  // same reason: the handler owns a numeric page pointer, not a marketplace
  // cursor, so `ISyncCursorsService` is the wrong seam for it. Both rewire
  // together under #722, or neither.
  [
    'apps/worker/src/sync/handlers/marketplace-returns-status-sync.handler.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  // #2332 orphan re-attribution — the third handler on the same scan-offset dance,
  // listed for the identical reason and rewired with the other two under #722.
  [
    'apps/worker/src/sync/handlers/returns-orphan-reconcile.handler.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  // #2332 — ONE int-spec case reaches `ReturnRepositoryPort` directly, because the
  // property it asserts is unreachable through the service seam by construction: the
  // claim's `WHERE "internalOrderId" IS NULL` arm guards a CONCURRENT writer, and the
  // pass only ever claims rows its own candidate query already filtered to orphans.
  // Deleting the arm left every service-level test green, so without this the
  // monotonicity guarantee has no falsifiable coverage anywhere.
  [
    'apps/api/test/integration/returns-ingestion.int-spec.ts',
    new Set(['ReturnRepositoryPort']),
  ],
  [
    'apps/worker/test/integration/allegro-returns-cursor-safety.int-spec.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/test/integration/allegro-returns-status-sync.int-spec.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/src/sync/handlers/shop-product-status-sync.handler.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/src/sync/handlers/marketplace-shipment-status-sync.handler.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/src/sync/handlers/__tests__/marketplace-shipment-status-sync.handler.spec.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/src/sync/handlers/marketplace-fulfillment-status-sync.handler.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/src/sync/handlers/__tests__/marketplace-fulfillment-status-sync.handler.spec.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/src/sync/handlers/orders-tax-rate-backfill.handler.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/src/sync/handlers/__tests__/orders-tax-rate-backfill.handler.spec.ts',
    new Set(['ConnectionCursorRepositoryPort']),
  ],

  // worker → sync.{SyncJobRepositoryPort + ConnectionCursorRepositoryPort} — rewire via ISyncJobsService + ISyncCursorsService
  [
    'apps/worker/test/integration/allegro-cursor-persistence.int-spec.ts',
    new Set(['SyncJobRepositoryPort', 'ConnectionCursorRepositoryPort']),
  ],
  [
    'apps/worker/test/integration/allegro-order-sync-e2e.int-spec.ts',
    new Set(['SyncJobRepositoryPort', 'ConnectionCursorRepositoryPort']),
  ],

  // apps → webhooks.WebhookDeliveryRepositoryPort — rewire via IWebhooksService
  //
  // `webhook-to-job.handler.ts` was deleted by #2280 (routing moved to ingress)
  // and its coupling transferred to the one-shot upgrade drain that replaced
  // it. #2300 deleted that drain too, so both of those rows are gone — the
  // remaining pair below is the delivery-query read surface, which is a real
  // rewire target rather than a scheduled deletion.
  [
    'apps/api/src/webhooks/application/services/webhook-delivery-query.service.ts',
    new Set(['WebhookDeliveryRepositoryPort']),
  ],
  [
    'apps/api/src/webhooks/application/services/__tests__/webhook-delivery-query.service.spec.ts',
    new Set(['WebhookDeliveryRepositoryPort']),
  ],
  // WebhookAuthRejectionRepositoryPort added for the auth-failing signal (#1814).
  // `WebhookDeliveryRepositoryPort` was DROPPED from both entries by #2280:
  // `WebhookService` no longer touches the delivery repository (the gate owns
  // that write), and the per-symbol gate means leaving the stale symbol here
  // would silently permit its reintroduction.
  [
    'apps/api/src/webhooks/application/services/webhook.service.ts',
    new Set(['WebhookAuthRejectionRepositoryPort']),
  ],
  [
    'apps/api/src/webhooks/application/services/webhook.service.spec.ts',
    new Set(['WebhookAuthRejectionRepositoryPort']),
  ],
  // apps → webhooks.WebhookAuthRejectionRepositoryPort (#1814) — rewire via IWebhooksService
  [
    'apps/api/src/integrations/application/services/webhook-status.service.ts',
    new Set(['WebhookAuthRejectionRepositoryPort']),
  ],
  [
    'apps/api/src/integrations/application/services/webhook-status.service.spec.ts',
    new Set(['WebhookAuthRejectionRepositoryPort']),
  ],

  // apps + plugin → customers.CustomerProjectionRepositoryPort — rewire via ICustomersService
  [
    'apps/api/src/customers/http/customers.controller.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'apps/api/src/customers/http/customers.controller.spec.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'apps/worker/test/integration/allegro-masked-email-identity.int-spec.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/prestashop/src/prestashop-plugin.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/prestashop/src/__tests__/prestashop-plugin.spec.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/prestashop/src/application/prestashop-adapter.factory.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/prestashop/src/prestashop-integration.module.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/prestashop/src/infrastructure/adapters/prestashop-order-processor-manager.adapter.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/prestashop/src/__tests__/mocks/prestashop-order-processor-manager.factory.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/prestashop/src/infrastructure/provisioners/prestashop-address-provisioner.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  // WooCommerce customer + address provisioning (#1552) — mirrors PrestaShop;
  // rewire via ICustomersService alongside the PS entries (#722).
  [
    'libs/integrations/woocommerce/src/woocommerce-plugin.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/woocommerce/src/woocommerce-integration.module.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/woocommerce/src/infrastructure/adapters/order-processor/woocommerce-order-processor.adapter.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/woocommerce/src/infrastructure/provisioners/woocommerce-address-provisioner.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/woocommerce/src/infrastructure/provisioners/woocommerce-provisioner.types.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/woocommerce/src/infrastructure/provisioners/__tests__/woocommerce-address-provisioner.spec.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/woocommerce/src/infrastructure/adapters/order-processor/__tests__/woocommerce-order-processor.adapter.spec.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/woocommerce/src/infrastructure/adapters/order-processor/__tests__/woocommerce-order-processor.fulfillment-status.spec.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],
  [
    'libs/integrations/prestashop/src/infrastructure/provisioners/__tests__/prestashop-address-provisioner.spec.ts',
    new Set(['CustomerProjectionRepositoryPort']),
  ],

  // #2944 — ONE int-spec asserts, for all five split reads, that `countMany`
  // and `findManyRows` describe the same set as `findMany`. It reaches the
  // repository ports on purpose: the claim IS about repository behaviour under
  // real SQL, so unlike the rewire debt below this entry has no rewire target
  // and must NOT be dropped when #722 lands.
  // #4289: the retention int-spec asserts on stored rows (erase survives
  // re-ingestion), so it reads the order repository port directly. Permanent.
  [
    'apps/api/test/integration/buyer-data-retention.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  [
    'apps/api/test/integration/paginated-total-split.int-spec.ts',
    new Set([
      'OrderRecordRepositoryPort',
      'CustomerProjectionRepositoryPort',
      'ProductRepositoryPort',
      'ProductVariantRepositoryPort',
      'OfferMappingRepositoryPort',
    ]),
  ],

  // The release-center persistence int-spec (#4141) proves partial-index
  // ON CONFLICT predicates, the cursor row comparison and the per-user row
  // limit under concurrency, all repository SQL. Like the entry above it has
  // no rewire target and must NOT be dropped when #722 lands.
  [
    'apps/api/test/integration/release-center-persistence.int-spec.ts',
    new Set(['ReleaseCursorRepositoryPort', 'ReleaseItemStateRepositoryPort']),
  ],

  // The dead failed-creation guard is a SQL predicate over a LEFT join, so the
  // int-spec must drive the repository against real Postgres - a service-level
  // read would not exercise the negated-NULL case it exists to pin. Like the
  // #2944 row above, it has no rewire target and must NOT be dropped with #722.
  [
    'apps/api/test/integration/offer-dead-failed-creation.int-spec.ts',
    new Set(['OfferMappingRepositoryPort']),
  ],

  // apps → orders.OrderRecordRepositoryPort — rewire via IOrdersService
  ['apps/api/src/orders/http/orders.controller.ts', new Set(['OrderRecordRepositoryPort'])],
  ['apps/api/src/orders/http/orders.controller.spec.ts', new Set(['OrderRecordRepositoryPort'])],
  [
    'apps/api/test/integration/order-record-attempts.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  [
    'apps/api/test/integration/order-health-summary.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  // #4440 - the payment-state filter is a jsonb + `paymentMethod` SQL predicate
  // only the repository reaches. Like the #2944 row, no rewire target: must
  // NOT be swept when #722 lands.
  [
    'apps/api/test/integration/orders/order-payment-status-filter.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  // #2703/#2704 — asserts the real raw-SQL UPDATE and the `COALESCE ... NOT IN`
  // filter arm against Postgres, which only the repository reaches.
  [
    'apps/api/test/integration/order-destination-routing-block.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  // #3527/#3528 — trigram search + diacritic folding + the tracking-number OR
  // arm are claims about the repository's real SQL predicate, not about
  // anything IOrderRecordService exposes distinctly. Like the #2944 row above,
  // this has no rewire target and must NOT be swept when #722 lands.
  [
    'apps/api/test/integration/order-search-text.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  [
    'apps/api/test/integration/order-dispatch-sla.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  [
    'apps/api/test/integration/order-lifecycle-phase.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  [
    'apps/api/test/integration/order-column-sort.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  [
    'apps/api/test/integration/failed-sync-value-summary.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  [
    'apps/api/test/integration/earliest-order-date.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  [
    'apps/api/test/integration/order-line-items-write.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  [
    'apps/api/test/integration/sales-analytics-aggregates.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  [
    'apps/api/test/integration/orders/tax-coverage-net-excluded.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  [
    'apps/api/test/integration/analytics/tax-inclusion-setting.int-spec.ts',
    new Set(['OrderRecordRepositoryPort']),
  ],
  [
    'apps/api/test/integration/find-recently-listed-variant-ids.int-spec.ts',
    new Set(['OfferMappingRepositoryPort', 'ShopProductMappingRepositoryPort']),
  ],

  // apps → products.{ProductRepositoryPort, ProductVariantRepositoryPort} — rewire via IProductsService
  ['apps/api/test/integration/products-read.int-spec.ts', new Set(['ProductRepositoryPort'])],

  // apps → listings.OfferStatusSnapshotRepositoryPort (#816) — int-spec validates the
  // persistence round-trip directly; rewire via a read service if one lands.
  [
    'apps/api/test/integration/listings-offer-status-snapshot.int-spec.ts',
    new Set(['OfferStatusSnapshotRepositoryPort']),
  ],

  // apps → listings.OfferStatusSnapshotRepositoryPort (#991) — Erli offers vertical-slice
  // int-spec asserts the offer-status reconciliation snapshot round-trip; same sanctioned
  // pattern as #816 above. Rewire via a read service if one lands (#722).
  [
    'apps/api/test/integration/erli/erli-offers-vertical-slice.int-spec.ts',
    new Set(['OfferStatusSnapshotRepositoryPort']),
  ],

  // apps → listings.PriceChangeEpisodeRepositoryPort (#3142, ADR-072) — the vertical
  // slice asserts the episode-pattern conflict-arm write (`upsertOpen`'s
  // `ON CONFLICT DO UPDATE` against the partial `UQ_price_change_episodes_open`
  // index) and the reopen-vs-rival-episode race, both of which only the repository
  // can drive against a real Postgres. Rewire via a read/application service once
  // #3162's `PriceChangesService` lands (#722).
  [
    'apps/api/test/integration/listings-price-change-episode.int-spec.ts',
    new Set(['PriceChangeEpisodeRepositoryPort']),
  ],

  // apps → webhooks.WebhookDeliveryRepositoryPort (#1916) - the status
  // non-regression guard is a SQL CASE inside the upsert's ON CONFLICT clause,
  // so the int-spec drives the repository directly to force both writer
  // orderings; no service seam can order the ingress and consumer writes.
  // Same sanctioned round-trip pattern as #816 / #991 above.
  [
    'apps/api/test/integration/webhook-delivery-status-monotonic.int-spec.ts',
    new Set(['WebhookDeliveryRepositoryPort']),
  ],

  // apps → listings.{OfferMappingRepositoryPort, OfferCreationRecordRepositoryPort} +
  //        products.ProductVariantRepositoryPort — rewire via IListingsService + IProductsService
  [
    'apps/api/src/listings/http/listings.controller.ts',
    new Set([
      'OfferCreationRecordRepositoryPort',
      'OfferMappingRepositoryPort',
      'ProductVariantRepositoryPort',
    ]),
  ],
  [
    'apps/api/src/listings/http/listings.controller.spec.ts',
    new Set([
      'OfferCreationRecordRepositoryPort',
      'OfferMappingRepositoryPort',
      'ProductVariantRepositoryPort',
    ]),
  ],

  // ─── apps-scope (#1125 user-management) ─────────────────────────────────
  // RegistrationService and UserManagementService sit in the API layer and
  // inject UserRepositoryPort directly (no I*Service cross-context seam exists
  // for the users context yet). Rewire via IUsersService in a follow-up.
  [
    'apps/api/src/auth/registration.service.ts',
    new Set(['UserRepositoryPort']),
  ],
  [
    'apps/api/src/auth/registration.service.spec.ts',
    new Set(['UserRepositoryPort']),
  ],
  [
    'apps/api/src/users/user-management.service.ts',
    new Set(['UserRepositoryPort']),
  ],
  [
    'apps/api/src/users/user-management.service.spec.ts',
    new Set(['UserRepositoryPort']),
  ],
  [
    'apps/api/src/auth/demo-account-cleanup.service.ts',
    new Set(['UserRepositoryPort']),
  ],
  [
    'apps/api/src/auth/demo-account-cleanup.service.spec.ts',
    new Set(['UserRepositoryPort']),
  ],
]);

const DENY_PATTERNS = [
  /RepositoryPort$/,
  /OrmEntity$/,
  /Adapter$/,
  /Dto$/,
];

const ALLOW_PATTERNS = [
  /^I[A-Z][A-Za-z]*Service$/, // I*Service interfaces
  /^is[A-Z][A-Za-z]+$/, // is* capability guards
  /Port$/, // *Port (capability ports). Deny *RepositoryPort cases already short-circuited.
  /Module$/, // NestJS *Module
  /(Exception|Error)$/, // domain exceptions
  /^[A-Z][A-Z0-9_]+$/, // UPPER_SNAKE_CASE constants (incl. *_TOKEN)
];

/**
 * Parse all cross-context imports in a single file. Returns an array of
 * `{ line, source, kind, names }` records. Multi-line imports are
 * handled by reading the whole file and matching on the joined content,
 * then re-resolving line numbers from the match offset.
 */
function parseImports(content) {
  const records = [];
  const lineStartOffsets = [0];
  for (let i = 0; i < content.length; i++) {
    if (content[i] === '\n') lineStartOffsets.push(i + 1);
  }
  const offsetToLine = (offset) => {
    let lo = 0;
    let hi = lineStartOffsets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStartOffsets[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  // The `<ctx>` capture's `[a-z-]+` between `/core/` and the closing
  // quote enforces the bare `@openlinker/core/<ctx>` shape — sub-barrels
  // like `/services`, `/orm-entities`, `/testing` (which carry an extra
  // `/` segment) are excluded by construction and governed by separate
  // ESLint rules in `.eslintrc.js`.
  const pattern =
    /import\s+(?<kind>type\s+)?(?:(?<default>[A-Za-z_$][\w$]*)|\*\s+as\s+(?<ns>[A-Za-z_$][\w$]*)|\{(?<named>[^}]+)\})\s*(?:from\s+)?['"](?<source>@openlinker\/core\/[a-z-]+)['"]/gs;

  let m;
  while ((m = pattern.exec(content)) !== null) {
    const line = offsetToLine(m.index);
    const source = m.groups.source;
    if (m.groups.named !== undefined) {
      const names = m.groups.named
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean)
        .map((n) => n.replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim());
      records.push({ line, source, kind: m.groups.kind ? 'type-named' : 'named', names });
    } else if (m.groups.default !== undefined) {
      records.push({ line, source, kind: 'default', names: [m.groups.default] });
    } else if (m.groups.ns !== undefined) {
      records.push({ line, source, kind: 'namespace', names: [m.groups.ns] });
    }
  }
  return records;
}

/**
 * Classify a single imported name. Deny patterns are checked first, then
 * allow patterns. Unrecognized names are default-allowed — they're
 * treated as domain entities / value objects / plain types, which are
 * part of the published contract surface and may be value-imported.
 */
function classifyName(name) {
  for (const pat of DENY_PATTERNS) {
    if (pat.test(name)) return { allowed: false, reason: `matches deny pattern ${pat.source}` };
  }
  for (const pat of ALLOW_PATTERNS) {
    if (pat.test(name)) return { allowed: true };
  }
  return { allowed: true };
}

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      files.push(...(await walk(join(dir, entry.name))));
    } else if (entry.isFile()) {
      if (VALID_EXTS.has('.' + entry.name.split('.').pop())) {
        files.push(join(dir, entry.name));
      }
    }
  }
  return files;
}

/**
 * Classify the importer's scope. Returns:
 *   - `{ kind: 'core', ctx }`         — `libs/core/src/<ctx>/...`
 *   - `{ kind: 'integration', plugin }` — `libs/integrations/<plugin>/...`
 *   - `{ kind: 'product', pkg }`      — `libs/oms/...`
 *   - `{ kind: 'app', app }`          — `apps/api/...` or `apps/worker/...`
 *   - `null`                          — file is outside any walked scope
 *
 * Same-context skip is gated on `kind === 'core'` in main().
 */
function importerScope(repoRelPath) {
  const parts = repoRelPath.split(sep);
  if (parts.length >= 4 && parts[0] === 'libs' && parts[1] === 'core' && parts[2] === 'src') {
    return { kind: 'core', ctx: parts[3] };
  }
  if (parts.length >= 3 && parts[0] === 'libs' && parts[1] === 'integrations') {
    return { kind: 'integration', plugin: parts[2] };
  }
  // `libs/oms` is a first-party product package, not an entry under
  // `libs/integrations/` (ADR-055) — but it is an integration-SHAPED
  // consumer of core and is held to the identical contract. It has no
  // counterpart core context, so, exactly like a plugin, every
  // `@openlinker/core/<ctx>` import from it is cross-context and is
  // always checked (the same-context skip is gated on `kind === 'core'`).
  if (parts.length >= 2 && parts[0] === 'libs' && parts[1] === 'oms') {
    return { kind: 'product', pkg: 'oms' };
  }
  if (parts.length >= 2 && parts[0] === 'apps' && (parts[1] === 'api' || parts[1] === 'worker')) {
    return { kind: 'app', app: parts[1] };
  }
  return null;
}

function targetContext(source) {
  return source.replace(/^@openlinker\/core\//, '');
}

async function main() {
  const files = [];
  for (const root of WALKER_ROOTS) {
    files.push(...(await walk(join(repoRoot, ...root))));
  }
  let totalImports = 0;
  let checkedFiles = 0;
  const violations = [];

  for (const file of files) {
    const repoRel = relative(repoRoot, file);
    const myScope = importerScope(repoRel);
    if (!myScope) continue;
    checkedFiles += 1;

    const content = await readFile(file, 'utf8');
    const imports = parseImports(content);

    for (const imp of imports) {
      const tgtCtx = targetContext(imp.source);
      // Same-context skip applies only when the importer is core — plugins
      // and apps have no counterpart context to match against.
      if (myScope.kind === 'core' && tgtCtx === myScope.ctx) continue;
      totalImports += 1;

      // Default / namespace imports are denied outright (no allow-list
      // exception today — barrel-purity tests live outside the walked scopes).
      if (imp.kind === 'default') {
        violations.push({
          file: repoRel,
          line: imp.line,
          source: imp.source,
          symbol: imp.names[0],
          reason: 'default imports are not part of the cross-context contract surface (barrels have no default export)',
        });
        continue;
      }
      if (imp.kind === 'namespace') {
        violations.push({
          file: repoRel,
          line: imp.line,
          source: imp.source,
          symbol: `* as ${imp.names[0]}`,
          reason: 'wildcard imports are reserved for barrel-purity tests; everywhere else use named imports',
        });
        continue;
      }

      const allowedForFile = ALLOW_LIST.get(repoRel);
      for (const name of imp.names) {
        const cls = classifyName(name);
        if (!cls.allowed) {
          if (allowedForFile?.has(name)) continue; // pre-existing, tracked in #718 (core) or #722 (plugins/apps)
          violations.push({
            file: repoRel,
            line: imp.line,
            source: imp.source,
            symbol: name,
            reason: cls.reason,
          });
        }
      }
    }
  }

  const allowListEntryCount = Array.from(ALLOW_LIST.values()).reduce(
    (sum, set) => sum + set.size,
    0,
  );

  // A stale allow-list row permits nothing today and silently RE-permits the
  // coupling the moment someone reintroduces it (#2791). Eight rows sat here
  // after their services were rewired under #718, so four core services were
  // free to re-acquire a `products` repository port with the gate still green.
  // The row is the licence; an expired licence must be surrendered, not filed.
  const staleAllowRows = [];
  for (const [file, symbols] of ALLOW_LIST) {
    let source;
    try {
      source = await readFile(join(repoRoot, file), 'utf8');
    } catch {
      staleAllowRows.push({ file, symbols: [...symbols], why: 'the file does not exist' });
      continue;
    }
    const unused = [...symbols].filter((symbol) => !new RegExp(`\\b${symbol}\\b`).test(source));
    if (unused.length > 0) {
      staleAllowRows.push({ file, symbols: unused, why: 'the file no longer names the symbol' });
    }
  }

  if (staleAllowRows.length > 0) {
    console.error('✗ check-cross-context-imports: stale ALLOW_LIST row(s).\n');
    for (const { file, symbols, why } of staleAllowRows) {
      console.error(`  ${file}`);
      console.error(`    ${symbols.join(', ')} — ${why}`);
    }
    console.error(
      '\n  Drop the row. While it stands it approves nothing and would silently re-approve\n' +
        '  the coupling if it came back, which is how the rewire under #718 went unnoticed.',
    );
    process.exit(1);
  }

  if (violations.length === 0) {
    console.log(
      `✓ check-cross-context-imports: ${totalImports} cross-context import(s) across ${checkedFiles} file(s). All conform.`,
    );
    if (allowListEntryCount > 0) {
      console.log(
        `  (${allowListEntryCount} pre-existing (file, symbol) entries allow-listed across ${ALLOW_LIST.size} file(s); see script header, #718, and #722.)`,
      );
    }
    process.exit(0);
  }

  console.error(`✗ check-cross-context-imports: ${violations.length} violation(s).\n`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}`);
    console.error(`    import: { ${v.symbol} } from '${v.source}'`);
    console.error(`    rule:   ${v.reason}`);
    console.error(`    docs:   docs/architecture-overview.md#cross-context-dependencies-in-core`);
    console.error('');
  }
  process.exit(1);
}

main().catch((err) => {
  console.error('check-cross-context-imports: fatal error:', err);
  process.exit(1);
});
