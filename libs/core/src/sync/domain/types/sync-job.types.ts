/**
 * Sync Job Types
 *
 * Defines types for sync job requests. Jobs are enqueued to Redis Streams
 * and consumed by workers to trigger synchronization operations.
 *
 * @module libs/core/src/sync/domain/types
 */
import type { SyncJob as SyncJobEntity } from '../entities/sync-job.entity';

/**
 * Job Type Values
 *
 * Runtime array of all valid job type values. Used for validation,
 * Swagger documentation, and UI dropdowns.
 */
export const JobTypeValues = [
  // Generic (Option B)
  'marketplace.orders.poll',
  'marketplace.orders.import', // One page of a date-window order import, newest-first history or a manual range (#4228).
  'marketplace.order.sync',
  // Pull-based inbound notifications (#4179): drains a queue the operator owns
  // (Amazon SQS) through the same routing a webhook takes. The routed child
  // jobs re-read the entity; this job carries no data of its own.
  'marketplace.notifications.drain',
  // Per-order reporting-currency stamp: bounded retry after a degraded inline
  // attempt, plus the hourly reconcile that survives a dead retry job (#2125).
  // Named under `marketplace.order.*` rather than a new `order.*` namespace so
  // it greps alongside `marketplace.order.sync`, which ingests the same row.
  'marketplace.order.fxStamp',
  'marketplace.order.fxStampSweep',
  // Returns ingestion (#2330, ADR-060). THREE types, not two: a source that
  // reports returns carries no change feed for them, so discovery and lifecycle
  // are separate passes (SPIKE-2289 E7/E8) — the `master.product.syncAll` /
  // `master.product.reconcile` split applied to returns.
  //   - `.returns.poll`     — cursor-paged discovery fan-out over the source feed
  //   - `.return.sync`      — per-return hydrate + idempotent upsert (the child)
  //   - `.returns.statusSync` — bounded re-read of OL's own non-terminal returns
  'marketplace.returns.poll',
  'marketplace.return.sync',
  'marketplace.returns.statusSync',
  // Buyer messages (#3608): one bounded sweep of a connection's recently changed
  // threads. One job per connection, no child per thread: the thread list carries
  // the metadata, bodies are fetched only when a thread is opened.
  'marketplace.buyerMessages.poll',
  // Orphan re-attribution reconcile (#2332). Namespaced `returns.*` rather than
  // `marketplace.*` because, unlike the three above, it contacts NO marketplace: it
  // re-checks OL's own orphan returns against `identifier_mappings` and writes a local
  // column. The namespace is the honest signal of that.
  'returns.orphan.reconcile',
  // Automation v1 (#2360). The only time-based trigger mode; `edge` triggers
  // emit at their write site and need no job.
  'automation.trigger.deadlineSweep',
  'marketplace.offers.sync',
  'marketplace.offerQuantity.update',
  // Steady-state reconcile of outstanding asynchronously-acknowledged
  // quantity writes — the "confirm later" half of #2621's non-blocking
  // quantity ack. Separate from `marketplace.offerQuantity.update`, which
  // dispatches the write and never itself waits on platform confirmation.
  'marketplace.offerQuantity.reconcile',
  'marketplace.offer.updateFields',
  'marketplace.offer.create',
  'marketplace.offer.pollCreationStatus',
  'marketplace.offer.statusSync',
  'marketplace.offer.refreshSnapshot',
  'marketplace.offer.stockRestore',
  // Stale-variant offer pause: trigger (event-driven) and sweep (reconcile) (#1689).
  'marketplace.offer.pauseStale',
  'marketplace.offer.pauseStaleSweep',
  'marketplace.shipment.statusSync',
  'marketplace.shipment.syncByExternalId',
  'marketplace.fulfillment.statusSync',
  // The source-side twin of the line above (ADR-012 amendment): asks an order's
  // SOURCE whether somebody other than OL shipped it there, records the waybill
  // it reports as a source-observed branch-1 row, and relays it to the order's
  // destinations. A separate job type, not a payload flag, because the two read
  // different connections for different orders under different cursors.
  'marketplace.sourceFulfillment.statusSync',
  // OMS fulfilment progress ingress (#2400, ADR-054).
  //
  // **NOT the same job as `marketplace.fulfillment.statusSync` one line above,
  // and the two must never be conflated.** That one is the shipping context's
  // branch-1 OMP read-back (#834, `MarketplaceFulfillmentStatusSyncHandler`,
  // `IFulfillmentStatusSyncService` from `@openlinker/core/shipping`) — a
  // marketplace telling us how IT fulfilled an order. This one is an executor
  // reporting progress on a `FulfillmentWork` OL's own router created. Reusing
  // the older name would have routed OMS traffic straight into the shipping
  // handler.
  //
  // Namespaced `fulfillment.work.*` on the core-owned-internal-pass precedent
  // set by `inventory.reservations.*` and `orders.holds.reconcile`, rather than
  // `marketplace.*`, because the trigger is an executor and not necessarily a
  // marketplace at all.
  'fulfillment.work.statusSync',
  'master.product.syncByExternalId',
  // The SAME work as `master.product.syncByExternalId`, reached from a sweep
  // instead of a webhook (#2594). It exists as its own type because the two
  // triggers have different costs of starvation, and ADR-050 declares a lane
  // per job type at handler registration: a webhook child is a single unit
  // someone waits on (`realtime`), while a sweep child arrives a budget wide
  // and an operator tolerates it being slow (`bulk`). Same payload, same
  // handler. Since #2593 the FULL product sweep enqueues page-sized
  // `master.product.syncBatch` children instead, but this type is still the
  // child of the delta pass and of the deletion-reconcile pass, and it is the
  // per-product fallback for a failed batch member.
  'master.product.syncFromSweep',
  // Batched catalogue read (#2593, ADR-048). One job, one page of products, one
  // adapter instance - so a master declaring the bulk-read rung hydrates the
  // page in a handful of requests instead of a handful per product. Same work
  // per product as `master.product.syncByExternalId`, which remains the
  // fallback for a failed page member and the deletion-reconcile child.
  // Registered in `bulk`, not `realtime`: it is a catalogue-sweep child, and
  // ADR-050 picks the lane by cost of starvation.
  'master.product.syncBatch',
  'master.product.syncAll',
  // Incremental catalog pass (#2220, ADR-048). Opt-in; complements rather than
  // replaces `syncAll`, which remains the reconciliation/bootstrap path.
  'master.product.syncDelta',
  // Deletion reconciliation (#2222, ADR-048 decision 2). Enumerates OL's OWN
  // product mappings and re-checks each by id, so the adapter's 404 is the
  // authority — never inference from absence in a catalog enumeration.
  'master.product.reconcile',
  'master.inventory.syncByExternalId',
  // Sweep-triggered twin of `master.inventory.syncByExternalId`, for the same
  // reason as the product pair above (#2594).
  'master.inventory.syncFromSweep',
  // Batched stock read (#2648, ADR-048). The inventory twin of
  // `master.product.syncBatch`: one job, one page of products, one adapter
  // instance - so a master declaring `BulkInventoryReader` reads the page's
  // stock in a handful of requests instead of a handful per product. Same work
  // per product as `master.inventory.syncByExternalId`, which remains the
  // fallback for a failed page member. Registered in `bulk`, not `realtime`:
  // it is a sweep child, and ADR-050 picks the lane by cost of starvation.
  'master.inventory.syncBatch',
  'master.inventory.syncAll',

  'master.variants.autoMatch',

  // Shop (cross-platform listing, ADR-024; executed by worker)
  'shop.product.publish',
  // Steady-state shop product-status reconcile (#1845).
  'shop.product.statusSync',

  // Shipping (core-owned; capability-scoped, executed by worker)
  'shipping.pickupPoint.refreshFrequent',
  /**
   * Tell the order's participants a parcel shipped, without waiting for a
   * human to press a button (#3365).
   *
   * Enqueued by `ShipmentDispatchService` the moment a label is bought, on
   * BOTH the operator's own dispatch and the automatic one - `dispatch()` is
   * the single site both reach. Before it, `notifyDispatched` was reachable
   * only from `POST /shipments/:id/notify-dispatched`, so a marketplace
   * learned a tracking number only if somebody clicked, and an
   * auto-dispatched label told nobody at all.
   *
   * A JOB rather than an inline call for three reasons: a bulk dispatch of N
   * parcels would otherwise make N sequential marketplace calls inside one
   * HTTP request; a marketplace that is momentarily down deserves the retry
   * ladder rather than a lost notification; and the label purchase must not
   * fail because a writeback did.
   *
   * `realtime` (ADR-050 cost-of-starvation): a buyer is waiting to be told
   * their parcel is on its way, and the marketplace's own dispatch clock is
   * running.
   */
  'shipping.shipment.notifyDispatched',
  /**
   * Re-read a courier pickup the carrier has not answered yet (#831), on a
   * short self-rescheduling ladder. `realtime`: the operator is waiting for
   * a same-day courier.
   */
  'shipping.courierPickup.statusPoll',

  // Invoicing (core-owned; capability-scoped, executed by worker)
  // KSeF regulatory-status reconciliation sweep (#1121).
  'invoicing.regulatoryStatus.reconcile',
  // By-id payment-status refresh triggered by a provider payment webhook (#1354).
  'invoicing.paymentStatus.refreshByExternalId',
  // Degraded-mode offline-submission resubmission sweep (#1702).
  'invoicing.offlineSubmission.resubmit',
  // Crash-recovery sweep for invoices stuck mid-issuance (#1703).
  'invoicing.pendingRecovery.sweep',

  // Destination taxonomy projection refresh (core-owned; #1979, ADR-037).
  // Connection-scoped as an interim scaffold — the real subject is a taxonomy
  // owner, pending #1943 (`SyncJob.connectionId` nullability).
  'destination.taxonomy.sync',

  // Internal orchestration (core-owned policies; executed by worker)
  'inventory.propagateToMarketplaces',
  // Recurring price propagation (#3143/#3144, ADR-072). One accepted/automatic
  // price change per job — enqueued either directly by the detection service
  // (an `automatic`-mode connection/source pair) or by the price-changes API's
  // accept/bulk-accept endpoints (#3145). The `pricing.` namespace (not
  // `marketplace.`) matches `inventory.propagateToMarketplaces`: this is a
  // core-owned orchestration job that may target a shop OR a marketplace
  // destination, not a marketplace-specific one.
  //
  // MERGE-ORDER NOTE (#3159 review, BLOCKING): this entry has no registered
  // handler/lane until #3144's stack registers one, so `assertFullLaneCoverage()`
  // throws at worker boot on #3143's branch alone — the whole `apps/worker`
  // integration suite is red until #3144 merges alongside or immediately
  // after it.
  //
  // The entry cannot be relocated to #3144 to make #3143 boot-valid in
  // isolation: `PriceChangeDetectionService.enqueueAutomaticApply` (#3143,
  // `libs/core/src/listings`) already enqueues under this literal, and
  // `JobType` is the closed union derived from `JobTypeValues` — removing
  // the member here would fail #3143's own type-check at that call site,
  // not merely its boot assertion. Widening that one call site with an `as
  // JobType` cast to route around the type error would be worse than the
  // red CI it replaces: an un-declared job type is invisible to
  // `assertFullLaneCoverage()` (there is nothing in the array to assert
  // over) and to every lane's `jobType = ANY(<lane membership>)` claim
  // query, so the enqueued row would sit `queued` forever with no lane ever
  // claiming it and no boot-time signal that anything is wrong — the exact
  // silent-strand failure mode this guard exists to convert into a loud one
  // (see § Sync Manager in `docs/architecture-overview.md`). So the guard
  // firing here is correct, not a defect: the producer (this array member +
  // its enqueue call) and the consumer (the registered handler) are split
  // across two PRs by design, and `assertFullLaneCoverage()` cannot know
  // the consumer is coming in a sibling branch. Do not weaken the guard, do
  // not add a stub handler in #3143 (it would conflict with #3144's real
  // registration), and do not cast around the type system to silence it —
  // merge #3143 and #3144 together, or #3144 immediately after #3143, so
  // the pair is never separated at `main`.
  'pricing.propagateToMarketplaces',
  // Connection-provenance backfill (#2317, ADR-058 ladder step (ii)). Stamps the
  // `'legacy'` sentinel onto pre-#2314 `inventory_items` rows, one bounded page
  // per tick, until none remain. Deliberately NOT named `master.*`: it makes zero
  // platform calls and reads only OL's own table — `inventory.propagateToMarketplaces`
  // is the naming precedent for a core-owned internal pass.
  'inventory.provenance.backfill',
  // #2346 — the state-dependent reservation expiry sweep. Reads and writes only
  // OL's own ledger; no platform call.
  'inventory.reservations.expire',
  // #2347 — the reservation CONSUME sweep: closes an order's held reservations
  // once its shipment shipped, claimed at-most-once via
  // `Shipment.reservationConsumedAt`. Reads and writes only OL's own tables.
  'inventory.reservations.consume',
  // #2349 — the reservation SHORTFALL reconciler: names the orders a master's
  // stock drop puts at risk, as persisted episodes. Reads OL's own tables and
  // repairs nothing; no platform call.
  'inventory.reservations.shortfall',
  // #3453 — the routed-order SALE DECREMENT. With the OMS on, a routed order is
  // never created in the product master, so OpenLinker lowers each line's stock
  // in the master that owns it. One job per routed work; the per-line
  // at-most-once guarantee is a Postgres claim, not this job's dedupe key.
  // Unlike its `inventory.*` neighbours it DOES call a platform
  // (`InventoryMasterPort.adjustInventory`). `connectionId` is the order's
  // source connection, never a synthetic id (#2609).
  'inventory.saleDecrement',
  // Repairs the `order_records.activeHoldReason` cache against `order_holds`
  // (#2340). Deliberately NOT named `marketplace.*`: it makes zero platform
  // calls and reads only OL's own tables - `inventory.provenance.backfill` is
  // the naming precedent for a core-owned internal pass.
  'orders.holds.reconcile',
  // Drives again the orders that waited for their account's shop or sales space (ADR-093).
  'orders.awaitingShop.resume',

  // Invoicing (core-owned policy; executed by worker — OL #1120)
  'invoicing.issue',

  // Attaches an issued invoice's document to the marketplace order it was issued
  // for (#3549). Best-effort and never part of issuance, so it is its own job.
  // `connectionId` is the order's SOURCE connection (the marketplace), never the
  // invoicing connection - that is the scope whose rate limit the call spends.
  'invoicing.marketplaceUpload',

  // Fiscalization (core-owned policy; executed by worker — #2156, ADR-041 decision 7)
  'fiscalization.register',
  // Automatic re-check of in-doubt fiscal registrations: re-runs the operator's
  // reconcile (never a resend) for records younger than a max age. `bulk`.
  'fiscalization.registration.reconcile',

  // Batch issuing (#3583). `tick` is the scheduler's 5-minute pass under the
  // nil-UUID system connection: it reads every batched connection's schedule
  // and enqueues one `run` per due slot, keyed by the slot so a slot runs once.
  // `run` issues one connection's queue by enqueuing the ordinary
  // `invoicing.issue` / `fiscalization.register` jobs; "Run now" enqueues the
  // same job type. `connectionId` on a run is the batching connection.
  'salesDocument.batch.tick',
  'salesDocument.batch.run',

  // Re-evaluate the orders still waiting for a document that a rule which was
  // just enabled or edited now covers (#4488): 30-day window, keyset chunks of
  // 200, through the same gate ingestion calls. `connectionId` is the rule's
  // own connection; idempotency `sd-reeval:{ruleId}:{updatedAt}`.
  'invoicing.salesDocumentRules.reevaluate',

  // Tax-rate backfill sweep for pre-#2245 order_line_items rows (#2440).
  // Connection-scoped for the same reason `marketplace.order.fxStampSweep` is:
  // the fact is connection-agnostic, but `SyncJob.connectionId` is
  // non-nullable, so the per-`OrderSource`-connection fan-out is also the
  // natural partition of the rate-less frontier.
  'orders.taxRate.backfill',

  // Fulfilment executor handshake (#2399, `W3a-10`, ADR-054). Offers ONE routed
  // `FulfillmentWork` to its assigned holder under a retry-stable idempotency
  // key. `connectionId` is the work's own `assignedConnectionId` — never a
  // synthetic id, which is #2609's defect exactly: a shared scope collapses
  // per-scope lane accounting for the whole installation.
  'fulfillment.work.dispatch',

  // Auto-dispatch (#3340, closing #2729). Enqueued by the dispatch handler
  // above, ONLY when the accepting holder's connection has opted in
  // (`Connection.config.autoDispatch.enabled`, off by default), the moment
  // the executor ACCEPTS the work. Buys the shipping label so a packer only
  // has to print and pack — an outbound carrier call with its own failure
  // modes and its own retry ladder, which is exactly why it is a separate job
  // rather than bought inline inside the handshake. `connectionId` is the
  // SAME executor connection the sibling job above uses, for the identical
  // #2609 reason.
  'fulfillment.work.autoDispatch',

  // Routing commit (#2395, `W3a-6`, ADR-054 R1). Decides where ONE order is
  // fulfilled from and commits the decision plus its work rows atomically.
  //
  // Core-owned and namespaced `fulfillment.work.*` on the same precedent as its
  // two siblings above — the trigger is OpenLinker's own ingestion, not a
  // marketplace. `connectionId` is the SELECTED ROUTER's connection, never a
  // synthetic id: #2609 is the standing lesson that a shared scope collapses
  // per-scope lane accounting for the whole installation.
  'fulfillment.work.route',

  // ADR-054's timeout-as-rejection sweep (#2712). Reaps a `FulfillmentWork`
  // left in `submitted` by a holder that never answered, through the SAME
  // guarded transition the handshake uses. Global scope under the nil-UUID
  // system connection id: the candidate index carries no connection axis and a
  // stalled dispatch is stalled whoever holds it.
  'fulfillment.work.timeoutSweep',

  // The dispatch-relay reconcile sweep (#2728, ADR-054). Re-drives the lifecycle
  // relay for a `FulfillmentWork` a holder reported SHIPPED whose
  // `dispatchRelayedAt` never landed - through the UNCHANGED `claimDispatchRelay`,
  // which stays the serialisation point against any concurrent progress-driven
  // trigger. Releasing the progress claim instead would be the literal retry and
  // is forbidden: that key is permanent memory (#2400). Global scope under the
  // nil-UUID system connection id, like its timeout-sweep sibling.
  'fulfillment.work.relaySweep',

  // The status poll of a POLLING holder (Amazon Multi-Channel Fulfillment):
  // reads `FulfillmentStatusSource` for the work the connection accepted and
  // records the progress through `IFulfillmentProgressService`. Scoped to the
  // executor connection; enqueued by the plugin's scheduler task.
  'fulfillment.work.statusPoll',

  // The reroute sweep (#3485, epic #3460). With the OMS on, an order the router
  // refused (a line out of stock) or failed to route is HELD in OpenLinker
  // rather than created in every product master; this pass re-enters routing
  // for those orders by enqueueing `fulfillment.work.route`, so they route once
  // stock arrives. Global scope under the nil-UUID system connection id, like
  // its timeout- and relay-sweep siblings.
  'fulfillment.work.rerouteSweep',

  // The stranded-routing-decision reaper (#2731). Closes a routing decision left
  // `live` after an in-doubt `route()` once it is past the routing-decision TTL,
  // then re-enters routing for its order by enqueueing `fulfillment.work.route`
  // under the decision's own router. Global scope under the nil-UUID system
  // connection id, like the other fulfilment sweeps.
  'fulfillment.routing.reapSweep',
  // The lost-enqueue backstop for `inventory.saleDecrement` (#3629, epic #3460).
  // Both producers swallow an enqueue failure by design (the routing intercept is
  // fail-open), and the decrement job has no cron, so a lost enqueue leaves the
  // product master's stock high for ever. This finds routed works with no such job
  // and enqueues it under the producers' own key. `bulk` lane: cron-paced
  // reconciliation, not a buyer-facing path - the decrement job itself stays
  // `realtime`. Global scope under the nil-UUID system connection id.
  'inventory.saleDecrement.reconcileSweep',

  // Data Coverage currency-restatement driver (#2468, epic #2452 Phase 5).
  // Carries the run's scope + cursor in its payload; the connection it is
  // filed under is the scope's own connection when the operator narrowed to
  // one, and otherwise diagnostic only — `SyncJob.connectionId` is
  // non-nullable, pending #1943.
  'analytics.currency.recalculate',

  // Orders CSV/XLSX export (#3534, D35, mockup M5). One-shot: generates the
  // file from the requesting operator's filters/scope/columns and writes it
  // onto its own `order_exports` row. `bulk` lane (ADR-050) — a background
  // export a human is waiting on, but a query-then-write job rather than a
  // buyer-facing write, the same cost-of-starvation reasoning the catalogue
  // sweeps use. `SyncJob.connectionId` is the system nil UUID, like
  // `analytics.currency.recalculate` above, since an export spans every
  // connection the operator's filters admit.
  'orders.export',

  // Subiekt bridge reachability sweep (#3358). Before this, an unreachable
  // bridge produced no operator-facing signal at all — no alerting
  // infrastructure exists anywhere in the product, and Subiekt registered no
  // `AuthFailureClassifierPort`, so a bad token OR a dead bridge process
  // both silently accumulated failed sync_jobs with nothing pointing at
  // them. Periodically re-probes the connection's own `ConnectionTesterPort`
  // (the same seam the "Test connection" button uses) and error-logs a
  // structured, greppable token on failure. Scoped narrowly to what already
  // exists in the product — no external alert channel is wired here.
  //
  // #3365 review: this is the ONLY vendor-named member of this union, and that
  // is a genuine deviation rather than an oversight. It is KEPT, and the reason
  // is the cost of changing it rather than a defence of the name.
  //
  // A job type is a PERSISTED value. Renaming it strands every queued row
  // carrying the old string: the boot coverage assertion ranges over this union,
  // so a type that leaves it has no registered handler and its rows are killed
  // rather than run. The repo's own answer to that (#2594's split) is to
  // register BOTH names against one handler - which trades a vendor name for a
  // permanent second union member plus an alias nobody will ever remove, for a
  // job whose behaviour does not change either way.
  //
  // What a neutral name would genuinely buy is reuse by the next integration
  // that runs against a local bridge (Subiekt nexo, or any future on-premise
  // agent). When one of those actually needs this sweep, that is the moment to
  // mint `connection.reachability.sweep` and register this one as its alias -
  // with a real second consumer to justify the alias, rather than for tidiness.
  'subiekt.bridge.reachabilitySweep',

  // Payment writeback (#3963). Marks ONE destination shop's order paid after
  // the buyer paid at the source, once the shop already holds the order as
  // unpaid. One job per (order, destination) so one slow shop never re-drives
  // another (#861); `connectionId` is the DESTINATION connection, which keeps
  // per-scope lane accounting honest. Retries ride the runner's ladder; the
  // last attempt records `not-sent` instead of throwing.
  'order.paymentWriteback.push',
] as const;

/**
 * Job Type
 *
 * Derived union type from JobTypeValues. Provides type safety
 * without runtime overhead.
 */
export type JobType = (typeof JobTypeValues)[number];

/**
 * Recurring, connection-wide job types (#4530): each run covers the whole
 * connection (a poll, a full sweep, a status reconcile), so a newer success of
 * the same type means the condition behind an older failure is gone.
 *
 * Deliberately an allow-list. Most job types act on ONE order, offer, product
 * or document, and a success for another entity says nothing about the one
 * that failed - showing that failure as fixed would hide work that never
 * happened. A new job type therefore stays "open until its own run succeeds"
 * unless someone opts it in here.
 */
export const ConnectionWideJobTypeValues = [
  'marketplace.orders.poll',
  'marketplace.notifications.drain',
  'marketplace.order.fxStampSweep',
  'marketplace.returns.poll',
  'marketplace.returns.statusSync',
  'marketplace.buyerMessages.poll',
  'returns.orphan.reconcile',
  'automation.trigger.deadlineSweep',
  'marketplace.offers.sync',
  'marketplace.offerQuantity.reconcile',
  'marketplace.offer.statusSync',
  'marketplace.offer.pauseStaleSweep',
  'marketplace.shipment.statusSync',
  'marketplace.fulfillment.statusSync',
  'marketplace.sourceFulfillment.statusSync',
  'fulfillment.work.statusPoll',
  'fulfillment.work.timeoutSweep',
  'fulfillment.work.relaySweep',
  'fulfillment.work.rerouteSweep',
  'fulfillment.routing.reapSweep',
  'master.product.syncAll',
  'master.product.syncDelta',
  'master.product.reconcile',
  'master.inventory.syncAll',
  'shop.product.statusSync',
  'shipping.pickupPoint.refreshFrequent',
  'invoicing.regulatoryStatus.reconcile',
  'invoicing.offlineSubmission.resubmit',
  'invoicing.pendingRecovery.sweep',
  'destination.taxonomy.sync',
  'inventory.provenance.backfill',
  'inventory.reservations.expire',
  'inventory.reservations.consume',
  'inventory.reservations.shortfall',
  'inventory.saleDecrement.reconcileSweep',
  'orders.holds.reconcile',
  'orders.awaitingShop.resume',
  'salesDocument.batch.tick',
  'subiekt.bridge.reachabilitySweep',
] as const satisfies readonly JobType[];

/** Whether a newer success of this job type fixes an older failure of it (#4530). */
export function isConnectionWideJobType(jobType: string): boolean {
  return (ConnectionWideJobTypeValues as readonly string[]).includes(jobType);
}

/**
 * Job Status Values
 *
 * Runtime array of all valid job status values. Used for validation,
 * Swagger documentation, and UI dropdowns.
 */
export const JobStatusValues = ['queued', 'running', 'succeeded', 'dead'] as const;

/**
 * Job Status
 *
 * Derived union type from JobStatusValues. Provides type safety
 * without runtime overhead.
 */
export type JobStatus = (typeof JobStatusValues)[number];

/**
 * Sync Job Retention Status Values (#2946)
 *
 * A POSITIVE two-value whitelist, never an exclusion list — the
 * ADR-049/#2604 outbox-retention shape applied to `sync_jobs`. A retention
 * delete may target ONLY `succeeded` or `dead` rows; `queued`/`running` must
 * never be reachable through this vocabulary, so a future `JobStatus` member
 * cannot silently fall through into a prune the way it could if this were
 * `Exclude<JobStatus, 'queued' | 'running'>`.
 */
export const SyncJobRetentionStatusValues = ['succeeded', 'dead'] as const;

/**
 * Sync Job Retention Status
 *
 * Derived union type from SyncJobRetentionStatusValues.
 */
export type SyncJobRetentionStatus = (typeof SyncJobRetentionStatusValues)[number];

/**
 * Job Outcome Values
 *
 * Runtime array of all valid job outcome values. Outcome is the *business*
 * result of a successfully-orchestrated job — distinct from `status`, which
 * is the orchestration result. Set only when a job reaches `succeeded`;
 * `null` for queued / running / dead jobs (no business outcome to record).
 *
 * - `'ok'`: business operation succeeded.
 * - `'business_failure'`: orchestration ran cleanly but the business
 *   operation was rejected terminally (e.g. marketplace validation failed
 *   on `marketplace.offer.create`). Not retried by the runner.
 */
export const JobOutcomeValues = ['ok', 'business_failure'] as const;

/**
 * Job Outcome
 *
 * Derived union type from JobOutcomeValues.
 */
export type JobOutcome = (typeof JobOutcomeValues)[number];

/**
 * Job Outcome Reason Values
 *
 * Stable machine-readable codes for WHY a job reached a given `outcome` —
 * distinct from `outcome` itself (the business result). Extensible: other
 * `business_failure` producers add their own codes over time.
 *
 * - `'master_deleted'`: the source product/variant was deleted at its master
 *   (#1599) — `master.product.syncByExternalId` returns `business_failure`
 *   with this reason rather than retrying a permanent condition.
 */
export const JobOutcomeReasonValues = [
  'master_deleted',
  // Auto-dispatch (#3415). Every one of these is a SETTLED refusal the handler
  // already named in a log line and in its own header table — the codes exist
  // so the Jobs surface can say which, rather than rendering six different
  // terminal states as one undifferentiated "business failure" an operator has
  // to open the log to tell apart. `already-has-label` is deliberately absent:
  // it answers `ok`, because buying at most once is the guard working.
  'auto_dispatch_payload_invalid',
  'auto_dispatch_not_enabled',
  'auto_dispatch_no_weight',
  'auto_dispatch_no_dimensions',
  // The carrier needs a size template (a locker) and none is configured.
  'auto_dispatch_no_template',
  'auto_dispatch_no_address',
  'auto_dispatch_no_delivery_method',
  'auto_dispatch_work_not_eligible',
  // #3340 follow-up: a split order's second (and later) work cannot be
  // attributed a shipment `findActiveByOrderId` resolves by ORDER, not by
  // work — see `FulfillmentWorkDispatchConflictException`. Terminal: the
  // ambiguity is a persisted-state fact about the order, and blindly
  // retrying the same job cannot resolve it.
  'auto_dispatch_shipment_claimed_by_sibling_work',
  // #3987: the carrier answered with a refusal (a 4xx / carrier code) or an
  // adapter preflight failed on missing parcel data. Both are deterministic
  // until an operator changes the order, connection or parcel, so retrying only
  // burned the ladder. Transient carrier errors (5xx, 408, 429) still retry.
  'auto_dispatch_carrier_refused',
  'auto_dispatch_preflight_failed',
  // The connection dropped or the carrier failed after the purchase was sent, so
  // the label may exist. Not a refusal, and not retried: a second POST could buy
  // a second label.
  'auto_dispatch_outcome_unknown',
  // #4179: a notifications drain on a connection whose adapter has no inbound
  // queue reader (no queue URL or no AWS access key). A configuration fact
  // only an operator edit changes, so the job ends instead of retrying.
  'notification_queue_not_configured',
  // #4776: an `ok` outcome, not a failure. The order sync skipped an order the
  // source placed before the connection's "orders placed from" floor, so the
  // Jobs surface tells a held-back order apart from an imported one.
  'order_placed_before_sync_start',
] as const;

/**
 * Job Outcome Reason
 *
 * Derived union type from JobOutcomeReasonValues.
 */
export type JobOutcomeReason = (typeof JobOutcomeReasonValues)[number];

/** The reason an order sync reports when the floor "orders placed from" held the order back (#4776). */
export const ORDER_PLACED_BEFORE_SYNC_START_REASON: JobOutcomeReason =
  'order_placed_before_sync_start';

/**
 * Sync Job Handler Result
 *
 * Returned by every `SyncJobHandler.execute` implementation on the success
 * (no-throw) path. Carries the *business* outcome of the run, threaded back
 * through the worker runner to `sync_jobs.outcome` (issue #400 — Plan B for
 * #391). Handlers without a meaningful business-failure branch return
 * `{ outcome: 'ok' }` unconditionally. `outcomeReason` is an optional stable
 * code further classifying WHY (e.g. `'master_deleted'`) — persisted
 * alongside `outcome` on the succeeded path (#1689).
 */
export interface SyncJobHandlerResult {
  outcome: JobOutcome;
  outcomeReason?: JobOutcomeReason;
}

/**
 * Sync Job Dead Failure (#3505, G01-2)
 *
 * What the runner hands `SyncJobHandler.onDead` once a job has been marked
 * `dead`. `nonRetryable` separates "a classifier called the error terminal"
 * from "the retry ladder ran out" — a handler may word its own record
 * differently for the two, but must treat both as final.
 */
export interface SyncJobDeadFailure {
  /** The error message the runner persisted on the job. */
  message: string;
  /** `true` when the job died on a non-retryable error; `false` when attempts ran out. */
  nonRetryable: boolean;
}

/**
 * Enqueue Job Result
 *
 * Returned by JobEnqueuePort.enqueueJob. Separates the job ID from the
 * idempotency flag so callers do not need to parse string prefixes.
 */
export interface EnqueueJobResult {
  /** Job ID assigned by the queue (stream message ID or existing job ID) */
  jobId: string;
  /** True when the idempotency key matched an already-enqueued job */
  isExisting: boolean;
}

/**
 * Sync Job Request
 *
 * Represents a sync job request to be enqueued. Jobs are published to
 * Redis Streams and consumed by workers that trigger synchronization
 * operations via adapters.
 */
export interface SyncJobRequest {
  /**
   * Job type identifier (e.g., 'marketplace.orders.poll')
   */
  jobType: JobType;

  /**
   * Connection identifier (UUID)
   */
  connectionId: string;

  /**
   * Job payload (provider-specific data)
   */
  payload: Record<string, unknown>;

  /**
   * Idempotency key (required for deduplication)
   * Format: {provider}:{connectionId}:{eventId}
   */
  idempotencyKey: string;
}

/**
 * Sync Job Filters
 *
 * Criteria for querying sync jobs. All fields are optional — omitting a field
 * means no filter is applied for that dimension.
 */
export interface SyncJobFilters {
  status?: JobStatus;
  connectionId?: string;
  jobType?: JobType;
  outcome?: JobOutcome;
}

/**
 * Sync Job Pagination
 *
 * Offset-based pagination parameters for sync job list queries.
 */
export interface SyncJobPagination {
  /** Number of items to return (1–100) */
  limit: number;
  /** Number of items to skip */
  offset: number;
}

/**
 * Paginated Sync Jobs
 *
 * Result of a paginated sync job query.
 */
export interface PaginatedSyncJobs {
  items: SyncJob[];
  total: number;
}

/**
 * Sync Job Group
 *
 * Aggregated dead-job signature returned by the grouped-jobs endpoint.
 * Each group collapses all dead jobs with the same (connectionId, jobType)
 * into one row with a count, a representative job id, and the group's
 * most recent error message and update timestamp.
 */
export interface SyncJobGroup {
  connectionId: string;
  jobType: JobType;
  count: number;
  /** Most recent `updatedAt` across the group; drives sort order. */
  latestUpdatedAt: Date;
  /** ID of the most-recently-updated job in the group; powers Retry/View deep links. */
  representativeJobId: string;
  /** Last error from the representative row; usually shared across the group. */
  lastError: string | null;
}

/**
 * Sync Job Groups Result
 *
 * Result shape for `SyncJobRepositoryPort.findGroupedByStatus`. `groups`
 * is capped at the caller's `maxGroups`; `totalGroups` exposes the true
 * count so the UI can render "top N of M signatures".
 */
export interface SyncJobGroupsResult {
  groups: SyncJobGroup[];
  totalGroups: number;
  totalJobs: number;
}

/**
 * Sync Job Group Filters
 *
 * Filter criteria for `SyncJobRepositoryPort.findGroupedByStatus`.
 */
export interface SyncJobGroupFilters {
  status: JobStatus;
  connectionId?: string;
}

/**
 * Which jobs a connection's job history shows (#4530): all of them, only
 * those that finished without an error, or only those that recorded one.
 * Keyed on `lastError` rather than `status`, because a job that failed and is
 * being retried is `queued` with an error, which a status filter would miss.
 */
export const ConnectionJobHistoryResultValues = ['all', 'clean', 'error'] as const;
export type ConnectionJobHistoryResult = (typeof ConnectionJobHistoryResultValues)[number];

/** Filter for `SyncJobRepositoryPort.findConnectionHistory`. */
export interface ConnectionJobHistoryFilter {
  /** Only jobs created at or after this instant. */
  since: Date;
  result: ConnectionJobHistoryResult;
  jobType?: JobType;
  limit: number;
  offset: number;
}

/**
 * One page of a connection's job history, newest first. The counts and the
 * job-type list come from one aggregate over the window that runs only for
 * the first page (`offset = 0`); later pages carry `null` and the client keeps
 * the first page's values.
 */
export interface ConnectionJobHistoryPage {
  items: SyncJobEntity[];
  /** Jobs matching the filter, for "show older (N)". */
  total: number | null;
  /** Every job in the window, whatever the filters. */
  windowTotal: number | null;
  /** Jobs in the window that recorded an error, whatever the filters. */
  errorTotal: number | null;
  /** Every job type the connection ran since `since`, whatever the other filters. */
  jobTypes: JobType[] | null;
}

/**
 * Bulk Retry Result
 *
 * Result shape for `SyncJobRepositoryPort.requeueDeadJobsInGroup` and
 * `ISyncJobBulkRetryService.retryGroup`. `skipped` counts jobs that
 * flipped out of `dead` between our SELECT and UPDATE (another retry
 * raced us, or the worker picked them up).
 */
export interface BulkRetryResult {
  requeuedJobIds: string[];
  count: number;
  skipped: number;
}

/**
 * Maximum number of jobs to re-queue in a single bulk-retry call.
 * UIs that hit the cap can click Retry again to drain the rest.
 */
export const BULK_RETRY_MAX_BATCH_SIZE = 1000;

/**
 * Sync Job (Persisted)
 *
 * Represents a persisted sync job in the database. Extends SyncJobRequest
 * with persistence fields (id, status, attempts, etc.).
 */
export interface SyncJob extends SyncJobRequest {
  /**
   * Job ID (UUID)
   */
  id: string;

  /**
   * Job status
   */
  status: JobStatus;

  /**
   * Number of execution attempts
   */
  attempts: number;

  /**
   * Maximum number of attempts before marking as dead
   */
  maxAttempts: number;

  /**
   * Next run timestamp (for retries)
   */
  nextRunAt: Date | string;

  /**
   * Lock timestamp (when job was locked by worker)
   */
  lockedAt?: Date | string | null;

  /**
   * Worker instance ID that locked the job
   */
  lockedBy?: string | null;

  /**
   * Last error message (if job failed)
   */
  lastError?: string | null;

  /**
   * Wall-clock milliseconds of the most recently COMPLETED attempt (#2611),
   * measured around the handler call, so it INCLUDES any time that attempt
   * spent waiting for a per-connection rate-limit slot - that wait is a real
   * cost of the job. One attempt, never a total across retries, and never the
   * time the job spent queued before it was claimed or in retry backoff.
   *
   * Written in the same UPDATE as the terminal status transition that ended
   * that attempt, so it always describes the same attempt as `status`,
   * `outcome` and `lastError`.
   *
   * `null` when no attempt has completed, when the job was killed without
   * executing, or for a row predating the column. Never read it as zero - an
   * aggregate that does understates every real duration.
   */
  lastAttemptDurationMs?: number | null;

  /**
   * Total milliseconds this job has been parked by penalty-free DEFERRALS
   * (#2613/#2617) - a destination throttling us, a destination that is
   * unavailable, or a write refused because a peer held the lock.
   *
   * A deferral does not consume a retry attempt, so without a running total
   * nothing could ever end the cycle: a destination answering 503 forever
   * would recycle the job for ever while the row read `queued`. This column
   * is that bound. Once the total would exceed the runner's budget the job
   * falls back to the ordinary retry ladder, so it can still reach `dead`.
   *
   * Accumulates the wait GRANTED, not wall clock, and is never reset - a job
   * lives through one execution lifetime, so a reset could only re-open the
   * cycle it exists to close. `null`/absent means the job has never been
   * deferred.
   */
  deferredTotalMs?: number | null;

  /**
   * Business outcome of the job (only set on the succeeded path).
   *
   * - `'ok'`: business operation succeeded.
   * - `'business_failure'`: orchestration succeeded but the business
   *   operation was rejected terminally (e.g. marketplace validation failed).
   * - `null`: job has not reached `succeeded` (queued / running / dead),
   *   or this is a historical row predating the outcome column (#400).
   */
  outcome?: JobOutcome | null;

  /**
   * Stable machine-readable reason further classifying `outcome` (#1689).
   * `null`/absent when the outcome needs no finer classification, or for
   * historical rows predating the column.
   */
  outcomeReason?: JobOutcomeReason | null;

  /**
   * Creation timestamp
   */
  createdAt: Date | string;

  /**
   * Last update timestamp
   */
  updatedAt: Date | string;
}

/**
 * Extra columns a penalty-free requeue may write in the same UPDATE
 * (#2613/#2611).
 *
 * `lastAttemptDurationMs` is a tri-state on purpose: omitted leaves whatever
 * was recorded, a number records the attempt that just ran, and an explicit
 * `null` clears a stale number left by an earlier attempt.
 */
export interface PenaltyFreeRequeuePatch {
  readonly lastAttemptDurationMs?: number | null;
  readonly deferredTotalMs?: number;
}
