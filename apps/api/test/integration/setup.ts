/**
 * Integration Test Harness — apps/api configuration
 *
 * Thin wrapper around `@openlinker/test-kit`'s `createIntegrationTestHarness`
 * factory. Holds the API-specific bits: `AppModule`, the canonical truncate
 * table list, the `/webhooks` raw-body middleware (needed for signature
 * verification), and the `OL_*` feature flags / env-var fixtures we set
 * before container startup.
 *
 * The three singleton accessors (`getTestHarness`, `resetTestHarness`,
 * `teardownTestHarness`) are re-exported so existing int-specs keep their
 * `import ... from './setup'` lines unchanged (#600).
 *
 * @module apps/api/test/integration
 */
import express from 'express';
import cookieParser from 'cookie-parser';
import { VersioningType } from '@nestjs/common';
import { createIntegrationTestHarness } from '@openlinker/test-kit';
import { AppModule } from '../../src/app.module';
import { buildGlobalExceptionFilters } from '../../src/common/filters/global-filters';
import { createValidationPipe } from '../../src/common/validation/coded-validation.pipe';
import { API_VERSION } from '../../src/app-info/app-info.types';

const harness = createIntegrationTestHarness({
  imports: [AppModule],
  // Mirror `main.ts`'s global exception filters so int-specs see the same
  // HTTP status mapping the running app does (domain exceptions →
  // 400/404/409/422/503 rather than a default 500). The list is the FULL set
  // main.ts registers — a partial mirror makes an int-spec assert a 500 the
  // running app never returns, which is a passing test about the wrong app.
  // The harness's own pipe is off: the pipe main.ts registers is installed in
  // `configureApp` below, so requests are validated the way the app does it.
  validationPipe: false,
  configureApp: (app) => {
    app.useGlobalPipes(createValidationPipe());
    // The SAME roster main.ts registers, from the one producer — a second copy
    // here is a copy that silently stops matching, and this copy is what decides
    // what every status-code assertion in the suite is really testing.
    app.useGlobalFilters(...buildGlobalExceptionFilters());
    // Mirror main.ts's URI versioning (#1133) so int-specs exercise the same
    // `/v1` routing prod serves. Only the version-neutral routes (the `/webhooks`
    // ingress and the root `/`) stay reachable without the prefix.
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: API_VERSION });
  },
  configureBodyParser: (app) => {
    // 1) /webhooks: JSON parser with a `verify` hook that captures the raw
    //    request bytes for HMAC signature verification. Must run before any
    //    other body parser so the verify hook fires.
    app.use(
      '/webhooks',
      express.json({
        limit: '256kb',
        verify: (req: express.Request & { rawBody?: Buffer }, _res, buf: Buffer) => {
          req.rawBody = buf;
        },
      })
    );

    // 2) Everything else: plain JSON parser, no raw capture needed.
    app.use(express.json({ limit: '1mb' }));
    app.use(express.urlencoded({ extended: true }));

    // 3) cookie-parser: required for refresh-token rotation (#710) so the
    //    /auth/refresh + /auth/logout handlers and CsrfGuard can read
    //    ol_refresh / ol_csrf off req.cookies. Mirrors main.ts.
    app.use(cookieParser());
  },
  tablesToTruncate: [
    // Order matters — child tables first, then parents (FK CASCADE handles
    // the rest but listing in dependency order keeps intent clear).
    'identifier_mappings',
    'sync_jobs',
    // reservations (#2343) — OL's advisory reservation ledger. Listed BEFORE
    // `inventory_items` in keeping with the child-first note above: it is the
    // only table here holding a real ORM FK to it (ON DELETE RESTRICT, so a
    // position carrying live reservations cannot vanish). Listing it also keeps
    // each case's `olReservedQuantity` starting point honest.
    'reservations',
    // #2349 — shortfall episodes carry NO foreign key (an episode is evidence
    // about a position and must outlive it), so they are invisible to the
    // CASCADE closure walk and must be listed explicitly.
    'reservation_shortfall_episodes',
    // #3453 — routed-order sale decrements. No foreign key (an audit record
    // outlives the order and the work it describes), so the CASCADE closure walk
    // cannot reach it; a claim left by one case would otherwise make the next
    // case's decrement a no-op.
    'inventory_sale_decrements',
    // #3607 - bundle compositions. No foreign key (a definition is keyed by a
    // variant id by value), so the CASCADE closure walk cannot reach it.
    'bundle_definitions',
    // #3624 - multipack confirmations, keyed by value like the definitions.
    'multipack_confirmations',
    // #3565 — the stock movement ledger. No foreign key (an audit record
    // outlives what it names), so the CASCADE walk cannot reach it.
    'inventory_movements',
    // #4062 — what OpenLinker sent each channel. No foreign key either.
    'channel_quantity_pushes',
    'inventory_items',
    // inventory_locations (#2313) — operator-authored locations. Like
    // category_mappings and fulfillment_routing_rules, its FK lives in the
    // migration rather than the ORM decorators, so the synchronize-built test
    // schema has nothing to cascade from `connections`. And even in a
    // migration-built schema that FK is ON DELETE SET NULL, which CLEARS the
    // column rather than removing the row — deliberately, since an operator's
    // warehouse outlives the integration. Either way nothing removes these rows,
    // so truncate explicitly or a location leaks into the next case and collides
    // on UQ_inventory_locations_code.
    'inventory_locations',
    // oms_routing_rules (#2408) — the OL router's ordered ruleset. Like
    // inventory_locations above, it carries NO ORM foreign key to `connections`
    // (the plugin owns its own table and the operator's ruleset outlives any one
    // integration), so the harness's CASCADE-closure walk cannot reach it. Left
    // unlisted, a rule leaks into the next case and collides on
    // UQ_oms_routing_rules_live_name.
    'oms_routing_rules',
    // customer_projections and its two satellites (#2957 review round 3). None
    // of the three carries an ORM foreign key the CASCADE-closure walk can
    // reach - `customer_address_projections` and `destination_address_mappings`
    // hold indexed text references by value, the same choice as
    // invoice_records / refund_records - so nothing removes them and a prior
    // case's customers leak into the next one's aggregate. That went unnoticed
    // until a spec asserted an EXACT count over them; it passed only because
    // each int-spec file gets its own container and the seed re-upserts three
    // fixed ids. Children first.
    'customer_address_projections',
    'destination_address_mappings',
    'customer_projections',
    // #3597: no foreign key, so nothing cascades into it.
    'buyer_blocklist_entries',
    'order_records',
    // buyer_message_threads (#3608) - buyer-message thread metadata. No ORM
    // foreign key (a thread outlives its order and connection by value), so the
    // CASCADE walk cannot reach it; truncate explicitly or a thread leaks into
    // the next case and collides on UQ_buyer_message_threads_external.
    'buyer_message_threads',
    // order_line_items (#1985) — the per-line analytics projection. No
    // ORM/migration FK to order_records (plain indexed text column, same
    // choice as invoice_records/refund_records), so nothing cascades from
    // order_records; truncate explicitly or a prior case's rows leak into a
    // later case's aggregate.
    'order_line_items',
    // offer_status_snapshots (#816) — connection-scoped marketplace publication
    // status. No ORM/migration FK to connections, so nothing cascades; truncate
    // explicitly so the Erli offers-status reconciliation case (#991) starts clean.
    'offer_status_snapshots',
    // offer_commercial_snapshots (#2024) — connection-scoped channel-side price
    // + quantity, written by the same status-sync pass. No ORM/migration FK to
    // connections, so nothing cascades; truncate explicitly. No spec writes to
    // it today (the Erli vertical slice drives the sync, but its fixtures carry
    // no price/stock, so every observation is both-null and skipped) - listed
    // ahead of the first spec that does, since a table with no FK is invisible
    // to the cascade closure and would leak silently.
    'offer_commercial_snapshots',
    // listing_creation_records (#1042) — variant- + connection-scoped shop
    // publish attempts. No ORM/migration FK, so nothing cascades from
    // connections; truncate explicitly so each shop-publish case starts clean.
    'listing_creation_records',
    // catalogue_stream_items (#4710): no FK either, so CASCADE never reaches it.
    'catalogue_stream_items',
    // shop_product_link_checks / shop_product_links (#4729): the same.
    'shop_product_link_checks',
    'shop_product_links',
    // price_change_episodes (#3143, ADR-072) — the detected-price-change
    // aggregate. No ORM/migration FK (an episode is evidence of a past
    // detection and must survive a re-mapped variant or a deleted
    // connection), so `truncateTables`' CASCADE closure never reaches it;
    // truncate explicitly or a leftover OPEN episode collides on the
    // partial UQ_price_change_episodes_open index in the next case.
    'price_change_episodes',
    // price_change_auto_applied_log (#3144, ADR-072 decision 3) — the
    // automatic-mode audit trail. Same no-FK, reference-by-value posture as
    // price_change_episodes above, so it is likewise invisible to the
    // closure walk; truncate explicitly or a prior case's row is still
    // counted by the next `findRecent` read.
    'price_change_auto_applied_log',
    // invoice_records (#751) — order- + connection-scoped invoicing projection.
    // No ORM/migration FK; truncate explicitly so each invoicing case (incl.
    // the (connectionId, idempotencyKey) dedup assertion) starts clean.
    'invoice_records',
    'invoice_marketplace_uploads',
    // fiscal_registration_records (#1908) — order- + connection-scoped
    // fiscalization projection. Its migration declares NO FK by design (same
    // choice as invoice_records), so the table sits outside the CASCADE closure
    // `truncateTables` walks and `resetTestHarness()` would never clear it;
    // rows would then leak across cases and collide on
    // UQ_fiscal_registration_records_connection_idempotency. Truncate explicitly.
    'fiscal_registration_records',
    // document_email_deliveries (#3550) — one row per manual document email.
    // No FK by design (references by value), so it sits outside the CASCADE
    // closure `truncateTables` walks; truncate explicitly so a case starts clean.
    'document_email_deliveries',
    // buyer_email_deliveries (#3554) — one row per automatic buyer email. No FK
    // by design, so truncate explicitly for the same reason.
    'buyer_email_deliveries',
    // mailboxes (#4472) — no FK either; a leftover mailbox would also change
    // what "no account mailbox" means for the next case.
    'mailboxes',
    // refund_records (#2036) — order-scoped refund-capture projection. No
    // ORM/migration FK to order_records (plain indexed text column, matching
    // the invoice_records precedent); truncate explicitly so each refund case
    // starts clean.
    'refund_records',
    // return_lines / returns (#2327) — the OL-owned return aggregate. The ONE
    // FK is return_lines -> returns (ON DELETE CASCADE); neither
    // sourceConnectionId nor internalOrderId carries one (the refund_records
    // precedent), so nothing cascades in from connections or order_records and
    // `truncateTables`' CASCADE walk would never reach either table. Listed
    // child-first for readability — the cascade makes the order immaterial.
    // return_line_events (#2370) — the append-only per-line act ledger. It
    // carries NO FK to `return_lines` (this context's posture: the one FK is
    // return_lines -> returns), so `truncateTables`' CASCADE walk cannot reach
    // it from either table below and it must be listed in its own right —
    // otherwise acts leak between cases and collide on
    // UQ_return_line_events_line_seq.
    'return_line_events',
    // return_line_photos (#4624 E3) - the migration's FK to return_lines does
    // not exist under `synchronize`, so it is listed in its own right.
    'return_line_photos',
    'return_lines',
    'returns',
    // order_changes (#2333) — the ADR-044 change-proposal record. No FK to
    // order_records (the refund_records precedent of an indexed reference by
    // value), so nothing cascades in and `truncateTables`' CASCADE walk would
    // never reach it; truncate explicitly or a proposal from one case still
    // holds its target's slot in the next.
    'order_changes',
    // order_holds (#2338) — the OL-owned hold record. Same shape as
    // order_changes above: no FK to order_records (the refund_records precedent
    // of an indexed reference by value), so nothing cascades in and
    // `truncateTables`' CASCADE walk would never reach it. Truncate explicitly
    // or a hold from one case still holds its order's slot in the next — and
    // because the unique index is partial on OPEN rows, that leak surfaces as a
    // spurious `OrderAlreadyOnHoldError` in an unrelated spec.
    'order_holds',
    // order_cancellation_signals (#2069) — a durable trace that a source
    // cancellation arrived for an order OL has not yet ingested. No FK to
    // order_records (the order_holds precedent of an indexed reference by
    // value — here there is nothing yet to reference at all), so nothing
    // cascades in and `truncateTables`' CASCADE walk would never reach it.
    // Truncate explicitly or a signal from one case still holds the
    // (sourceConnectionId, externalOrderId) slot in the next.
    'order_cancellation_signals',
    // order_unmatched_line_acceptances (#4461) - same no-FK shape as above.
    'order_unmatched_line_acceptances',
    // order_column_presets (#3530), order_notes / order_note_revisions
    // (#3531), order_tags / order_tag_assignments (#3532), order_exports
    // (#3534) — no FK to order_records or users (the same
    // indexed-reference-by-value precedent as order_cancellation_signals
    // above), so nothing cascades in.
    'order_column_presets',
    'order_note_revisions',
    'order_notes',
    'order_tag_assignments',
    'order_tags',
    'order_exports',
    // Batch issuing (#3583): the items' FK to the run exists in the migration
    // only, so the synchronize-built schema has none; list both.
    'sales_document_batch_run_items',
    'sales_document_batch_runs',
    // automation_* (#2358) — the OMS automation v1 storage. NOTHING here
    // carries an FK: not runs/firings -> automation_rules (a deleted rule must
    // neither destroy its history nor be blocked by it), and not subjectId ->
    // order_records (the order_changes precedent of an indexed reference by
    // value). `truncateTables`' CASCADE walk therefore reaches none of the
    // three; truncate explicitly, or a firing recorded by one case still
    // suppresses that (rule, subject) pair for the next — which is exactly the
    // at-most-once behaviour the table exists to provide, and exactly the
    // wrong behaviour between test cases.
    'automation_runs',
    'automation_trigger_firings',
    // promotions (#3935): the gift ledger and application log (no FKs, so explicit).
    'promotions',
    'promotion_state',
    'promotion_grants',
    'promotion_applications',
    // release center (#4141): sync-built schema has no FK to users, so explicit.
    'release_item_states',
    'user_release_state',
    'return_gift_decisions',
    'automation_rules',
    // saved_views (#4241): no FK exists in the synchronize-built schema, so the
    // users truncate cannot cascade into them - truncate explicitly.
    'saved_view_defaults',
    'saved_views',
    // destination_categories (#1979) — the taxonomy projection. Marketplace
    // rows are owner-keyed with NO connectionId, so nothing cascades from
    // connections; truncate explicitly or an owner tree leaks between cases.
    'destination_categories',
    // exchange_rates (#2123) — the shared, connection-less reference-rate
    // registry. Its natural key is (source, pair, rateDate) with a unique
    // index and no FK anywhere, so nothing cascades into it; truncate
    // explicitly or a row registered by one case is still there for the next,
    // and the get-or-create int-spec counts rows.
    'exchange_rates',
    // reporting_currency_setting (#2123) — the singleton system setting. No
    // FK, so it never cascades; a row written by one case would otherwise
    // change what every later case resolves as the reporting currency.
    'reporting_currency_setting',
    // sales_document_settings (#3941) - the singleton OpenLinker-wide gift form on
    // documents. No FK, so it never cascades; a saved row would change every later
    // case's resolved default.
    'sales_document_settings',
    // sales_document_rules / _country_defaults: their FK to connections is migration-only,
    // so a default left by one case would route the next case's documents.
    'sales_document_rules',
    'sales_document_country_defaults',
    // operational_settings (#2651) — the singleton sweep-budget / deletion-audit
    // row. No FK, so it never cascades; a row written by one case would
    // otherwise change every later case's resolved budgets.
    'operational_settings',
    // login_page_settings (#4028) - singleton login-page copy row, no FK.
    'login_page_settings',
    // analytics_remediation_runs (#2468) — the Data Coverage remediation audit
    // ledger. No FK anywhere (its `triggered_by` is a plain text user id, the
    // invoice_records precedent), so nothing cascades into it — and its partial
    // unique index admits only ONE open run per category, so a run left behind
    // by one case makes every later case's `openRun` throw
    // OpenRemediationRunExistsError. Truncate explicitly.
    'analytics_remediation_runs',
    // stream_dead_letters (#2301, D48) — the durable terminal state for a
    // Redis Stream PEL entry that exhausted recovery. No FK anywhere (stream +
    // consumer_group + entry_id are plain text, the exchange_rates/
    // analytics_remediation_runs precedent), so nothing cascades into it; a
    // row written by one case would otherwise collide on
    // IDX_stream_dead_letters_stream_group_entry in the next. Truncate
    // explicitly.
    'stream_dead_letters',
    // product_content_field FKs to both products + connections, so it goes
    // before them.
    'product_content_field',
    // prompt_templates has no FKs but is part of the AI context.
    'prompt_templates',
    // AI provider singleton + per-provider keys (#451 / #452). Reset between
    // tests so the multi-provider spec sees a clean view per case; the
    // credentials table is shared (webhook secrets etc.) so it is best to
    // truncate it broadly rather than scope to a particular ref prefix.
    'ai_provider_active_setting',
    'integration_credentials',
    // refresh_tokens has FKs into users (#710). Truncate before users
    // so the FK CASCADE doesn't fight the explicit order.
    'refresh_tokens',
    // mcp_tokens FKs into users (#1486). Like connection_carrier_mappings and
    // fulfillment_routing_rules, that FK lives in the migration rather than the
    // ORM decorators, so the synchronize-built test schema has nothing to
    // cascade from `users` — truncate it explicitly or tokens leak between cases.
    'mcp_tokens',
    'product_variants',
    'products',
    // shipment_line_events / shipment_lines (#2727) — the line-grain read model.
    // Both FKs (events -> lines, lines -> shipments, both ON DELETE CASCADE)
    // live in the MIGRATION rather than the ORM decorators, so the
    // synchronize-built test schema has no FK at all and `truncateTables`'
    // CASCADE closure walk can reach NEITHER child from `shipments`. Listed
    // explicitly, children first, or a line written by one case is still
    // counted by the next — exactly how `fulfillment_work_verifications` was
    // found the hard way.
    'shipment_line_events',
    'shipment_lines',
    // courier handovers (#831): the claim's FK to its handover is migration-only.
    'courier_handover_shipments',
    'courier_handovers',
    'courier_pickup_shipments',
    'courier_pickups',
    // shipments (#763 / #835) — order- + connection-scoped; truncate before
    // connections so the dispatch int-spec starts each case with no rows.
    'shipments',
    // category_mappings is connection-scoped operator config (#1036). Its FKs
    // live in the migration rather than the ORM decorators, so the
    // synchronize-built test schema has nothing to cascade from `connections`
    // — without this a mapping written by one case is still there for the
    // next, and the MCP write-refusal assertion (#1488) counts rows.
    'category_mappings',
    // fulfillment_work_lines / fulfillment_holds / fulfillment_works (#2392) —
    // the OL-owned work aggregate. Its two FKs (lines -> works, holds -> works,
    // both ON DELETE CASCADE) live in the MIGRATION rather than the ORM
    // decorators, so the synchronize-built test schema has nothing to cascade
    // from and the closure walk cannot reach these tables. Children first.
    'fulfillment_work_lines',
    'fulfillment_holds',
    // fulfillment_progress_claims (#2400) — the at-most-once progress gate. Its
    // FK to fulfillment_works is migration-only too, so it is likewise
    // unreachable by the closure walk. Before `fulfillment_works`, being a child.
    'fulfillment_progress_claims',
    // fulfillment_work_verifications (#2418) — the pack bench's ledger. Same
    // shape as its neighbours above: the FK to `fulfillment_works` is
    // migration-only, so the closure walk cannot reach it. Found the hard way —
    // a verification written by one case was still counted by the next.
    'fulfillment_work_verifications',
    // fulfillment_work_rejections (#2399) — the append-only exclusion ledger.
    // Same migration-only FK as every neighbour above, so the closure walk
    // cannot reach it either. Listed with #2712, whose timeout sweep is the
    // first thing to write rejection rows from a pass over the WHOLE table:
    // until then only a per-work read existed, so leftovers were invisible.
    // A future spec counting rejections unscoped would otherwise see another
    // case's rows — the way `fulfillment_work_verifications` was found.
    'fulfillment_work_rejections',
    'fulfillment_works',
    // routing_decisions (#2394) — the routing INTENT row. Carries no FK at all
    // (both its references are cross-aggregate by value), so nothing cascades
    // into it and it must be listed explicitly or a live decision written by
    // one case refuses the next case's claim on the same order id.
    'routing_decisions',
    // fulfillment_routing_rules is connection-scoped config (#832). Listed
    // explicitly because — like connection_carrier_mappings — its FKs live in
    // the migration, not the ORM decorators, so the synchronize-built test
    // schema has no FK to cascade from `connections`.
    'fulfillment_routing_rules',
    // connection_cursors carries no FK at all — `connectionId` is a bare uuid
    // column, so nothing cascades into it from `connections`. Listed
    // explicitly (#3240) or a #2317 provenance-backfill latch cursor written
    // by one case is still there for the next, and this table is shared
    // across the whole run via the cross-realm container reuse above.
    'connection_cursors',
    'connections',
    // sales spaces (#4670): the foreign keys are migration-only, so nothing cascades.
    'connection_sales_space_shares',
    'sales_spaces',
    'users',
  ],
  env: {
    JWT_SECRET: 'test-secret-for-integration-tests',
    JWT_EXPIRES_IN: '1d',

    // PII hash salt is required at boot by getPiiConfig() (it throws when
    // unset), so the AppModule cannot instantiate CustomerProjectionService —
    // and thus the whole harness can't boot — without it. CI supplies it via
    // the runner env; default to an obviously-fake test value so the suite is
    // self-contained on machines that don't export it. An externally-provided
    // salt still wins (this only fills the gap).
    OL_PII_HASH_SALT: process.env.OL_PII_HASH_SALT ?? 'integration-test-pii-salt',

    // Disable all background schedulers in integration tests.
    //
    // Since #2279 (ADR-051) the api hosts NO scheduler at all — it moved to
    // the worker's `scheduler` role — so these are belt-and-braces rather
    // than load-bearing here: they keep a plugin that reads its own gate at
    // registration time quiet, and they document the full task inventory in
    // one place. Scheduler behaviour is exercised in the worker's own specs
    // (`apps/worker/src/scheduler/__tests__`), where `SchedulerService.start()`
    // can be invoked directly and `SchedulerTaskRegistryService` remains the
    // seam for ad-hoc tasks (#584).
    OL_ALLEGRO_POLL_SCHEDULER_ENABLED: 'false',
    OL_ALLEGRO_OFFERS_SYNC_SCHEDULER_ENABLED: 'false',
    OL_ALLEGRO_OFFER_STATUS_SYNC_SCHEDULER_ENABLED: 'false',
    OL_ALLEGRO_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED: 'false',
    OL_PRESTASHOP_POLL_SCHEDULER_ENABLED: 'false',
    OL_PRESTASHOP_FULFILLMENT_STATUS_SYNC_SCHEDULER_ENABLED: 'false',
    OL_WOOCOMMERCE_POLL_SCHEDULER_ENABLED: 'false',
    OL_INPOST_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED: 'false',
    OL_DPD_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED: 'false',
    OL_DHL_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED: 'false',
    // Erli offer-status reconciliation scheduler (#989). Explicitly disabled to
    // match the file's "disable all background schedulers" intent (#991); the
    // offers int-spec drives OfferStatusSyncService directly regardless.
    OL_ERLI_OFFER_STATUS_SYNC_SCHEDULER_ENABLED: 'false',
    // Erli orders-poll scheduler (#993). The API app boots the real Erli plugin,
    // which registers the `erli-orders-poll` cron; left enabled it fires in-suite
    // against an empty inbox, keeps the event loop alive (Jest hang), and races
    // the deterministic direct-invocation scenarios. The orders int-spec (#998)
    // drives ingestion directly, so disable it like every other scheduler.
    OL_ERLI_ORDERS_POLL_SCHEDULER_ENABLED: 'false',
    OL_INVENTORY_SYNC_ENABLED: 'false',
    OL_PRODUCT_SYNC_ENABLED: 'false',
    // Deletion reconciliation (#2222). Unlike the delta pass, this task defaults
    // ON, so it is the one core sweep that must be named here explicitly - left
    // enabled it fires against the empty integration database and keeps the event
    // loop alive, which is the Jest hang this whole block exists to prevent.
    OL_MASTER_PRODUCT_RECONCILE_ENABLED: 'false',
    // Connection-provenance backfill (#2317). Also defaults ON, for the same
    // reason and with the same consequence - left enabled it ticks against the
    // integration database every 5 minutes and keeps the event loop alive.
    OL_INVENTORY_PROVENANCE_BACKFILL_ENABLED: 'false',
    OL_PICKUP_POINT_REFRESH_ENABLED: 'false',
    OL_REGULATORY_RECONCILE_ENABLED: 'false',
    OL_OFFLINE_RESUBMIT_ENABLED: 'false',
    OL_PENDING_RECOVERY_ENABLED: 'false',
    OL_TAXONOMY_SYNC_ENABLED: 'false',

    // Integration tests seed users explicitly via loginAsAdmin / seedUser
    // helpers. Letting BootstrapAdminService also insert a default `admin`
    // user on app.init() causes the first `loginAsAdmin('admin')` call in
    // every suite to collide on the users.username unique constraint
    // (#278). Regression guard: bootstrap-admin-disabled.int-spec.ts.
    OL_BOOTSTRAP_ADMIN_ENABLED: 'false',

    // Force AiIntegrationModule into fake mode for every integration test.
    // The fake adapter (wired by OL_AI_PROVIDER=fake) avoids real outbound
    // LLM calls. ai-provider-settings.int-spec.ts also asserts the
    // "fake mode" branch of /ai-provider-settings (PUT/DELETE return 400,
    // GET returns provider: 'fake') — see #402.
    OL_AI_PROVIDER: 'fake',

    NODE_ENV: 'test',
  },
});

export const { getTestHarness, resetTestHarness, teardownTestHarness } = harness;
export type { IntegrationTestHarness } from '@openlinker/test-kit';
