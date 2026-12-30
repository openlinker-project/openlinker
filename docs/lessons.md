# Lessons

Recurring patterns and mistakes to avoid. **Review at the start of a work session.**

## What belongs here (and what doesn't)

This file is a **regression ledger** — empirical gotchas discovered while doing the work, written forward so the same mistake isn't repeated. It is **not** the place for architectural rules. Those stay canonical in:

- `docs/engineering-standards.md` — coding standards, naming, layering
- `docs/architecture-overview.md` — bounded contexts, ports, data flow
- `docs/architecture/adrs/` — decisions and their rationale
- `.claude/rules/*` — agent-facing rule sheets

When a lesson hardens into a rule, **graduate it** to the canonical doc and leave the lesson pointing at it. Keep entries empirical, dated by the PR/ADR that established them, and scoped with **Applies to** so they're easy to match against the file you're touching.

**Entry format** — one `##` heading per lesson (the heading *is* the rule, imperative), then:

- `**Context**:` the situation it came up in
- `**Problem**:` what went wrong
- `**Rule**:` the preventive measure
- `**Applies to**:` files / modules / scope
- `**Source**:` PR / ADR reference

---

## Check a platform's call frequency per endpoint before walking a tree with it

**Context**: #4635. The taxonomy sync asks an adapter for the children of one category at a time. The Mirakl adapter sent one H11 request for each category.

**Problem**: Mirakl allows H11 once an hour. The Empik tree has 1487 branches, so each hourly run sent up to 500 requests and used up the quota of the connection. The offer wizard then waited behind the pause and could not load category parameters. H11 without `max_level` returns the whole tree in one answer.

**Rule**: before an adapter calls an endpoint once per node, read the documented call frequency of that endpoint and check if one call returns the whole set. If it does, read it once per adapter instance and answer from memory.

**Applies to**: `CategoryBrowser` / `ShopCategoryBrowser` adapters, and each adapter method that core calls in a loop.

**Source**: #4635

## Declare every date column as timestamptz

**Context**: #4630. The bulk batch progress page showed "Submitted 1h ago" for a batch submitted seconds earlier.

**Problem**: a bare `@CreateDateColumn()` creates `timestamp without time zone`. Postgres filled it with `now()` in the session time zone (UTC), and node-postgres read it back as local time of the Node process (CET on a developer host). A container running Node in UTC hides the defect, so it survived until someone ran the API on a host.

**Rule**: declare every date column with `type: 'timestamptz'`. `scripts/check-date-columns.mjs` fails the build on a bare date decorator, `type: 'timestamp'` or an untyped `Date` column. See `docs/migrations.md` § Best Practices.

**Applies to**: every `*.orm-entity.ts` and every migration that adds a date column.

**Source**: #4630

## Never feed an unanswered query into a check as an empty answer

**Context**: #4629. The bulk offer wizard reads the attribute rule preview to decide whether required card parameters are filled.

**Problem**: until the preview answered, its map was empty, so the check read "the rules fill nothing" and showed a missing-parameters blocker. The blocker cleared by itself 10 to 20 seconds later on a slow destination (Empik). A failed preview did the same.

**Rule**: a check that reads a query must know three states: answered, pending, failed. While pending, hold the row in a checking state and do not run the check. When failed, say "not checked". Only an answer may produce a missing-values blocker.

**Applies to**: `apps/web` readiness checks that read TanStack Query data (`bulk-policy.ts` and its `PreflightContext` inputs).

**Source**: #4629

## Check a new adapter call against the HTTP client's own path contract, not against a mock

**Context**: #4624 E2. The WooCommerce refund reader and executor called `orders/{id}/refunds`.

**Problem**: `WooCommerceHttpClient` prefixes only the site URL, so its callers pass the full REST path (`/wp-json/wc/v3/...`). The new code built a host-less URL (`https://wc-tlsorders/...`) and every refund ended in doubt with a network error. The unit tests mocked the client and asserted the same wrong path, so they passed; only the live e2e run found it.

**Rule**: before writing the first call to an adapter's HTTP client, copy the path shape from an existing call in the same package. A unit test that mocks the client proves nothing about the path, so a new endpoint needs one live or contract-level call before it is trusted.

**Applies to**: `libs/integrations/*/src/infrastructure/adapters/**` (new endpoints on an existing client).

**Source**: #4624

## Store the provider's task reference before giving up on an async document

**Context**: #4624 live run (2026-12-21). inFakt creates a correction through an `async/*` task and OpenLinker polls its status for a bounded time.

**Problem**: when the poll timed out, the record was marked failed `in-doubt` with nothing that pointed at the task. inFakt then finished the correction anyway. The operator saw a rejected-looking state, and the next return proposal diffed against the ORIGINAL invoice, so the obvious next click issued a second correction of the same goods.

**Rule**: when a provider call can finish after OpenLinker stops waiting, persist the provider's own task reference (and the lines the request carried) on the record BEFORE treating the call as failed, and resolve an in-doubt record by reading that task, never by sending the request again. Anything that builds on the document (a correction proposal) must treat an in-doubt one as present, not absent.

**Applies to**: `libs/core/src/invoicing` (`providerTaskRef`, `PendingDocumentResolver`), any adapter that polls an async provider task.

**Source**: #4624

## Do not let one alarm sentence assert a single cause for a reason that covers many

**Context**: #4624 live run. A Shopify restock was refused because the location held no stock record for the variant.

**Problem**: the restock-blocked notice said the connection "does not accept stock corrections from OpenLinker". That was true of one adapter once and false here: the operator was told the setup could never work while the fix was one click in Shopify, and the only way forward offered was attesting the stock by hand.

**Rule**: copy for a closed failure reason states only what is certain (the write failed) and shows the master's own refusal text, or a per-reason sentence when there is none. Offer a retry when the refusal was definite and the cause is something the operator can fix.

**Applies to**: `apps/web/src/features/returns/components/return-restock-blocked-notice.tsx` and any notice keyed on a reason union with a free-text detail.

**Source**: #4624

## Keep the old server override working when an image stops carrying what it ran

**Context**: #4587 slimmed the `openlinker-migrate` image to compiled output only (no bash, ts-node or source tree).

**Problem**: the staging and production compose files live on the servers, not in this repo, and the deploy workflow does not sync them. They override the `migrate` service with `pnpm --filter @openlinker/api migration:run`, which needed exactly what the slim image dropped. `migrate` exited 1, `api` and `worker` stayed Created, and staging was down on main. No CI job built the `migrate` target, so nothing caught it before staging did.

**Rule**: before changing what a deployed image contains, assume a server compose file may override its `command:` or `entrypoint:` with the old one. Either keep that old command working in the new image, or change the server first and then the image. Build every image target the deploy workflows ship in CI (`docker-migrate-smoke` does this for `migrate`).

**Applies to**: `Dockerfile` stages shipped by `.github/workflows/staging.yml` and `cd.yml`, server-side compose files.

**Source**: PR #4600, follow-up #4602

## Run a migration path from the image that ships, and count what it applied

**Context**: plugin-owned migrations (Allegro, OMS) are found through globs built in `apps/api/src/plugin-migrations.ts` from `__dirname` (#4585).

**Problem**: `__dirname` is `apps/api/src` under ts-node but `apps/api/dist/apps/api/src` in compiled output, so the compiled globs pointed at folders that do not exist in the production image. A glob that matches nothing is not an error for TypeORM: `migration:run` exited 0 and skipped three migrations. The workaround was a separate 3.5 GB migration image built from the dev `base` stage and shipped to every server.

**Rule**: when a path is derived from `__dirname`, resolve it separately for ts-node and compiled output. Prove a migration path by running it in the image that ships against an empty database and comparing the `migrations` table and `pg_dump -s` with the ts-node path; an exit code of 0 proves nothing.

**Applies to**: `apps/api/src/plugin-migrations.ts`, `apps/api/src/database/data-source.ts`, the `migrate` stage in `Dockerfile`, any glob or path anchored on `__dirname`.

**Source**: #4585

## Read a label by the NEWEST shipment's status, never by "does a labelled shipment exist"

**Context**: the pack bench decides what to tell a packer about a parcel's label (#4334). The first read took any shipment of the work that had a label reference and showed it as ready.

**Problem**: the read was blind to status. A label that had been cancelled, voided at the carrier, or replaced by a newer one still had its reference, so the bench showed it as ready and a packer stuck a dead label on a box. Worse, a void the carrier never confirmed left the row in its old status, so even a status filter reads it as ready: "we asked and do not know" looks exactly like "nothing happened".

**Rule**: derive a label's state from the newest non-cancelled shipment's status, and record an unconfirmed void as its own fact (`voidInDoubtAt`) that outranks the row's status. A cancelled-only history is "voided", a draft with no failure is "pending", and a status this build does not know is "unknown", never "none". Offer Print only from a state that proves a usable label. Put the rule in ONE resolver both surfaces read; a second reader will disagree with it.

**Applies to**: `apps/api/src/bench/application/bench-label-shipment.ts`, `libs/core/src/shipping` (void and cancellation), `features/shipments/lib/label-card-state.ts`, any surface that shows or prints a label.

**Source**: #4334, #4319

## Filter a synthetic product id at every consumer, through one helper

**Context**: #4280 accepts a marketplace order line that matches no catalogue product (`catalogueMode: 'none'`) and gives it a deterministic placeholder `productId` (`unmatched:<connectionId>:<offerId>`) because `order_line_items.productId` is `NOT NULL`.

**Problem**: the placeholder satisfies the schema and the type, so nothing fails at the write - and then every consumer that treats a line's `productId` as a real internal id quietly misbehaves: a stock position lookup that finds nothing, a sale-decrement that records a `blocked` row plus an attention flag for a sale that never touched OL's inventory, a tax-rate backfill sweep that re-selects the same line on every run, a fake id sent to an invoicing provider that then counts an unlinked-line defect. The first audit missed half of them because it read an older tree; `main` had since grown sale-decrement, bundles, gifts and promotions that key on the same field.

**Rule**: when a placeholder is introduced into an id column, (1) give it ONE predicate (`isUnmatchedProductId`) and never a string prefix copied into each site, (2) grep the CURRENT `main` for every reader of that column before declaring the guard list complete, and (3) prefer excluding the value in a sweep's QUERY over a per-row `return false`, or the sweep re-reads the same rows forever.

**Applies to**: any consumer of `Order.items[].productId` / `order_line_items.productId` - `libs/core/src/orders`, `inventory`, `invoicing`, `fiscalization`, `returns`, `apps/worker` sale-decrement.

**Source**: #4280

## Verify the state of a feature against origin/main, not against the local branch

**Context**: the release-center design (#4131) was reasoned from a local checkout that was behind `main`.

**Problem**: the local branch did not have the packing flag `config.fulfilmentOwnedByDestination` (#2118), so the design briefly dropped a real setting as "invented", and it described the wizards and the routing panel from stale code. The mistake was only caught when the flag was searched on `origin/main`.

**Rule**: before claiming that a setting, screen or code path does or does not exist, run `git fetch` and read it with `git show origin/main:<path>` or `git grep origin/main`. Treat a local branch that is behind as a source of "not found" errors, never of "does not exist".

**Applies to**: design and audit work done in a long-lived local checkout; any claim of absence.

**Source**: #4131

## A declared default is only honest if every adapter implements what it relies on, so pair declarations with an invariant check

**Context**: #4228 made "start from now" the default for a new order-source connection, and a manifest that declares no `orderSyncStartModes` advertises `['now', 'all']`.

**Problem**: the default relied on an optional capability (`OrderFeedBootstrap.headCursor`). An adapter without it hit `return null` in the first poll and silently read the shop's whole history, the exact import the default exists to prevent, with nothing logged for the operator. Nothing tied a manifest declaration to the capability behind it, so two adapters shipped with a declaration their code did not back.

**Rule**: when a default or a UI option depends on an optional capability, fail loudly (typed error) where the capability is missing, never fall back to the behaviour the feature removes. Back every static declaration with a build-time check that it matches the implemented guard (`scripts/check-order-source-start-declarations.mjs`) and a shared contract kit run from each adapter spec (`runOrderSourceStartContract`).

**Applies to**: `libs/core/src/orders/application/services/order-ingestion.service.ts`, every `OrderSource` adapter and its manifest.

**Source**: #4228, #4265, ADR-087

## Check that every source actually produces the key a design is keyed on

**Context**: #3520 bundles expand per order line, keyed on the line's `variantId`.

**Problem**: simple products from PrestaShop and WooCommerce arrived product-level only (`internalProductId`, no `internalVariantId`), because the resolver never applied the lone-variant precedence master inventory sync already uses (#822). Bundle expansion, gift rules, reservations and the Shoper mirror all silently skipped those lines; only a live E2E run showed it.

**Rule**: when a design keys on a field, verify against each source's real payload that the field is populated. Resolve a product-only ref to its lone variant in the resolver (`withLoneVariant`), once, rather than in each consumer.

**Applies to**: `libs/core/src/orders/application/services/order-item-ref-resolver.service.ts`, anything keyed on a line's variant.

**Source**: #3520, PR #3957

## Check what an offer is MAPPED to before designing a fix that keys on its variant

**Context**: #3929 held an Allegro multipack (one offer sells 3 units of one product) until the operator defined a bundle "3 x product" (#3607).

**Problem**: the offer maps to the product's own variant, and a bundle is a separate variant whose component cannot be itself. So creating the bundle could never release the held order: ingestion kept asking about the offer's variant, which still had no definition. The design read well on paper and every unit test passed; only wiring the UI action end to end showed it.

**Rule**: when a fix is keyed on "the variant of this line", confirm which variant the channel line resolves to before choosing the key. A multipack is now a one-click confirmation stored per (variant, pack size), frozen into the order's component list (ADR-083).

**Applies to**: `libs/core/src/orders/application/services/multipack-hold.ts`, bundle definitions, any per-line hold.

**Source**: #3929, #3624

## Never send one receipt line name at two VAT rates - the fiscal printer locks the name for good

**Context**: eparagony.pl relays receipts to a physical fiscal printer. OpenLinker sent the delivery line as `Shipping` on every receipt while its VAT rate followed the basket (23% one day, 5% the next, both on one mixed-rate receipt).

**Problem**: a Polish fiscal printer binds each line name to one VAT rate and refuses a name whose rate goes up after it went down (Dz.U. 2024 poz. 1654, § 2 pkt 1 and § 40 ust. 1). The refusal surfaces as `errorCode 83`, "schodek podatkowy", and the name then stays blocked at every rate on that device - only service can clear it. Name matching is case-insensitive, trims and collapses spaces, and compares the first 40 characters. A sandbox test burns real names, so experiments must use throwaway names (`testshiping<timestamp>`).

**Rule**: a receipt line whose rate can vary carries the rate in its name (`Koszt dostawy 23%`), and one receipt never names one line at two rates. See [ADR-082](./architecture/adrs/082-delivery-line-on-sales-documents.md).

**Applies to**: `libs/core/src/fiscalization/**` mappers, `libs/integrations/eparagony/**`, any future fiscal-receipt adapter, e2e against a fiscal sandbox.

**Source**: #3913, #3905, #3906

## Mirror every write OpenLinker makes to a product master

**Context**: the stock movement ledger (#3565) records why a mirrored quantity changed, from `InventoryService.setInventory`.

**Problem**: the return restock (#2370) called `adjustInventory` on the master and never wrote the mirror. The change surfaced only at the next master sync, where it read as an unattributed sync delta, and marketplaces kept the old stock until then.

**Rule**: when OpenLinker changes stock in a master, mirror the adapter's resulting quantity through `setInventory` with a movement context, under the position lock, the way `InventorySaleDecrementService` does. A write that skips the mirror leaves history and channels wrong until the next sync.

**Applies to**: `libs/core/src/inventory`, `libs/core/src/returns`, any new caller of `InventoryMasterPort.adjustInventory`.

**Source**: #3565, ADR-079.

## Filter dates on the operator's local day, not the UTC day

**Context**: the stock movement history filter (#3568) first sent "From"/"To" as UTC day boundaries.

**Problem**: an operator in Warsaw filtering "to 26 Sep" lost every movement after 26 Sep 22:00 local.

**Rule**: convert a date input to the start and end of the LOCAL calendar day before sending ISO instants.

**Applies to**: `apps/web` date filters.

**Source**: #3568 review.

---

## `order_line_items` is delete-then-reinsert: a value that must survive re-ingestion has to be carried forward inside the transaction

**Context**: the per-line net cost snapshot (#3588, D27) is frozen at the first `ready` ingestion so a later cost edit never moves an earlier margin.

**Problem**: `OrderRecordRepository.upsertWithLineItems` replaces an order's line rows wholesale on every re-ingestion. A column written only from the incoming draft is therefore recomputed every time, so a snapshot of "what the cost was then" silently becomes "what the cost is now" on the next poll. The line position is not a stable identity either (reorder, add, remove).

**Rule**: any line-level fact that must outlive re-ingestion is read from the prior rows INSIDE the write transaction, after the `order_records` upsert (its row lock serialises concurrent re-ingestion) and before the delete, and carried across by `productId|variantId`, lowest prior lineNumber first, reused exactly as stored. A prior "not recorded" is never upgraded and a prior value is never replaced. Never swallow a failed lookup that feeds the snapshot: it would freeze "not recorded" for good.

**Applies to**: `order-record.repository.ts upsertWithLineItems`, `order-line-cost-snapshot.ts`, any future denormalised column on `order_line_items`.

**Source**: #3588 (epic #3516)

---

## An Allegro offer that reads INACTIVE with no errors may still be processing - the reason lives on the create operation

**Context**: an inline-product `POST /sale/product-offers` with `publication.status: ACTIVE` is
answered `202` with a `Location` naming `/sale/product-offers/{offerId}/operations/{operationId}`.

**Problem**: the offer resource reads `INACTIVE` with an EMPTY `validation.errors` both while Allegro
is still processing (live: about 75 s) and after it refused the product (live:
`GtinNotExistsInGtinParameter` for an EAN unknown to GS1). The creation poller read the first
INACTIVE at +5 s and settled the record on a bare "draft" - the operator had nothing to fix.

**Rule**: remember the operation id from the create's `Location` and read the operation before
trusting an INACTIVE-without-errors offer. `202` + `operation.status: IN_PROGRESS` means still
processing; a failed operation answers `4xx` with the usual `{ errors: [...] }` envelope, which is
the reason. When no operation is on record, `productSet[].product.publication.status: REMOVED` is
the only trace left - say so rather than reporting a clean draft.

**Applies to**: `libs/integrations/allegro/src/infrastructure/adapters/allegro-offer-manager.adapter.ts`
(`createOffer`, `getOfferStatus`).

**Source**: E2E-11, live Allegro sandbox probe 2026-10-26.

---

## A request idempotency key the vendor remembers must not be the sale's document key

**Context**: the eparagony adapters sent the sale's deterministic `documentToken` as the vendor
`Idempotency-Key` header, and core keeps one idempotency key per order across retries.

**Problem**: the vendor remembers a key even for a request it REFUSED. A refusal caused by data
or config (live: a wrong seller tax number, `400` code 41) burned the key, so the corrected retry
under the same key was answered `422` "key used with different data", stored in doubt, and the
sale was stuck with Retry locked - fixing the cause could never succeed on that record.

**Rule**: keep the per-sale exactly-once key (the document token the vendor refuses to hold
twice) separate from the per-REQUEST replay key (header derived from that token plus the exact
body). A `422` replay refusal proves an earlier request, not an earlier document: settle it by
reading the token's status, and report `rejected` only on the vendor's positive "no such
document" answer.

**Applies to**: `libs/integrations/eparagony/src/infrastructure/http/eparagony-document-create.ts`,
`document-token.policy.ts`, any adapter that sends a provider idempotency header.

**Source**: live sandbox run on ol-demo-fresh, 2026-10-26.

---

## A button disabled while a mutation is pending does not stop a double click - latch synchronously, and make the server honour the key

**Context**: the bulk offer wizard's confirm dialog disabled "Create offers" on
`mutation.isPending` and told the operator a double submit returns the existing batch.

**Problem**: both halves of that promise were missing. `isPending` disables the button only after a
re-render, and a double click delivers its second click before that render, so `handleSubmit` ran
twice. It minted a fresh idempotency key on every call, so the two requests carried different
keys - and the server never read `x-idempotency-key` at all. Two batches, two Allegro offers per
variant (Allegro does not deduplicate product-offer creates).

**Rule**: guard a submit handler with a synchronous `useRef` latch set before the first `await`,
never with render state alone. Mint a per-attempt key only after the latch, so one double click
cannot mint two. When a UI promises server-side idempotency, check the controller actually reads
the header and that a unique index (not a read-then-insert) enforces it under a race; a copy line
is not an implementation.

**Applies to**: `apps/web/src/features/listings/components/bulk/bulk-wizard.tsx`,
`BulkListingSubmitService`, any submit path that creates marketplace objects.

**Source**: live double-click reproduction on the Shoper/Allegro e2e run, 2026-10-26.

---

## A wait that sits in front of a request must honour that request's own cancellation

**Context**: `HttpTransportFactory` waits for a rate-limit slot before calling `fetch`.
Plugin HTTP clients (Shoper, Erli, eparagony, ...) arm their request timeout before they call
the transport.

**Problem**: the wait honoured only the ambient context signal, never `init.signal`. Under eight
concurrent operator requests on a busy Shoper bucket, the 15 s request timers fired while the
requests were still queued; each one then claimed a slot anyway and failed at 0 ms on its
already-aborted signal - 27 such failures, each a wasted slot and an HTTP 500 reading "Shoper
request timed out after 15000ms" for a request that never left OpenLinker.

**Rule**: any gate a request queues behind (limiter, lock, semaphore) takes the request's own
signal as well as the context one, releases immediately if the request was cancelled at the
moment of the grant, and never calls the network on a cancelled request. Surface the outcome
as "busy, nothing was sent" (503 + `Retry-After`), not as a server error.

**Applies to**: `libs/shared/src/http/http-transport-factory.ts`, any future outbound gate,
`apps/api/src/common/filters/rate-limit-busy.filter.ts`.

**Source**: Shoper integration live test, 2026-10-26 (ADR-038).

---

## Never issue a blocking Redis command on a client other code shares

**Context**: the cross-process rate limiter (`RedisRateLimiterAdapter`, ADR-038 #2015)
runs on the global `'REDIS_CLIENT'`. In the worker, `JobIntakeConsumer` ran its
`XREADGROUP ... BLOCK 5000` loop on that same client.

**Problem**: a blocking command holds its node-redis connection until it returns, and every
command issued on that client queues behind it. The limiter bounds each Redis call at 1 s, so
in the worker its calls timed out behind the read and fell back to per-process limiting -
26 fallbacks and 51 "still degraded" warnings in one 40-minute live run, worker only. The
"shared per-shop bucket" was silently not shared: api and worker requests to the same shop
landed 1 ms apart while each process on its own never went below 198 ms (300/min). Nothing
failed, the warnings looked like a Redis blip, and unit specs mock the client so they could
not see it. A sibling consumer's comment had even recorded that intake "already blocks" on the
shared client without anyone treating that as a defect.

**Rule**: a consumer that issues `XREADGROUP BLOCK`, `BLPOP`/`BRPOP` or any other blocking
command gets its own dedicated client (a token + factory beside the consumer, quit on module
destroy), and every non-blocking command on that stream may run on it too. Shared clients
(`'REDIS_CLIENT'`, the limiter, locks, cache) carry non-blocking commands only. When a
degraded-mode fallback fires in one process but not another, suspect the connection before
suspecting Redis.

**Applies to**: `apps/worker/src/sync/job-intake.consumer.ts`,
`apps/worker/src/events/master-deletion-to-job.handler.ts`, any new Redis Streams consumer,
`libs/shared/src/rate-limit/redis-rate-limiter.adapter.ts`.

**Source**: Shoper integration live test, 2026-10-26 (ADR-038, ADR-049).

---

## A destination status read-back must check whether OL itself caused the status it reads

**Context**: branch-1 status sync (`FulfillmentStatusSyncService`) projects a destination
shop's order status onto a shipment row and relays a shop-initiated cancel to the source
(#1170).

**Problem**: when the SOURCE cancelled an order, ingestion recorded `cancelledAt` and relayed
the cancel to the destination (Shoper, PrestaShop, WooCommerce). The next status poll read
that cancel back as if the shop had cancelled on its own: it minted a `cancelled` shipment
row for an order that never had a parcel (rollup `failed`, UI "Dispatch failed") and relayed
`cancelled` back to the source that authored it. Each half of the loop looked correct in its
own spec; only a live round trip showed the echo.

**Rule**: any read-back that turns a destination fact into OL state or into a relay must ask
whether that fact is OL's own write coming back (ADR-017, ADR-027 self-echo suppression).
For cancellation the test is `OrderRecord.isCancelled` - the source already knows, so the
destination's cancel carries nothing new. Cover it with a case that seeds an OL-cancelled
order, not only a shop-initiated one.

**Applies to**: `libs/core/src/shipping/application/services/fulfillment-status-sync.service.ts`,
any status read-back paired with an outbound relay.

**Source**: Shoper integration live test, 2026-10-26.

---

## Never let an adapter's caught error read as the channel saying no

**Context**: the operator order cancel (#3540) relays the cancel to the
originating channel. The relay catches whatever the adapter throws and reports
`outcome: 'rejected'`, the same value a genuine channel refusal carries (C-28,
B-16).

**Problem**: a timeout, a 5xx or a dropped connection is not a refusal. The
channel never answered, and may have applied the write before the connection
died. Treating it as `rejected` made the cancel flow abandon the change row, so a
later retry looked like a fresh request against a cancel the channel had
possibly already taken. Transient and definitive failures were indistinguishable
at the one place that had to tell them apart.

**Rule**: a layer that swallows an error into a result type must keep the fact
that it was an error. Add an explicit flag (`adapterThrew`) rather than a new
outcome value that existing callers would mishandle, document that absent means
"the adapter answered", and make the caller that must tell "declined" from "we do
not know" branch on it. Leave the change open on the unknown case, never discard
it.

**Applies to**: `OrderLifecycleRelayService`, `OrderCancellationService`, and any
adapter-result mapper that converts a throw into a business outcome.

**Source**: #3540

## Take the lock before the READ of a read-then-write money guard

**Context**: the refund ceiling (#3289) compares a refund against
`order total - already refunded` and then writes a `RefundRecord`. The returns
confirm flow read the ceiling context, moved the money state and wrote the
record in three steps; the first version locked only the final write.

**Problem**: a lock around the write alone does not serialize the guard. Two
concurrent refunds both read the same "already refunded" sum before either
writes, both pass the ceiling, and the order is refunded twice over. The guard
looked correct in every sequential spec and the double-refund appeared only
under concurrency.

**Rule**: when a guard reads state and a later write changes that same state,
the per-order lock must be held from before the read until after the write
(`runUnderOrderRefundLock`, with `orderLockHeld` passed down so the inner write
does not re-acquire a non-re-entrant lock). Add an overlapping-call spec; a
sequential one passes against no lock at all.

**Applies to**: `OrderRefundService`, `ReturnRefundService`,
`return-writes.controller.ts` confirm flow, and any future money ceiling.

**Source**: #3289

## Never route a one-field change through a full-upsert port

**Context**: price-change propagation to a WooCommerce shop (#3144) reused
`ShopProductManagerPort.publishProduct`, because the port had no narrower write.

**Problem**: `publishProduct` is a full upsert. The WooCommerce body always sends
`manage_stock: true` + `stock_quantity`, and name / description whenever content
is present, so every price change overwrote the shop's stock (and switched stock
management on for products the shop did not manage), and its title and
description whenever no earlier publish snapshot existed. Reusing the last
snapshot and wrapping the call in the stock lock made the write *consistent*,
not *narrow* — it still wrote fields nobody asked to change. The e2e run caught
it only because stock 30 came back as OL's number (G01-10).

**Rule**: a change to one field needs a write that carries only that field. If
the port has none, add an optional sub-capability with a type guard
(`ShopProductPriceUpdater`) and fall back to the full write only for adapters
that lack it. Assert the adapter body with `toEqual` on the exact object, so a
field sneaking back in fails the spec.

**Applies to**: `libs/core/src/listings/application/services/price-change-apply.service.ts`,
any shop/marketplace adapter `publishProduct`-style upsert.

**Source**: #3505 (G01-10), 2026-10-01.

---

## `position: sticky` inside `.shell-content` never engages - `overflow-x: hidden` made the shell a scroll container that does not scroll

**Context**: the sync-pacing summary rail had to stay in view while the form beside it scrolls
(#3631 follow-up).

**Problem**: `.shell-content` sets `overflow-x: hidden`, and CSS Overflow 3 computes the other axis
of a `hidden`/`visible` pair to `auto`, so the shell is a scroll container in both axes. A sticky
descendant resolves against its NEAREST scroll container - the shell - but the DOCUMENT is what
scrolls, so the sticky offset never applies and the element just scrolls away. Every sticky rule
inside the shell is dormant this way (bulk-action bar, numbering-editor preview, bench rail, ...),
and nothing fails: the rule is valid, the computed `position` reads `sticky`, and happy-dom has
no layout to notice.

**Rule**: to make one page's element sticky, scope `overflow-x: clip` to that page
(`.shell-content:has(.<page-root>)`) - `clip` cuts horizontal overflow exactly like `hidden` but
is not a scroll container. Do not flip the shell globally as a drive-by: it wakes every dormant
sticky rule at once, and some (a `top: var(--space-5)` preview) would then slide under the 52 px
topbar. Prove stickiness in a real browser by scrolling and reading `getBoundingClientRect().top`
before and after.

**Applies to**: `apps/web/src/index.css` (`.shell-content`), any page wanting a sticky rail, bar or
header inside the app shell.

**Source**: #3631 (sync-pacing summary rail), 2026-10-04.

---

## A single-class modifier loses to the global `input[type=...]` rule, and a `--modifier` class without its base class styles nothing

**Context**: the sync-pacing settings page (#2653 / #2946) shipped a slider + number box per
value, laid out with `workspace-grid--primary` and a `control--narrow` number box.

**Problem**: the reviewer saw a full-width text box with the slider's thumb squeezed to its left
edge, and the calculator column stacked UNDER the form at 1440 px. Two CSS facts, neither visible
in a unit test: `input[type='number'] { width: 100% }` in the form-control block has specificity
(0,1,1) and beats any single class such as `.control--narrow` (0,1,0), so the number box took the
whole row; and `.workspace-grid--primary` only sets `grid-template-columns` — `display: grid`
lives on `.workspace-grid`, which the page never applied, so the two-column layout never existed.

**Rule**: a class meant to size or restyle a native `<input type="number|text|…">` needs two
classes of specificity (e.g. `.range-number__box .range-number__input`), and a BEM modifier is
applied together with its base class or not at all. Neither failure shows in happy-dom, so a page
whose layout is the point gets a real-browser screenshot at 1440 and 390 before review.

**Applies to**: `apps/web/src/index.css`; any page composing grid / control modifiers.

**Source**: #3631 (sync-pacing rework), 2026-10-04.

---

## Compare a screen with its mockup by computed box model, not by the text it renders

**Context**: the fulfilment task detail (#3096) shipped with every sentence of
its mockup on screen, and every class-presence and copy test green.

**Problem**: the mockup draws each section as a CARD — a `--border-default`
border, `--radius-lg`, 20 x 24 px of padding, `--shadow-xs`, 22 px between
cards — and the page rendered the same sections as flat blocks on the page
background with a 24 px bottom margin. Nothing a text query, a snapshot of
class names or a copy audit checks could see the difference; a reviewer
looking at both side by side called the page "a sketch". The same review
found facts in five columns where the mockup has two, 28 px buttons where it
has 32 px, and a UUID in the Delivery row — all invisible to the tests,
because the tests asserted presence.

**Rule**: when a screen has a committed mockup, assert the box model the
mockup is drawn with — the declarations on the card, the grid tracks, the
control heights — either in a stylesheet test against the rule bodies
(`fulfilment-work-detail-styles.test.ts` § "the mockup box model") or by
measuring computed style on both renders at the same viewport. Build the card
as a shared primitive (`DetailSection`) the first time a second page needs it,
so the next page cannot re-derive it flatter.

**Applies to**: any page implemented from `docs/plans/mockups/*`; detail pages
especially.

**Source**: #3096 review (epic #3096 UI rework, 2026-10-01).

---

## In a container that turns into a column, a flex-basis is a height

**Context**: the fulfilment board's filter inputs (#3096) sat in `.toolbar`,
which switches to `flex-direction: column` below 900 px, with
`.assign-packing-work-filters > * { flex: 0 1 20rem }` written for the row.

**Problem**: in a column the main axis is vertical, so `flex-basis: 20rem`
became the inputs' HEIGHT — 324 x 320 px squares on a phone, overriding the
control's own `height: 2rem`. The same board's metric cards had
`height: 100%` inside a wrapped flex row; on the wrapped lines the percentage
resolved against the row track and the cards overlapped the lanes below.
Both rules were correct at the width they were written at.

**Rule**: size a control in a direction-switching container with `width` (and
`flex: none`), never with a `flex-basis` meant for one axis; and lay out a
wrapping row of cards on grid tracks (`.kpi-grid`,
`repeat(auto-fit, minmax(160px, 1fr))`) rather than a wrapped flex line with
`height: 100%` children. When a media block overrides a rule, put it AFTER the
base rule — an earlier block loses on source order at equal specificity (the
board's phone row stayed `nowrap` for exactly that reason).

**Applies to**: `apps/web/src/index.css`, any toolbar, filter bar or metric row
that reflows on mobile.

**Source**: #3096 review (board mobile defects M1–M2).

---

## `triggerAndWait` on a SWEEP waits for the fan-out, not for the work

**Context**: an e2e asserting that a Subiekt model product carries the VAT rate
its members agree on (#3365). The spec triggered `master.product.syncAll` via
`jobs.triggerAndWait`, then read the product.

**Problem**: it failed with "the model-key branch is not resolving" against a
branch that was resolving perfectly - the rate landed about ninety seconds
later. A budgeted sweep's job is to ENQUEUE children (#2218/#2593); the
per-product syncs that actually read the rate drain afterwards, behind whatever
the stack already had queued. `triggerAndWait` returns when the PARENT
succeeds, and the parent succeeding means the children were enqueued. The
failure message named the wrong culprit with total confidence, which is the
expensive part: ten minutes went into reading an adapter that was correct.

**Rule**: after triggering a sweep, POLL for the effect rather than reading it
once. Key the poll on the marker that says the work HAPPENED (a `*ReadAt`
column, a status transition) rather than on the value, so an honest "the master
answered and named nothing" ends the poll instead of spinning it out. This
applies to every `master.*.syncAll`, `master.product.reconcile` and
`*.statusSync` trigger - anything whose handler fans out.

**Applies to**: `apps/e2e/**` specs that call `SyncJobs.triggerAndWait` with a
sweep job type.

**Source**: #3365.

---

## A shared e2e fixture picker that pages BEFORE it filters answers about the wrong catalogue

**Context**: `pickDriverProduct` in `apps/e2e/src/support/order-synthesis.ts`
listed `{ limit: 50 }` across every connection and then filtered by the
connection it had been handed.

**Problem**: on a stack whose catalogue is mostly another master's, every
candidate fell off the end of page one, and `synthesizeOrder` threw "found no
catalogue product with a priced, EAN-complete variant" about a catalogue that
had six of them. The error was about the pager, and it read as being about the
data.

**Rule**: when a support helper filters a paged read by a field the API can
filter on, pass the filter to the API. A post-page filter turns "which page did
this land on" into the answer, and the resulting failure message describes the
operator's data rather than the query.

**Applies to**: `apps/e2e/src/support/**` helpers that call a `list()` and then
narrow the result.

**Source**: #3365.

---

## A push plan built from pre-rebase subjects silently drops commits made after it

**Context**: the pack-bench stack (#3330-#3439). After rebasing fourteen
branches, a script remapped each branch tip to its new sha by matching the
commit SUBJECT recorded before the rebase, then force-pushed each one.

**Problem**: two commits authored AFTER the boundaries were recorded - a lessons
entry and ten web-test fixes - sat above the matched tip, so they were never in
the plan and were never pushed. Everything reported success: fourteen `ok` rows,
every lease honoured, no error anywhere. CI then ran against a head that
predated the fixes, and the ten failures it reported had already been fixed
locally, which reads as "the fixes did not work" rather than "the fixes are not
there".

**Rule**: a push plan is a snapshot, and anything committed after it is outside
it. Either build the plan immediately before pushing, or - better - assert
afterwards that the working branch's own `HEAD` equals what was pushed for it,
since that is the one boundary a subject match cannot get wrong (the topmost
branch's tip is the only one that keeps moving while work continues). `git log
origin/<branch>..HEAD` answering non-empty after a push meant to be complete is
the check; it costs one command and it is the difference between reading CI as a
result and reading it as a stale artefact.

**Applies to**: any scripted multi-branch push, especially in a stacked-PR flow
where the tip branch is also the working branch.

**Source**: #3439 (the pack-bench stack), 2026-09-23.

---

## Shared UI primitives take `tone`, not `variant` - `tsc -b` catches it, a fast visual skim does not

**Context**: building the order-notes panel (#3531/#3533), copying an
`order-hold-panel.tsx`-style `<Button tone="secondary">` usage from memory
rather than re-reading the component.

**Problem**: `Button` (`apps/web/src/shared/ui/button.tsx`) exposes
`ButtonProps.tone: ButtonTone`, not `variant` - a prop name common enough in
other component libraries that writing `<Button variant="ghost">` compiles
under a loose editor but fails `tsc -b` with a real type error (an unknown
prop, since `ButtonHTMLAttributes` has no `variant`). The same session also
mis-guessed `TimeDisplay`'s `value` prop (it is `iso`) and rendered
`<ReadOnlyLock message="...">`, standalone, as if it were a lock icon with a
tooltip - it is a WRAPPER (`{ active, message, children }`) that always
renders its children and dims them only when `active`, the
`order-hold-panel.tsx` precedent for how a demo-read-only affordance stays
visible-but-locked rather than disappearing.

**Rule**: before reusing a shared `shared/ui/*` primitive by name-recall,
open the file and read its prop interface - do not infer it from a sibling
component's *usage* site, which shows only the props that call site happened
to set. `pnpm type-check` (never `tsc --noEmit` on a hand-picked file) is
what actually catches a wrong prop name; a subjective "looks right" pass over
JSX does not, because a misnamed prop on an untyped-looking spread often
renders as if it worked and simply drops the value.

**Applies to**: any new component consuming `apps/web/src/shared/ui/*`
primitives, especially `Button`, `TimeDisplay`, `ReadOnlyLock`.

**Source**: #3507 (Pilot G03 - orders list search/notes/tags/export), 2026-09-28.

---

## A test fixture that contradicts the call under test passes until a guard is added

**Context**: ADR-074 gained a rule that a parcel cannot be made exclusive
without an assigned packer (#3360).

**Problem**: four cases in `fulfillment-worklist.service.spec.ts` asked for
`selfServeEligible: false` against `workAt()`, whose default is
`assignedToUserId: null` - so every one of them was asserting behaviour for
"exclusive to nobody", the state the new guard forbids. They had passed for
years because nothing checked the combination, and they all failed the moment
something did. The same shape as the #2380 entry below, arriving from the other
direction: there a fixture described a state the code could not produce, here a
fixture described one the code should not accept.

**Rule**: when a shared fixture factory has a permissive default, a case that
overrides one field and leaves the rest is asserting about whatever the default
happens to be - which is fine until that combination acquires a meaning. On
adding a cross-field rule, grep the fixture's own default for the other side of
it rather than waiting for the suite; and repair such a case by giving it a
fixture consistent with its own call, never by relaxing the new guard. The
lost-race case here is the worked example: its premise is that its own
`assignToPacker` lost, so the honest re-read is a row assigned to somebody else,
which is both more realistic than the unassigned row it had and the shape the
rule needs.

**Applies to**: any spec suite built on a `makeX(over)` factory — and any hand-written fixture of a
stored document (an `orderSnapshot`, a payload), which must be copied from the producer's type, not
from the reader under test.

**Source**: #3360, 2026-09-23. Recurred in #3507 G03-11: `order-export-columns.spec.ts` put
`currency` at the snapshot's top level, where `readTotals` wrongly looked, instead of on `totals`
(`OrderTotals.currency`) where every producer writes it — so the export's Currency column was empty
for every real order while the spec stayed green.

---

## A stacked branch that will not merge may be a parallel lineage, not a stale copy

**Context**: the pack-bench stack (#3330-#3439). `#3386` reported
`mergeable_state: dirty` and the three PRs above it `unknown`, because GitHub
cannot evaluate past a base that does not merge. A three-dot merge preview
reported 19 conflicting files.

**Problem**: the obvious reading - "the top was cut before the review fixes
landed below, so bring the base up" - was wrong, and acting on it would have
been destructive. The merge base between the two halves was the FIRST commit of
the whole stack, and the upper half's twelve commits were its own pre-review
versions of the same twelve features the lower half carried in twenty-three
(original plus fixes). Bringing the base up would have applied every one of
them twice; that is why nineteen files conflicted rather than two or three.

**Rule**: when a stacked branch will not merge, find the merge base between the
two sides before choosing how to reconcile them. A base at or near the stack's
root means the branches are parallel lineages of the same work, and the answer
is a rebase onto the reviewed lineage that DROPS the duplicated commits, never
a merge. Resolve each conflict by asking which side is a SUPERSET rather than
which is newer: a review fix is usually an addition to the same region, so
"take mine" is how one gets reverted silently. Where both sides fixed the same
thing differently, merge the two intents rather than picking a side.

**Applies to**: any stack of PRs whose lower half has been force-pushed with
review fixes.

**Source**: #3439 (the pack-bench stack), 2026-09-23.

---

## Run the gate AFTER a rebase - a clean replay is not a result

**Context**: the same rebase - 64 commits replayed with nine hand-resolved
conflicts, reported as `Successfully rebased`.

**Problem**: it was not successful. A conflict marker had reached a commit, and
two test assertions named a refusal reason the code cannot return - both halves
of the stack had added the same guard and named its refusal differently, so
unifying the name left the reopen tests asserting a value the reopen union does
not carry. `toMatchObject` with a string literal is not checked against a
union, so `tsc` passed and those tests would have failed only when somebody ran
them. A third defect was the rebase's own doing: a migration renumber authored
late replayed in date order, dozens of commits after the one that CREATES that
migration, silently reinstating the timestamp collision a reviewer had blocked
on.

**Rule**: after any rebase, run the full gate and redeploy before claiming it
worked - lint, type-check, and whatever live verification the change has. Then
re-read the ORDER of the replayed commits: one authored late but belonging
early lands in the wrong place, and that failure is a property of the stack
rather than of any file, so no per-file check finds it. `GIT_SEQUENCE_EDITOR`
pointed at a script folds it back where it belongs without an interactive
editor.

**Applies to**: any rebase of more than a handful of commits.

**Source**: #3439, 2026-09-23.

---

## A client-side gate needs a permission the role can actually hold

**Context**: #3424. The pack bench's two write controls - `Claim this parcel` and `Take next task` -
were gated on `useWriteAccess('orders:write')`. The routes behind them are
`@Roles('admin', 'operator', 'packer')` and work correctly for a packer.

**Problem**: `ROLE_PERMISSIONS.packer` was `[]`, deliberately, on the reasoning that granting a
permission "merely to populate the Record" would light up a nav surface a packer must not see. So
both controls rendered **zero times for the only role that would press them**, while the API
accepted that role perfectly well. Nothing failed: lint, type-check and the whole unit suite were
green, because a control that never renders breaks no assertion. It surfaced only when a live E2E
state tried to click one and found `count: 0`. An empty permission row is not automatically a
narrower role - here it was a broken one.

**Rule**: when a control is gated client-side, check that the ROLES allowed by the route behind it
can hold the permission the gate reads. If none can, the control is dead code that type-checks.
Where the existing permissions are all too wide (as `orders:write` was), add a narrow one scoped to
that surface and keep the roles holding it identical to the route's own `@Roles` list - the
permission gates the control, the decorator gates the route, and a UI that hides what the route
allows is the same class of defect as one that offers what the route refuses.

**Applies to**: `apps/web/**` `useWriteAccess` / `usePermission` call sites;
`libs/core/src/users/domain/types/role.types.ts`.

**Source**: #3424 (`bench:write`), ADR-071.

---

## When you cannot run the suites, grep for the assertions type-check cannot see

**Context**: #3424 and the #3415 review, developed on a machine that cannot sustain `pnpm test`.
The gate was `pnpm lint`, `pnpm type-check`, `pnpm check:invariants` and a live E2E sweep.

**Problem**: `tsc` catches a widened INTERFACE at every consumer, so adding a field to
`FulfillmentWork` failed loudly in three fixtures and was fixed. It cannot see a widened VALUE
asserted at runtime: changing `ROLE_PERMISSIONS.packer` from `[]` to `['bench:write']` type-checks
cleanly and breaks `expect(ROLE_PERMISSIONS.packer).toEqual([])` in a tripwire spec written
specifically to catch that change. Found by grep during a pre-review sweep, not by the gate.

**Rule**: after widening any exported VALUE - an `as const` array, a `Record` row, a DTO's projected
field set - grep the spec files for a runtime equality on it before claiming the change is verified:
`toEqual(`, `toHaveLength(`, `toStrictEqual(` naming the identifier or its container. Check the same
way for a DTO that SPREADS a widened entity, which silently puts the new field on an API response no
type error will report. State in the PR that the suites were not run, and name what was run instead.

**Applies to**: any change to `role.types.ts`, `*Values` arrays, `ROLE_PERMISSIONS`, or a domain
entity's constructor, made without running `pnpm test`.

**Source**: #3424, #3415 review.

---

## A claim about a dependency's internals must be read against the installed version

**Context**: #2957 split a paginated read into a fast page and a separate total. The change had to
say why `findMany` was left on a single `getManyAndCount()` rather than composed from the two new
methods, and the answer given was TypeORM's `lazyCount` fast path: `getManyAndCount` supposedly
infers the total with no count query at all when a page comes back short, so composing would add a
statement on every small install.

**Problem**: there is no such fast path. The pinned version is `typeorm@0.3.17`, where
`getManyAndCount` awaits `executeEntitiesAndRawResults` and then `executeCountQuery`,
unconditionally and sequentially - and the identifier `lazyCount` does not appear anywhere in the
installed package. The claim reached **eight code comments, one engineering standard, and the PR
body** before a reviewer opened the file. It was not a typo: it was load-bearing, cited as the third
of four "not negotiable" properties of the repository shape, and it would have governed every future
paginated read in the codebase. It also pointed the wrong way - because the count ALWAYS runs, the
true reading is an argument FOR moving it off the page's critical path, which is the change being
made.

The plausibility is the hazard. `lazyCount` is exactly what such an optimisation would be called,
the behaviour is exactly what a reasonable ORM might do, and no test can fail over a comment.

**Rule**: before a claim about third-party runtime behaviour justifies a design decision, open the
implementation at the pinned version and quote it. `node_modules/.pnpm/<pkg>@<version>/node_modules/<pkg>/...`
is two commands away, and `grep -rl <identifier>` over the package settles whether a named mechanism
exists at all. The version matters: a behaviour documented on a project's website is documented for
its current release, not for the one in `pnpm-lock.yaml`. Where the claim survives review, cite the
version in the comment (`Read against typeorm@0.3.17: ...`) so the next reader knows what was
checked and when it stops being true.

**Applies to**: any code comment, docblock or engineering standard that asserts what a dependency
does internally - ORM query builders, HTTP clients, query caches, validation pipelines. Especially
where the assertion is the stated reason for a structural choice.

**Source**: #2957 (review round 2), which corrected all nine sites.

---

## Never derive a currency-conversion rate by dividing two figures that don't share a population

**Context**: wiring the ADR-064 display-currency picker to figures beyond the one the backend
actually converts (GMV). `SalesAnalyticsHeadline.displayCurrencyConversion.convertedRevenue` is a
real, backend-computed converted number for GMV — it looked reasonable to derive an implied
exchange rate as `convertedRevenue / revenue` and apply that rate client-side to every other
same-currency figure (Net sales, AOV, median, cancelled value, the channel table, Top Products).

**Problem**: in "current rate" mode, `convertedRevenue` is not `revenue` converted — it is `revenue`
(the stamped bucket) PLUS the separate `unconvertedValue` pool (not-yet-stamped or prior-era money),
both converted and summed (`SalesAnalyticsController.buildNativeCurrencyAmounts`). The two addends
come from different populations of orders, so `convertedRevenue / revenue` is not the real exchange
rate — it's contaminated by however much unconverted money happens to exist that day. This shipped
briefly and produced a real wrong number in review: 29 000 PLN rendered as ~20 000 "EUR" instead of
the correct ~6 700 EUR (a genuine rate is ~0.23, the derived one came out ~0.69). A wrong number that
looks plausible is worse than an honest gap, because nothing about the UI signals it's wrong.

**Rule**: never derive a rate, ratio, or multiplier from two aggregate figures unless they are
guaranteed to sum over the *exact same population* of rows. When a backend field converts figure A
but not figure B, and A and B don't share a population, there is no safe client-side shortcut —
either extend the backend to convert B directly, or leave B in its native currency with an honest
"not converted yet" state. Record the rejected shortcut in code (see
`display-currency.lib.ts`'s "REJECTED APPROACH" doc comment) so a later contributor doesn't
reach for the same shortcut without reading the history first.

**Applies to**: any client-side derivation over a backend aggregate that mixes more than one
population (e.g. a stamped bucket + an unconverted/unresolved bucket) — currently
`apps/web/src/features/analytics/lib/display-currency.lib.ts` and its four consumers
(`AnalyticsKpiStrip`, `ChannelSalesTable`, `ProductSalesTable`, `AnalyticsConvertNote`).

**Source**: PR #2781, epic #2452 (ADR-064 display-currency conversion)

---

## A `@Global()` module publishes its EXPORTS, and an optional token hides the host that forgot it

**Context**: wiring OpenLinker's fulfilment router (#2408). The router is resolved through a token
bound host-side in a `@Global()` module, and injected by `OrderIngestionService`, which is declared
in `OrdersModule`.

**Problem**: three ways to wire it that all type-check, all pass unit tests, and all do nothing.

- **`providers` without `exports`.** `@Global()` publishes a module's *exports*, not its providers.
  Without the `exports: [TOKEN]` line the token is invisible outside the module, so the injection
  resolves from somewhere else or not at all.
- **Importing the bare `PluginRegistryModule`.** It is a `@Module({})` shell with a static
  `forRoot`; importing the class yields an *empty* module, so any token a plugin exports through it
  never resolves. Calling `forRoot` a second time is worse - it double-registers every plugin. The
  established route is the HOST's own `IntegrationsModule` wrapper, which re-exports it.
- **`@Optional()` on a token whose absence is a valid state.** A router-less install is a silent,
  fully-specified pass-through, so a host that FORGOT the binding is indistinguishable from one
  deliberately running without a router - and nothing fails to say so.
- **Importing a host WRAPPER that re-exports nothing.** This is the one that actually shipped, and
  it shipped because the bullet above generalises and the generalisation is false. `apps/api`'s
  `IntegrationsModule` really does re-export `PluginRegistryModule`; `apps/api`'s `InventoryModule`
  imports core's module for its two controllers and declares **no `exports` array at all**. Both are
  "the host's own wrapper", and only one of them hands you a token. Read the wrapper's `exports`
  before importing it for a token - never infer it from a sibling wrapper's behaviour.

**Rule**: a `@Global()` binding module must `exports` its token, and must import the host's
`IntegrationsModule` rather than `PluginRegistryModule`. Make the injection **required** whenever
the degenerate behaviour is silent, so a missing binding is a boot failure rather than a feature
that quietly does nothing - and pin it with a spec that resolves the token from the CONSUMING
module's injector (`app.select(OrdersModule).get(TOKEN)`), never the root injector, which passes
even when the consumer cannot see it.

**No unit test can catch any of this, which is the half that decides the gate.** `pnpm test` never
builds the Nest graph and the pre-commit hook runs no integration tests, so a required-injection
wiring error passes lint, type-check, `pnpm test` and the whole commit path, then fails EVERY
integration suite in the app at boot. For a change whose subject is host-side DI wiring, the
integration suite is the gate rather than an extra - run the relevant int-spec with
`--runTestsByPath` before calling the work done, and if Docker is down, say the gate did not run
instead of reporting the unit gate as if it covered this.

**Applies to**: any `@Global()` provider binding in `apps/api/src/**` or `apps/worker/src/**`; any
core service injecting a token a host supplies.

**Source**: #2408. `/tech-review` and `/pre-implement` both flagged the first three traps before
implementation; the fourth was found only by running the int-spec, after CI went red on a diff whose
unit gate was green.

---

## A schema assertion must be written against what Postgres RENDERS, not what you typed

**Context**: #2727 added `CHK_shipment_lines_capacity` to
`fulfillment-work-migration-parity.int-spec.ts`, asserting each clause is present and — the point of
the exercise — that `"shippedQuantity" <= "quantity"` is **absent**, because that clause looks like a
missing invariant and is in fact a trap (re-ingestion and the dispatch retry both exceed the frozen
`quantity` in ordinary operation).

**Problem**: `pg_get_constraintdef` renders an all-lowercase identifier **unquoted** and a camelCase
one quoted, so the constraint reads `((quantity >= 0) AND ("shippedQuantity" >= 0) …)`. The positive
assertion for `'"quantity" >= 0'` failed loudly, which was fine. The **negative** assertion was
written `not.toContain('"shippedQuantity" <= "quantity"')` — a string Postgres can never emit — so it
was a check that COULD NOT FAIL. Had someone later "completed" the constraint, the guard protecting
that decision would have passed happily.

A positive assertion that is spelled wrong fails and gets fixed. A negative one spelled wrong is
indistinguishable from a passing test forever.

**Rule**: when asserting on a catalogue-rendered string (`pg_get_constraintdef`, `pg_indexes.indexdef`,
`information_schema` defaults), copy the expected substring from a REAL rendered value rather than
from the DDL you wrote. For a `not.toContain`, additionally prove the assertion can fail — flip it to
`toContain` once against a schema that really has the clause, or assert a sibling substring you know
is present — before trusting it.

**Applies to**: `apps/api/test/integration/fulfillment-work-migration-parity.int-spec.ts` and any
future schema-parity spec; more generally any negative assertion over a normalised string.

**Source**: #2727.

---

## A branch-1 shipment row is unique per (order, connection, direction) — seed history with provider ids

**Context**: #2727's backfill int-spec seeds a cancel-and-reissue history — two or three shipments for
one order — and ran them through the real migration.

**Problem**: every seeded row left `providerShipmentId` NULL, so the second insert violated
`UQ_shipments_branch_one_per_order_conn` (#2373), which is
`UNIQUE (orderId, connectionId, direction) WHERE "providerShipmentId" IS NULL`. The index was right
and the fixture was modelling the wrong thing: a branch-1 row is the ONE observed projection of an
OMP-fulfilled order, and there cannot be two. A cancel-and-reissue is two real dispatched labels,
each with its own carrier-assigned id.

**Rule**: when seeding more than one `shipments` row for a single `(orderId, connectionId, direction)`,
give each a distinct `providerShipmentId`. A NULL there is a positive claim that the row is the
branch-1 projection, not merely an unset column.

**Applies to**: any int-spec inserting into `shipments`.

**Source**: #2727 / #2373.

---

## A cross-table FK needs matching column TYPES, and only the parity spec will tell you

**Context**: #2727 added `shipment_line_events.shipmentLineId` referencing `shipment_lines.id`.

**Problem**: the child column was declared `text` by analogy with its sibling
`shipment_lines.shipmentId` (which is correctly `text`, because `shipments.id` is an
`ol_shipment_*` internal id). But `shipment_lines.id` is a generated **uuid**, so Postgres refused the
constraint outright: `foreign key constraint "FK_shipment_line_events_line" cannot be implemented`.
Nothing else in the tree would have caught it — the integration harness builds schema by
`synchronize`, which creates no FKs at all, so every other int-spec passed.

**Rule**: when adding an FK, check the referenced column's type at its declaration rather than
inferring it from a neighbouring column, and add both tables to
`fulfillment-work-migration-parity.int-spec.ts` — it is the only thing in this repository that runs a
migration.

**Applies to**: any new migration declaring a `REFERENCES` clause.

**Source**: #2727.

---

## Before a surface asserts a behaviour, read the code that implements it

**Context**: redesigning the three sales-document surfaces (#2513). The design was worked out from
the architecture prose, the ADRs, and screenshots of the live pages. Four independent review passes
were then run over the result, one per flow.

**Problem**: the prose was accurate and the design was still wrong, because prose describes intent
while a surface makes claims. Six of them could not be supported:

- a three-step progress trail through a fiscal printer, which OpenLinker cannot observe at all - the
  printer sits below the middleware boundary, which is why #1910 was closed;
- "safe to leave this page", on a path where the adapter is called **inline**, so closing the tab
  cuts the request off;
- "buyer copy: emailed", which no shipped adapter reports;
- an authority-clearance state on a **fiscal receipt**, whose status terminalises at `registered`
  with no authority rung at all;
- a time estimate ("usually under a minute") derived from an adapter constant that never reaches
  the frontend;
- "setting both defaults is normal", when the evaluator routes at that tier only where there is
  exactly **one** default, so setting both holds every non-matching order.

The same pass also invented a third status vocabulary while two already shipped, and re-derived a
block reason the backend persists - printing `no rule for PL` over an entirely different cause.
The most useful signal was that the surface's own annotation claimed a change ("the template now
only appears where a market has no rules") that had never been built.

**Rule**: a user-visible claim about a decision must be **derived from the function that makes the
decision**, not restated beside it. Concretely, before writing a state, a label, or a reassurance:
open the evaluator, the port, or the badge component that owns it; check what the type can actually
express (an axis that does not exist cannot be rendered); and where the claim depends on a contract
gap, mark it as a prerequisite instead of writing the copy as if the gap were closed. If a surface
must state an outcome, compute it from the same code path the backend runs rather than writing the
sentence by hand - the mockup does this for its routing verdicts, which is what caught that Poland
issues nothing.

**Applies to**: any operator-facing surface that reports a domain decision or a provider lifecycle -
`apps/web/src/features/**`, design mockups under `docs/plans/mockups/`, and the ADRs that specify
them.

**Source**: #2508, from the four review passes on #2513; the decisions they produced are
[ADR-065](./architecture/adrs/065-sales-document-read-surface.md),
[ADR-070](./architecture/adrs/070-sales-document-market-discovery.md), and the amendments to
[ADR-041](./architecture/adrs/041-sales-document-routing-policy.md) and
[ADR-042](./architecture/adrs/042-fiscalization-capability.md).

---

## An id is assigned before its transaction commits, so id order is not visibility order

**Context**: designing the reader contract for ADR-049's durability spine — how a consumer advances
through a table of work rows or events without missing any.

**Problem**: the obvious cursor is a scalar `WHERE id > :cursor ORDER BY id`. It is wrong on any
table written inside a transaction. A sequence (or ULID) hands out the id at **insert** time, but
the row becomes visible at **commit** time, and those orders differ: transaction A can take id 100,
transaction B take id 101 and commit first. A reader that sees 101 and advances its cursor past it
will **never** see 100 — it committed into a position the reader has already passed. The loss is
silent, permanent, and invisible to a lag metric, because the row is not late; it is simply behind
a cursor that already moved.

**Rule**: never advance a durable read cursor on a scalar monotonic id alone. Use a composite cursor
read below a **visibility barrier** set at the oldest still-in-flight transaction (in Postgres,
derived from the active-transaction horizon), so the reader never crosses a position an open
transaction can still fill. If a scalar cursor is genuinely unavoidable, the reader must tolerate
re-reading a bounded window and dedupe on a business-derived identity — never on the id.

**Applies to**: any polling reader over a transactionally-written table — `sync_jobs`, the
`destination_taxonomy_sync` frontier, and any future outbox/event log. Not applicable to Redis
Streams ids, which are assigned by a single-threaded server at write time with no commit phase.

**Source**: [ADR-049](./architecture/adrs/049-durability-spine-and-domain-event-contract.md)
decision 3 (#2165, epic #2162)

## Never write a control character as a raw byte in source - escape it, or the file stops being reviewable

**Context**: `libs/integrations/eparagony/src/domain/policies/document-token.policy.ts` joined the parts of a vendor idempotency key with `0x00`, written as three literal NUL bytes inside a template literal (and inside the comment describing them) rather than as `\0` escapes.

**Problem**: git classifies a file containing a NUL byte as **binary**. The file rendered as `Bin 0 -> 2999 bytes` on GitHub - no diff, no reviewable lines, and no way to resolve a merge conflict in it. It happened to be the one file deriving the key that stands between a retried fiscal-registration POST and a second real registration, i.e. exactly the file a reviewer must be able to read. Local tooling gave no signal at all: it compiles, lints, and passes tests, so the defect only surfaced in review.

**Rule**: write control characters as escapes (`\0`, `\u0000`, `\x1b`) - the emitted bytes are identical, so there is never a runtime reason to prefer the raw byte. `scripts/check-nul-bytes.mjs` (in the `check:invariants` chain) now fails `pnpm lint` on a literal NUL in any text file in the tree, so this cannot reach review again. If you need a genuinely binary fixture, give it a binary extension so it falls outside the guard's extension list rather than allowlisting a `.ts` file.

**Applies to**: every tracked text source file; especially any policy/derivation file whose reviewability is the point.

**Source**: PR #2137 (finding B1), guard added in the same PR.

## DOMPurify is LOSSY under happy-dom, not absent - so a rendered-HTML assertion there proves nothing

**Context**: `apps/web` runs `vitest` on `happy-dom` (`apps/web/vite.config.ts`). ADR-046 introduced `shared/ui/rich-text-view.tsx`, which sanitizes stored description HTML with DOMPurify before rendering it.
**Problem**: under happy-dom DOMPurify reports `isSupported: true` and `document.implementation.createHTMLDocument` exists, so nothing looks wrong - but `sanitize('<p>a</p>')` returns `'a'`. Block tags are silently stripped, a `<ul>` renders as bare text, and in an earlier probe a `<script>` element was left standing while an `<a href>` lost its href. DOMPurify's own README says happy-dom "is not considered safe at this point"; this is what that means in practice. The trap is the direction of the failure: a page test asserting "the description renders" can PASS on the surviving text while proving nothing about the sanitizer, and a test asserting real markup fails for a reason that has nothing to do with the component.
**Rule**: assert markup fidelity and sanitizer behaviour ONLY in a suite carrying `/** @vitest-environment jsdom */` - today `shared/ui/rich-text-view.test.tsx`. In a page test on happy-dom, assert that the value went through the primitive (`.rich-text-view` present, the text content visible, and no literal `<p>` reaching the operator) and say in a comment where the real assertion lives. Do NOT switch a whole page suite to jsdom to get one assertion: `product-detail-page.test.tsx` was tried that way and six unrelated tests began timing out at ~1000 ms, because the suite was written against happy-dom's timing. And never "fix" a failing sanitizer assertion by loosening the sanitizer - it fails lossy, not open, so production in a real browser is unaffected.
**Applies to**: `apps/web/src/**/*.test.tsx` that render `RichTextView` (or any DOMPurify consumer), and `apps/web/src/shared/ui/rich-text-*.test.*`.
**Source**: #2199 / #2200 under [ADR-046](./architecture/adrs/046-adapter-declared-description-format.md).

## A marketplace's accepted HTML is a grammar, not a tag list - and Allegro publishes neither

**Context**: `sanitizeAllegroDescription` (`libs/integrations/allegro/src/infrastructure/util/`) filtered PrestaShop TinyMCE descriptions down to what its author believed Allegro's `description.sections[].items[].content` accepts, using a flat `ALLOWED_TAGS` set.
**Problem**: the set was wrong in both directions and had been shipping 422s. Allegro accepts exactly `h1 h2 p ul ol li b`; the allowlist additionally admitted `br strong i em u`, and a special case actively normalised every self-closing variant to `<br>` before passing it through, so we deliberately emitted a tag Allegro rejects. Worse, even the correct seven tags are not enough: the validator is **context-sensitive**, so a flat list still passes `<h1><b>x</b></h1>` - which TinyMCE really produces and Allegro really rejects. None of this is documented by Allegro; the grammar is reconstructible only from validator rejection messages in the `allegro/allegro-api` tracker, where one payload can produce two opposite allowed sets (`Błędny tag "strong", dozwolone są: {b}` and `Błędny tag "b", dozwolone są: {h1, h2, p, ul, ol}`, both in #9714).
**Rule**: never model a destination's accepted markup as a flat allowlist, and never as a regex private to one adapter - a flat list cannot express a rule like "a heading takes no formatting", so it passes markup the platform rejects while looking correct in review. Before widening an allowlist, ask what evidence backs the new tag: where the platform publishes no list, the only evidence is a rejection message, so pin the exact set in a spec and make any widening a deliberate test change. Prefer *converting* a rejected tag over stripping it, so the operator's formatting survives in some form. The canonical per-destination grammars and the contract that expresses them live in [ADR-046](./architecture/adrs/046-adapter-declared-description-format.md) - do not copy them back here.
**Applies to**: any destination that accepts a markup subset - `DescriptionFormat` declarations in `libs/integrations/*/src/infrastructure/adapters/`, and `applyDescriptionFormat` in `libs/core/src/listings/application/services/`.
**Source**: [ADR-046](./architecture/adrs/046-adapter-declared-description-format.md), #2193 epic (#2194 / #2196 / #2197). Evidence: `allegro/allegro-api` #11708 (2025-06-24), #9714 (2024-08-22), #10656 (2025-01-13), #3856.

## A destination that never returns an error can still be silently discarding your formatting

**Context**: the Erli adapter sends `description` as a flat string (`erli-product.types.ts`, `flattenDescription`) with no allowlist, no attribute stripping and no length cap - the only destination in the repo with zero description hygiene. The initial read of that gap was "this risks 4xx".
**Problem**: that read was wrong, and the truth is harder to notice. Erli's API doc describes two paths: a structured `description.sections` tree restricted to nine tags (`h1 h2 h3 p b br/ ol ul li`, attributes forbidden, `<br/>` self-closing only), **and** a plain-text HTML field with no tag restriction whose content is *silently converted* into that structure - *"opis przesłany jako tekst po konwersji będzie wyglądał inaczej"*, with images relocated to their own paragraphs. We are on the second path, so the operator never sees an error and never learns their formatting changed. Absence of failures had been read as evidence of correctness.
**Rule**: before concluding a destination tolerates your payload, find out whether it *rejects* malformed markup or *rewrites* it. A rewriting destination needs the same declared format as a rejecting one; the difference is only which of availability or fidelity you lose. And when a platform ships real documentation, read it before reconstructing behaviour from observation - Erli's list is published, unlike Allegro's. Probing endpoints is the fallback, not the first move: `erli.dev` and `docs.erli.dev` do not resolve and `developers.erli.pl` redirects to the storefront, but the doc is served from `erli.pl/svc/shop-api/doc/`.
**Applies to**: `libs/integrations/erli/**`, and any new destination whose write path lacks an allowlist.
**Source**: [ADR-046](./architecture/adrs/046-adapter-declared-description-format.md), #2193 epic (#2196).
## A top-level value import between two barrels that reference each other's `*Module` class can crash NestJS boot even when the DI graph is acyclic

**Context**: #2157 (write-path guard) and #2156 (cross-capability gate) each added a top-level value import from `@openlinker/core/fiscalization` into a file exported from `@openlinker/core/invoicing`'s own barrel (`FISCAL_REGISTRATION_SERVICE_TOKEN` in `invoice.service.ts`; `toRegisterTransactionCommand` in `auto-issue-trigger.service.ts`). `fiscalization.module.ts` separately has a real, one-way `import { InvoicingModule } from '@openlinker/core/invoicing'` for its `@Module({ imports: [...] })` array — a documented, deliberate edge, with the reverse direction resolved lazily via `ModuleRef.get(..., { strict: false })` specifically so no NestJS DI cycle exists.
**Problem**: `type-check`, `lint`, every unit `.spec.ts`, and `check-cross-context-imports.mjs` all passed clean — none of them execute Node's module system, so none could see this. Only an actual `NestFactory.create(AppModule)` boot crashed, with "Nest cannot create the FiscalizationModule instance. The module at index [n] of the imports array is undefined." Root cause: `app.module.ts` requires `@openlinker/core/invoicing` first; loading it hits the offending file mid-barrel (before the barrel's own, later-exported `InvoicingModule`), which requires `@openlinker/core/fiscalization`; *that* barrel's `fiscalization.module.ts` requires `@openlinker/core/invoicing` back — landing on invoicing's own **still-partially-populated** `module.exports`, where `InvoicingModule` isn't assigned yet. `@Module({ imports: [...] })` decorator arguments evaluate once, synchronously, at class-definition time — not live bindings — so the `undefined` is captured permanently. The existing `ModuleRef` lazy-DI pattern (added specifically to avoid a cycle) broke the **NestJS dependency-graph** cycle only; the plain top-level imports left a genuinely different **CommonJS require-graph** cycle wide open one layer down, and nothing in the repo's invariant suite checks for that shape.
**Rule**: When context A's `*.module.ts` value-imports context B's `*Module` class for its `imports: [...]` array (a documented, allowed one-way edge per `docs/architecture-overview.md § Cross-context dependencies`), audit **every other file B exports** for a top-level value import back into A — even a single Symbol token or a plain function counts, and `import type` does not help if the *value* is genuinely needed at runtime (a lazy `require()` inside the consuming method does; type it via a **named**, never wildcard, `import type { X as XType } from '@openlinker/core/B'` + `typeof XType` cast, so `check-cross-context-imports.mjs`'s wildcard ban and `consistent-type-imports`'s inline-`import()` ban both stay satisfied). Prove the fix with an actual boot, not just `type-check`/`lint`/unit specs — none of those execute the module graph. A throwaway script works when Testcontainers integration tests aren't available: `NestFactory.create(AppModule, { abortOnError: false })` against a deliberately-unreachable DB/Redis host still reaches (and, before the fix, crashes on) module construction, well before any real connection is attempted.
**Applies to**: any pair of core contexts where one's `*.module.ts` imports the other's `*Module` class — check both directions' *other* files, not just the module files themselves, whenever adding a new cross-context symbol.
**Source**: #2154 epic Phase 4 live e2e (found the app couldn't boot at all on the demo stack); fixed by commit `cf55c4d4e`.

## A column written by a narrow out-of-band UPDATE must be excluded from the full-row upsert's write set

**Context**: `order_records` carries denormalized columns that no ingestion payload supplies and that a different context pushes in with a narrow `UPDATE` - `fulfillmentState` (a rollup over the order's shipments, written by `updateFulfillmentState`) and `cancelledAt` (written by `markCancelled`). `OrderRecordRepository.upsert` is a full-object TypeORM `save()`.
**Problem**: `toOrm` mapped `fulfillmentState` unconditionally while `persistOrder` never populated it (it is the 12th constructor argument and only 11 were passed), so every re-ingestion - a poll re-read, a webhook-triggered sync, a manual re-sync - wrote `null` over a committed `'dispatched'`. A dispatched order silently reappeared as not-shipped in the ship-by SLA buckets and the not-shipped list filter. The same class of defect had already been fixed for `cancelledAt` in the same method (#1984) and the exclusion comment sat three lines below the offending assignment.
**Rule**: When a column has a dedicated out-of-band writer, that writer must be its **only** writer: leave the ORM entity property unset in `toOrm` so TypeORM omits the column from the generated statement, and say so in a comment next to the columns that *are* mapped. Do not "fix" it by reading the row first and carrying the value onto the new instance - an unlocked upsert racing the out-of-band UPDATE still loses a value that commits between the read and the save. Pin it with a unit test asserting the property is `undefined` on the entity handed to `save()` **and** an integration test proving the committed value survives a second persist (a mocked spec cannot prove TypeORM really omits the column). Note the consequence: the record returned by the upsert reports such a column as `null` whatever the row holds, so a caller needing its live value must re-read. Sweep the **whole method**, not just the column you came for: #2101 excluded `fulfillmentState` and left its exclusion comment sitting directly *below* two more assignments with the identical defect (`syncStatus`, `syncAttempts`), which then needed #2140 - so re-read every remaining assignment and ask which out-of-band writer owns it, and keep the exclusions in one consolidated block rather than interleaved with the assignments, or the next author drops a fresh one into the gap. Two follow-on traps #2140 surfaced: (1) an excluded **array** column needs a `?? []` guard where `toDomain` reads it, because the update path has no `RETURNING` clause and hands the property straight back `undefined` - `null`able scalars were already guarded, so #2101 never hit it; (2) for a `NOT NULL` column, omitting it makes the insert depend on the DB `DEFAULT` (TypeORM emits `DEFAULT` for an `undefined` column on Postgres), so verify that default is actually guaranteed rather than reading it off the creating migration - `1770000000000` wraps its `CREATE TABLE` in `if (!table)`, so a schema first built by `synchronize` skipped it entirely and took the column from the ORM decorator instead. Declare the `default` on the decorator (it is what a synchronize-built schema, including the int-spec harness, uses) *and* assert it on the migration-built schema with an idempotent `ALTER COLUMN ... SET DEFAULT`.
**Two mechanisms, and which to reach for** (#2071): the exclusion above is *omission* - leave the property unset in `toOrm` and let TypeORM drop the column from a full-object `save()`. The second is *allowlisting* - replace the existing-row `save()` with an explicit `createQueryBuilder().update().set({ ...owned })`, naming only the columns this writer owns. Omission is the cheaper edit and the right default when the full-row `save()` is otherwise correct and only a column or two must be withheld. Allowlisting is worth its extra weight when the excluded set is large or load-bearing enough that "did anyone add an assignment?" needs a machine to answer: it pairs with a spec that reads `getMetadataArgsStorage().columns` for the entity and asserts every declared column falls into exactly one of an identity / owned / DB-managed group, so a newly-added column **fails the build** until someone decides who owns it - a guarantee omission cannot give, since omission is the absence of a line and nothing fails when the next author adds one. Do not "DRY" the allowlist's `.set({...})` literal into an object built from the constant: the literal is what gives TypeORM's key type-checking something to check, and the spec already asserts the two agree. Note also that allowlisting reintroduces trap (1) on the *insert* branch - an INSERT still writes every column, so a DB-stamped column omitted from the insert mapping comes back only if the driver returns the row; guard where the branch reads it rather than assuming, exactly as the update branch guards `RETURNING`.
**Applies to**: any repository whose `upsert`/`save` coexists with a narrow `UPDATE` writer on the same table - today `libs/core/src/orders/infrastructure/persistence/repositories/order-record.repository.ts` (`syncStatus`, `syncAttempts`, `fulfillmentState`, `cancelledAt`, and the six FX columns of #2135, by omission) and `libs/core/src/inventory/infrastructure/persistence/repositories/inventory.repository.ts` (`updatedAt` plus the row's identity columns, by allowlisting).
**Source**: #2101 (surfaced reviewing #2050 / ADR-040, which adopts the narrow-conditional-UPDATE shape for its own columns); the `cancelledAt` precedent is #1984; #2140 closed the same defect for `syncStatus` / `syncAttempts` in the same method; #2071 is the first use of the allowlisting mechanism, on `inventory_items`, where the excluded `updatedAt` feeds the propagation dedupe key.

## CSS truncation clips pixels, not the accessibility tree — an unbounded identifier inside a linkified first cell becomes the row link's spelled-out accessible name

**Context**: #2093 fell the Customers list back to `emailHash` when a projection carries no name. `DataTable` linkifies the FIRST cell whenever `rowHref` is set (`linkifyFirstCell = Boolean(href) && !expandable`), so that cell's text content *is* the row link's accessible name.
**Problem**: `emailHash` is a 64-character SHA-256 hex. `.data-table td .mono-text { max-width: 20ch; text-overflow: ellipsis }` made it *look* handled, so it read fine in review and in every DOM assertion — but a screen reader spells all 64 characters out, and the mobile card (`.data-table__card-title`, 13.5px/600, `word-break: break-word`, no cap) printed it as a multi-line bold hex blob. The test fixtures used 10-character stubs, so the whole class of defect was invisible to a green suite. The same file already applied the opposite rule two columns to the right, where the Copy button deliberately says the generic "customer ID".
**Rule**: When a raw identifier (hash, UUID, token) lands inside a linkified first cell or a card title, put `aria-hidden="true"` on the identifier and let a short human phrase carry the accessible name — and keep the full value reachable to a sighted operator with `title` (a `CopyableId` renders a `<button>`, which must not nest inside the row anchor; see the `cardView.title` entry below). Fixture the value at its **real** length: a shortened stub hides the truncation, the accessible name, and the card headline all at once.
**Applies to**: `apps/web/src/pages/**/*-page.tsx` first-column cells under `rowHref`, and their `*.test.tsx` fixtures.
**Source**: #2093 (found in review).

## A row-level UI label must state what is true of the row, never infer a deployment setting the row cannot observe

**Context**: #2093 labelled the nameless Customers row "Name not stored", reading it as evidence of `OL_STORE_PII=false`.
**Problem**: `CustomerIdentityResolverService` creates **every** projection with `firstName`/`lastName` null, and `OrderCustomerProjectionUpdaterService` backfills them only if an order later carries a shipping or billing name. So a nameless row is routine on a fully PII-**enabled** deployment. On the one page a compliance reviewer would open to confirm hash-only mode, the label was a false positive; to a support agent it read as "OL dropped the buyer's name".
**Rule**: Before writing a label that explains *why* a value is absent, trace who writes that column. If absence has more than one cause — and "not populated yet" almost always is one — state the observable row fact ("No name recorded") and leave the cause to the settings page that actually knows it.
**Applies to**: any operator-facing empty/fallback label in `apps/web/src/**`.
**Source**: #2093 (found in review).

## Interactive content in a `DataTable` `cardView.title` / `subtitle` is legal only while the table sets no `rowHref` — and assert `title.closest('a')` is null, because a rendered-and-present assertion passes on the broken shape

**Context**: Epic #2086 moved a shared, interactive identity cell (a name `<Link>` plus a Copy `<button>`) into the mobile card of three lists. `DataTableCard` wraps `title` + `subtitle` in the row's own `<Link>` **only when `rowHref` is set** (`apps/web/src/shared/ui/data-table.tsx`), so the same renderer is safe on one page and broken on the next.
**Problem**: #2090 (Invoices, which sets `rowHref`) shipped the desktop renderers straight onto the card. That nested an `<a>` and two `<button>`s inside an anchor — invalid HTML, and worse, the clicks bubbled to the card link: the PDF number navigated to the invoice instead of opening the PDF, and both Copy buttons copied **and** navigated away. Every test still passed, because the assertions were all "the link/button renders" — which is true inside a wrapping anchor. #2091 (Orders) then justified hosting the cell verbatim on the premise that the page passes no `rowHref`, with nothing pinning that premise: adding one later would reproduce the bug with a green suite. `rowHref` churned inside this very epic (#1826 dropped it from Shipments in favour of `expandable`).
**Rule**: Before putting a link, button, or any click handler in `cardView.title` / `subtitle`, check the same `DataTable` call for `rowHref`. If it is set, the card gets text-only renderers (share the label/format helpers so the two cannot drift). If it is not, pin the premise: assert `title.closest('a')` is null in the card test, and make the affordance a **works** assertion — click Copy and assert `writeText` received the value — never merely `toBeInTheDocument()`. See also *An "authenticates" assertion is not a "works" assertion* below.
**Applies to**: `apps/web/src/pages/**/*-page.tsx` passing `cardView` to `DataTable`, and their `*.test.tsx`.
**Source**: #2090 (bug shipped), corrected and pinned in #2091 review.

## Claim an ADR number from the "Reserved numbers" note, not from the last row of the index table

**Context**: #2066 authored three ADRs and numbered them 039/040/041 by reading the index table in `docs/architecture/adrs/README.md` and taking "last merged row + 1".
**Problem**: The index lists only **merged** ADRs; several are normally in flight. All three numbers were taken — 041 was already merged, 039 was claimed by #2014 **and already referenced by name six times from `docs/plans/implementation-plan-order-cancellation-record-state.md` on `main`**, and 040 was claimed by #2050. Merging would have silently repointed a live link on `main` to the wrong ADR. Compounding it, the branch had also deleted `main`'s ADR-041 row *and* the "Reserved numbers" note itself — removing the warning against the exact mistake, then making it. That was the third numbering collision in two days.
**Rule**: Before authoring an ADR, read `git show origin/main:docs/architecture/adrs/README.md | tail -12` — the last rows **and** the reserved-numbers note beneath them — and claim your number by adding it to that note in your PR. Never edit the README from a stale local copy; `git fetch origin main` first, because a stale copy silently drops other people's rows. When renumbering afterwards, **never blanket find-replace `ADR-0NN` across `docs/`** — other plans legitimately reference the real ADR at that number. Scope the replace to an explicit list of files your PR authored, then verify the untouched ones are byte-identical to `main`.
**Applies to**: `docs/architecture/adrs/**`, and any doc that references an ADR by number.
**Source**: #2066 (found in review). Mechanical enforcement tracked as #2082.

## A new authenticated principal must never land on `req.user` — `RolesGuard` default-allows every route without `@Roles()`

**Context**: #1032's planned pack station proposed a warehouse "device principal" placed on `req.user`, with an endpoint allowlist described in the design as "the security boundary".
**Problem**: `RolesGuard.canActivate` returns **`true`** when a route carries no `@Roles()` decorator (`apps/api/src/auth/guards/roles.guard.ts`), and it is a global `APP_GUARD`. So any principal that satisfies `JwtAuthGuard` and reaches `req.user` is authorized on **every undecorated route** — including the customers controller (buyer PII), products, inventory, webhooks and cursors. The allowlist would have been decorative. This is currently latent, not exploitable, only because every principal in the system today is an OL user with a role.
**Rule**: A non-user principal (device, station, WMS service identity, agent token) gets `@Public()` plus its own dedicated verifier, in its own controller — never `req.user`. This is the split MCP already uses (`mcp-transport.controller.ts` vs `mcp-tokens.controller.ts`, which documents it). Copying only the *storage* half of the `mcp_tokens` pattern (opaque prefix + SHA-256 + revoke) is not enough; the auth-model separation is the load-bearing half. Where a service identity genuinely suits an OL user, prefer a service-account user under the existing role ladder over a new principal type.
**Applies to**: `apps/api/src/**/http/*.controller.ts`, `apps/api/src/auth/**`, any PR introducing a new authentication path.
**Source**: #1032 planning (found in stress test); guard hardening tracked as #2079.

## A supplementary write added inside an existing per-item sync loop must degrade, never abort

**Context**: #2024 extends the existing #816 `marketplace.offer.statusSync` per-offer loop to also persist a commercial (price/quantity) observation, reusing the same fetched object rather than a second marketplace call.
**Problem**: The first cut called the new write unguarded inside the loop. A single throw (an unvalidated marketplace-supplied string hitting a `numeric` column, a unique-constraint race with a concurrent `refreshOne`) aborted every remaining offer's **status** update for that page too, and skipped the `nextOffset` cursor advance — so the next tick re-read the same page, hit the same poison offer, and wedged that connection's status sync permanently. The repo already had this exact precedent (the Smart-classification readback, "must not fail the offer-creation job") and repeated the mistake anyway.
**Rule**: When bolting a second, non-essential write onto an existing per-item loop, wrap it in its own try/catch that warn-logs and continues — never let it propagate into the loop's control flow. Verify with a test that asserts the *primary* write still happened and the cursor still advanced when the secondary write throws, not just that the secondary write's own effect is absent.
**Applies to**: any application service that adds work inside `libs/core/src/**/application/services/*-sync.service.ts`'s per-item loop.
**Source**: #2024 (found reviewing PR #2035).

## Guard a numeric field from untyped wire JSON with `typeof` + `Number.isFinite`, never a bare `=== undefined` check

**Context**: #2024's Erli adapter projected a marketplace price with `if (product.price === undefined) return null`.
**Problem**: A JSON `null` (not `undefined`) slips past that guard, and `null / 100` evaluates to `0` — persisting a fabricated `"0.00"` price for an offer that is not actually free. There is no finite check either: a non-numeric value produces `NaN`, and Postgres `numeric` accepts the string `'NaN'` silently, so it stores rather than erroring. Separately, `typeof x === 'number'` alone still admits `Infinity` — reachable from `JSON.parse('{"a":1e999}')` — so an `Infinity` quantity would pass too.
**Rule**: For a numeric value read off untyped wire JSON, guard with `typeof x === 'number' && Number.isFinite(x)`, and treat `null`/`undefined`/non-numeric/`NaN`/`Infinity` uniformly as "absent" rather than coercing to `0`. A sparse marketplace response must persist as "not reported," never as a fabricated zero — an operator cannot tell a real `0` apart from a missing read.
**Applies to**: any adapter mapping a numeric field from a raw marketplace/shop API response, especially one persisted downstream.
**Source**: #2024 (found reviewing PR #2035); the Allegro side of the same adapter pair needed the identical fix.

## Never copy another platform's `defaultRateLimit` figure — an uncalibrated manifest default is a silent throughput regression

**Context**: Each #1810 Phase 5 adopter wires its HTTP client to `HostServices.http`, and may declare an `AdapterMetadata.defaultRateLimit` as the fallback when a connection has no explicit `config.rateLimit`.
**Problem**: PrestaShop's `{ requestsPerMinute: 60, maxConcurrent: 4 }` is the only such default in the repo and it is calibrated for an operator's OWN shop webserver (#1815) — simultaneously the throughput bottleneck and busy serving customers. Copying that figure onto a *carrier/marketplace* platform reads as "conservative" but is a guess about someone else's quota, and it is not a soft ceiling: `requestsPerMinute` is minimum-interval spacing (capacity ~1, no burst) — and, since the registry became Redis-shared across every process/replica (#2015), that figure is now the true aggregate cap with nothing dividing it further. On InPost it would have capped a previously-unlimited path at 1 req/s — bulk shipment dispatch (N≤25, sequential, on the *interactive* request path) going from seconds to a ≥25 s floor, invisible until an operator noticed slow dispatch. WooCommerce declines a default too, for the adjacent reason (an unenforced default fabricates a "Default: 60" readout in the FE `RateLimitSection`).
**Rule**: Declare `defaultRateLimit` only with a **documented quota for that platform** to calibrate against. Absent one, ship none: the transport already respects a real limit reactively via `Retry-After` (`limiter.noteRetryAfter`), and an operator who hits one sets `config.rateLimit` per connection. State the omission and its reason in the manifest — the absence is a decision, and the next adopter will otherwise read it as an oversight and "fix" it.
**Applies to**: every `AdapterMetadata` in `libs/integrations/*/src/*-plugin.ts` as it adopts `host.http`.
**Source**: #1971 (found reviewing PR #1981, which had added the copied 60/4 to InPost).

## Assert `host.http.forConnection` in a spec when a client stops calling bare `fetch`

**Context**: #1810 Phase 5 replaces each plugin client's `fetch()` with an injected `fetchImpl`, guarded by an ESLint `no-restricted-globals` rule plus `scripts/check-outbound-http.mjs`.
**Problem**: Both guards only detect a *bare `fetch(`* in the scanned package. Once the client's own call site is `this.fetchImpl(...)` with a `?? globalThis.fetch` default, a regression that simply stops threading the transport (a dropped constructor argument, a new call site built without it) reintroduces the un-rate-limited bypass while lint stays green — the fallback is the bypass.
**Rule**: Every adopting package needs a spec asserting `host.http.forConnection` is called for each construction path (the capability-adapter factory *and* the connection tester), with exactly the arguments intended — a single-argument `toHaveBeenCalledWith(connection)` also pins that no manifest default is being passed. Prefer closing the gap at the type level over the spec alone where the client's own signature allows it: make the client constructor's `fetchImpl` parameter **required** (no `?? globalThis.fetch` default) rather than optional-with-fallback. A required parameter turns "a dropped constructor argument" into a compile error at every construction site instead of a silent runtime fallback the spec has to remember to keep pinning — InPost (#1981) adopted this after PrestaShop/WooCommerce had already shipped the optional-with-fallback shape; the same tightening is worth carrying to those two.
**Applies to**: `libs/integrations/*/src/__tests__/*-plugin.spec.ts`, `.../adapters/__tests__/*-connection-tester.adapter.spec.ts`, and each package's `*-http-client.ts` constructor.
**Source**: #1971 (gap found reviewing PR #1981); PrestaShop's `prestashop-plugin.spec.ts` is the reference shape.

## A destructive sweep keyed on an internal id alone needs an explicit sole-claimant check, because internal ids are only per-connection by convention

**Context**: The master-sync staleness prunes (`MasterProductSyncService.markVariantsStaleExcept`, `MasterInventorySyncService.pruneStaleVariants`) mark every row of an internal product id stale, keyed on that id and nothing else.
**Problem**: `getOrCreateInternalId` namespaces per `(entityType, externalId, connectionId)`, so two connections *normally* never converge on one internal id - which made the missing connection scoping look safe and go unnoticed through two features (#1599 products, #1688 inventory). Nothing in the schema or the code enforces it: `product_variants` / `inventory_items` carry no provenance column, so a single converged mapping turns one connection's 404 into a sweep over a sibling connection's live rows, silently and unattributably.
**Rule**: When a sweep/delete/prune keys on an internal id that is only *conventionally* single-owner, add an explicit sole-claimant check at the call site and **withhold the destructive half** when it fails (log loudly, report it on the result) - do not rely on the id-generation convention alone. Reuse `IEntityClaimService.findRivalClaimants` (`@openlinker/core/integrations`): it reads the claimants via `getExternalIds` and narrows them to connections that actually have the writing capability enabled, short-circuiting before the connection listing in the common single-claimant case.
**Applies to**: any connection-blind sweep over `identifier_mappings`-derived internal ids - today `libs/core/src/products/application/services/master-product-sync.service.ts`, `libs/core/src/inventory/application/services/master-inventory-sync.service.ts`.
**Source**: #1904 (found reviewing PR #1903 / #1688); guard shipped with `EntityClaimService`.

## Re-prefix every generated migration timestamp to the synthetic sequence before committing

**Context**: `migration:generate` names files with a real `Date.now()` millisecond prefix; the repo's migrations use synthetic sequential prefixes (`17XX000000000` + small offsets).
**Problem**: A real epoch prefix can sort into the *middle* of merged history (PR #881's `1779985594755-AddShipmentCarrier.ts` sorted before the migration creating the `shipments` table), so fresh-database `migration:run` fails with `relation … does not exist` while incremental dev DBs keep working — the break stays invisible until someone installs from scratch.
**Rule**: After generating a migration, bump its filename prefix to the next free synthetic timestamp greater than every migration on `main` (current tail + 1 step) and update the class suffix to match. `scripts/check-migration-timestamps.mjs` now fails lint on any new file that sorts at or below `origin/main`'s max.
**Applies to**: `apps/api/src/migrations/`, plugin migration dirs in `scripts/plugin-migration-dirs.json`.
**Source**: #1013 (escaped via PR #881); fix migration `1802000000000-add-shipment-carrier.ts`.

## A `check:invariants` guard that shells out to `git` must tolerate the self-hosted runner having NO git binary, and distinguish git-absent from ref-missing

**Context**: `scripts/check-migration-timestamps.mjs`'s ordering invariant (#1013) derives its baseline from `git ls-tree origin/main`, degrading to a skip when the command fails.
**Problem**: Two layered gotchas. (1) `actions/checkout@v4` shallow-fetches only the triggering ref, so `refs/remotes/origin/main` is absent on `pull_request` builds. (2) **The self-hosted runner has no `git` binary on the `run`-step PATH at all** — `actions/checkout` silently uses its tarball/API fallback, so even `git ls-tree` (and a naive `git fetch` step) fail with `git: command not found` (exit 127). A first fix that added a bare `git fetch origin/main` step + a `CI=true` hard-fail-on-missing-ref turned a green-but-skipping CI **red** on every PR (the fetch 127'd; the hard-fail would have blocked all PRs once git was absent).
**Rule**: For any CI step / invariant that shells out to git on a self-hosted runner: (a) **guard `git` invocations on `command -v git`** so a missing binary degrades gracefully instead of exit-127-failing the job; (b) in the guard, **distinguish git-absent (exit 127 / `ENOENT`) → skip even in CI** (the runner can't support the check — an environment limitation, not a per-PR failure) **from git-present-but-ref-missing (exit 128) → hard-fail in CI** (a fixable workflow misconfig); (c) pair the git-capable path with an explicit `git fetch --no-tags --depth=1 origin +refs/heads/main:refs/remotes/origin/main` (forced refspec, tolerates reused workspaces). Full CI enforcement of git-history-dependent guards is gated on a git-capable runner (#662/#557).
**Applies to**: `scripts/check-*.mjs` guards that shell out to git; the `lint` job in `.github/workflows/ci.yml`.
**Source**: #1020 (reviewer-caught on PR #1015; git-absence surfaced on the live CI run).

## Create destination PrestaShop orders via `validateOrder`, never the raw webservice `POST /orders`

**Context**: Creating marketplace orders on a destination PrestaShop shop.
**Problem**: `POST /orders` over the PrestaShop webservice bypasses `PaymentModule::validateOrder` — it drops the posted carrier and re-resolves shipping to the cheapest *available* option (a free click-&-collect can win), corrupting the order's carrier and totals.
**Rule**: Create destination orders through PrestaShop's canonical `PaymentModule::validateOrder`, invoked via the OpenLinker module's HMAC-authed `importorder` endpoint. This requires the OL PrestaShop module to be installed on the destination shop. Do not "fix up" the carrier with a post-create `PUT` — it is rejected.
**Applies to**: PrestaShop order-processor adapter; destination order creation in `libs/integrations/prestashop`.
**Source**: ADR-016 (`docs/architecture/adrs/016-prestashop-order-create-via-validateorder.md`), PR #916.

## Rebuild `libs` dist after pulling/merging main, before type-check or commit

**Context**: Cross-package TypeScript resolves `@openlinker/*` against each library's built `dist`, not its source.
**Problem**: After pulling or merging `main`, stale `dist` output makes `pnpm type-check` (and the pre-commit hook) fail in ways that look like a merge defect but are just stale artifacts.
**Rule**: After pulling/merging `main`, rebuild the libraries before type-checking or committing: `pnpm -r --filter "./libs/**" build` (this is exactly what the root `type-check` and `test:ci` scripts do first).
**Applies to**: any session that pulls main mid-work; pre-commit hook failures referencing `@openlinker/*` types.
**Source**: root `package.json` `type-check` / `test:ci` scripts.

## FE Zod schemas over OL snapshots must use `.nullish()`, not `.optional()`

**Context**: OpenLinker serialises absent optional fields in persisted snapshots as JSON `null` (not omitted).
**Problem**: A frontend Zod schema using `.optional()` rejects an explicit `null`, so one null sub-field fails validation for the whole section and the cell/section renders blank.
**Rule**: When a FE Zod schema models an OL snapshot, use `.nullish()` (accepts `null` and `undefined`) for every optional field, not `.optional()`.
**Applies to**: `apps/web/src` Zod schemas that parse backend snapshot payloads.
**Source**: PR #941.

## Worker integration specs are not covered by the lint / type-check gate

**Context**: `apps/worker/tsconfig.build.json` excludes `test` (and `**/*.spec.ts` / `**/*.test.ts`); the root `type-check` and `lint` don't compile `apps/worker/test`.
**Problem**: Worker `*.int-spec.ts` files are only compile-checked by ts-jest at integration-test runtime, so a broken worker int-spec slips past `pnpm lint` + `pnpm type-check` and isn't caught until the integration suite runs (and may not run in CI).
**Rule**: After changing worker integration specs, run them explicitly with the integration suite — do not assume the standard quality gate covers them.
**Applies to**: `apps/worker/test/**/*.int-spec.ts`.
**Source**: `apps/worker/tsconfig.build.json`.

## Allegro shipping label PDF is `POST /shipment-management/label` — not the protocol/handover endpoint

**Context**: Generating Allegro shipping artifacts.
**Problem**: A label is not the same as a handover protocol / manifest; using the protocol endpoint returns the wrong document, and the shipping HTTP clients lacked a binary-response path.
**Rule**: Download the label PDF via `POST /shipment-management/label`; keep label and protocol/handover-manifest endpoints distinct, and ensure the HTTP client supports binary responses.
**Applies to**: `libs/integrations/allegro/src/infrastructure/adapters/allegro-delivery-shipping.adapter.ts` and the Allegro HTTP client interface.
**Source**: Allegro shipping adapter implementation.

## PS module PHP fatal errors surface as opaque `testPingTriggered=false` — debug via Apache logs, not OL logs

**Context**: Configuring webhooks on a PrestaShop connection via "Re-configure webhooks" in the OL UI.
**Problem**: `ping.php` called `EventIdGenerator::generate()`, a method that does not exist — only `EventIdGenerator::generateEventId(provider, connectionId, eventType, objectType, externalId, occurredAt)` exists. PHP threw a fatal `Error` (not `Exception`), bypassed all `catch (Exception $e)` blocks, and Apache returned HTTP 500. OL's `firePing()` saw `res.ok = false` and set `testPingTriggered: false`. There is no OL-side log of the failing request — the error is entirely inside the PS module PHP process.
**Rule**: When debugging `testPingTriggered=false` after webhook install, **first check Apache error logs** inside the PS container (`docker compose exec prestashop tail -50 /var/log/apache2/error.log`) before investigating the OL side. A PHP `Fatal error: Call to undefined method` (or any other fatal) shows up there, not in NestJS logs. When writing PS module front controllers, prefer `catch (\Throwable $e)` over `catch (Exception $e)` to also catch PHP `Error` subclasses and return a structured 5xx rather than letting Apache serve a blank 500.
**Applies to**: `apps/prestashop-module/openlinker/controllers/front/`, `apps/prestashop-module/openlinker/classes/EventIdGenerator.php`.
**Source**: Discovered during local webhook setup; fixed in `apps/prestashop-module/openlinker/controllers/front/ping.php`.

## Allegro buyer-placed time is `lineItems[].boughtAt`, not a top-level checkout-form field

**Context**: Capturing the buyer-placed timestamp from an Allegro order.
**Problem**: There is no top-level checkout-form `placed`/`created` timestamp; an `AllegroCheckoutForm.createdAt` field would be fictional.
**Rule**: Read the buyer-placed time from `lineItems[].boughtAt`. The PrestaShop equivalent is `date_add`.
**Applies to**: `libs/integrations/allegro/src/infrastructure/adapters/allegro-order-source.adapter.ts`; `libs/core/src/orders/domain/types/incoming-order.types.ts`.
**Source**: Allegro order-source adapter.

## A credentials/config payload shape shared by FE, shape validator, and adapter factory needs one cross-layer test — per-layer green suites can all pass against divergent assumed shapes

**Context**: KSeF connection create: the FE wizard sent `credentials: { authType, secret }` while the BE shape validator and adapter factory expected `{ authType, secretRef }` plus a second nested credentials lookup — every wizard-created KSeF connection failed at create with a 400.
**Problem**: Each layer had green unit tests against its *own assumed* payload shape, so the contract drift between FE payload, credentials-shape validator, and adapter factory went unnoticed until a live end-to-end attempt. Nothing type-checks across the FE/BE wire boundary, and the validator + factory each hand-roll their expected shape independently.
**Rule**: When a wire payload shape (credentials, connection config) is consumed by more than one layer, add at least one test that drives the real FE-produced payload through the BE validator and adapter factory together (or assert all layers against a single shared fixture) — do not rely on per-layer specs that each construct their own payload.
**Applies to**: connection credentials/config shape validators (`plugin.register` validators), adapter factories in `libs/integrations/**`, FE connection-wizard schemas in `apps/web/src/features/connections/`.
**Source**: #1318 / PR #1319.

## `@modelcontextprotocol/sdk` is the **v1** line — SDK v2 ships as a scoped package family

**Context**: Checking whether the MCP TypeScript SDK v2 had shipped, as #1486's acceptance criteria required.
**Problem**: `npm view @modelcontextprotocol/sdk` reports `latest: 1.30.0` with no `2.x` version and no v2 prerelease, which reads as "v2 has not been released". It has — v2 shipped 2026-07-27 as a **scoped package family** under new names (`@modelcontextprotocol/core`, `/server`, `/client`, `/express`, `/node`, `/hono`, `/fastify`, `/server-legacy`, `/codemod`, all `2.0.0`). The old package name was left on the v1 line. Concluding "not released" from the v1 name would have wrongly parked the whole issue.
**Rule**: When a dependency's major version appears missing, check the **GitHub releases page and the org's other package names**, not just `npm view <old-name>`. A monorepo SDK that splits packages at a major bump will leave the original name frozen on the previous line.
**Applies to**: any `@modelcontextprotocol/*` dependency decision; dependency-availability checks generally.
**Source**: #1486.

## Verify a new SDK's API against its installed `.d.ts`, never a fetched doc summary

**Context**: Planning the MCP transport wiring against a two-day-old SDK.
**Problem**: A web-fetched summary of the SDK docs produced `createExpressHandler(server)` — a function that **does not exist** in `@modelcontextprotocol/express@2.0.0`. A plan and a set of design decisions were built on it before the package was installed and its `index.d.cts` read. The real surface is `createMcpExpressApp` / `requireBearerAuth` / `toNodeHandler`. The SDK's own prose also referred to `ctx.http.authInfo` while its types declare `McpRequestContext.authInfo` — so even first-party documentation disagreed with the shipped types.
**Rule**: For any newly-adopted or recently-majored dependency, `npm install` it into a scratch directory and read the shipped `.d.ts`/`.d.cts` **before** committing to an API in a plan or a diff. Treat doc prose (including the vendor's own) as a hint, and the type declarations as the contract.
**Applies to**: adopting or major-upgrading any external SDK; `libs/integrations/**`, `apps/api/src/mcp/`.
**Source**: #1486.

## A service in `apps/**` may not inject a core `*RepositoryPort` — put the service in the owning context instead

**Context**: Placing the MCP-token mint/verify service, following the `RefreshTokenService` precedent (`apps/api/src/auth/` over a `libs/core/src/users/` repository port).
**Problem**: That precedent passes `check-cross-context-imports` **only because it is grandfathered** in the script's `ALLOW_LIST` (tracked tech debt, #718/#722). Copying it for greenfield code fails `pnpm lint` on the first commit, and "fixing" it by adding new ALLOW_LIST entries grows a list that exists to shrink.
**Rule**: Cross-context callers go through an `I*Service` + Symbol token, never a `*RepositoryPort`. If a new service needs a core context's repository, put the **service** in that context (`libs/core/src/<ctx>/application/services/`) and export its interface. Bonus: `check-service-interfaces` only scans `libs/core`, so the `I*Service` rule becomes machine-enforced rather than merely conventional.
**Applies to**: any new service in `apps/{api,worker}` that needs core persistence; `scripts/check-cross-context-imports.mjs`.
**Source**: #1486 (`/pre-implement` gate caught it pre-code).

## Integration-test schema is built by `synchronize`, not migrations — migration-only FKs don't exist there

**Context**: Asserting that deleting a user cascade-deletes their MCP tokens.
**Problem**: The assertion failed: the row survived. The FK is declared in the migration (`REFERENCES users(id) ON DELETE CASCADE`) but the ORM entity carries only a plain `user_id` column, and `apps/api/test/integration/setup.ts` builds its schema with `synchronize` — so migration-only constraints are absent from the test database. `setup.ts` already documents this for `connection_carrier_mappings` and `fulfillment_routing_rules`.
**Rule**: Don't assert migration-only DDL (FKs, cascades, check constraints) in an int-spec — it can't be there. Assert the **behaviour** the constraint backs instead (e.g. an orphaned credential still fails authentication), and add the table to `setup.ts`'s truncate list explicitly, since there is no FK for `users` to cascade from and rows will otherwise leak between cases.
**Applies to**: `apps/api/test/integration/**`, any table whose FKs live only in a migration.
**Source**: #1486.
## Default a response DTO's redaction flag to REDACTED, never to "show it"

**Context**: `ShipmentResponseDto.fromDomain(shipment, customerId, canWrite)` gates the raw carrier `errorMessage` (which can embed a rejected address fragment) on the requester holding `shipments:write` (#1826).
**Problem**: `canWrite` was declared `canWrite = true` so the command endpoints could omit it. That makes the *failure mode of forgetting the argument* a silent data disclosure: a new read endpoint that doesn't thread `@CurrentUser()` through compiles clean and serves the unredacted field to every role. The same trap applies to the error path - the carrier-rejection 502 body carried the same provider text with no gate at all, so a route without `@Roles` (label download, deliberately open to viewers) leaked what the persisted field withheld.
**Rule**: Make a security-relevant redaction parameter **required and un-defaulted** so a new call site cannot compile without deciding, and pass it explicitly (`true` with a one-line "this route is `@Roles`-gated" comment) at the sites that don't need redaction. If a default is unavoidable, default to redacted. Then sweep every *other* surface that carries the same text - error bodies included - not just the persisted field.
**Applies to**: `apps/api/src/shipping/http/dto/shipment-response.dto.ts`, `apps/api/src/shipping/http/shipment.controller.ts` (`toHttpException`); any response DTO with a role-gated field.
**Source**: #1826 review round (PR #1905).

## A hand-copied FE/BE literal union needs a `check:invariants` guard, not a "keep in sync" comment

**Context**: `PermissionValues` exists twice - authoritative in `libs/core/src/users/domain/types/role.types.ts`, hand-mirrored in `apps/web/src/shared/auth/session.types.ts` (the browser bundle can't import `@openlinker/core`).
**Problem**: The mirror carried only a prose "keep the two in sync" comment. Drift is silent in both directions: a permission added only to core never reaches `usePermission`, and one added only to the FE type-checks against a `permissions[]` array the API will never populate. A prior analysis had already recorded the risk and nothing enforced it.
**Rule**: When a union of string literals must be duplicated across the FE/BE boundary, add a textual-parse invariant script (`scripts/check-*-mirror.mjs`, no TS import, `--self-check` for the pure differ) and chain it into `check:invariants` - the same shape as `check-service-interfaces.mjs`. A comment is not enforcement.
**Applies to**: `scripts/check-permission-mirror.mjs`; any future FE/BE mirrored `as const` vocabulary.
**Source**: #1826 review round (PR #1905).

## A hand-copied FE/BE *number* is the same mirror class as a literal union - guard it, and guard the differently-named twin too

**Context**: The streamed resolve route (#2209/#2211) duplicated three things across the boundary, each with only a prose "mirrors X" comment: `RESOLVE_CATEGORY_STREAM_KEEP_ALIVE_INTERVAL_MS` (API stream DTO ↔ `listings.api.ts`), the items cap (`RESOLVE_CATEGORY_ITEMS_MAX`, the route's `@ArrayMaxSize`, ↔ the FE's `RESOLVE_CATEGORY_STREAM_CHUNK_SIZE`), and the FE mirror of `EanCategoryMatchStreamEvent`.
**Problem**: The lesson above was written about *string unions*, so a duplicated **number** read as out of its scope - yet it fails harder and more quietly. The client derives its idle ceiling as `interval * 6` from its own copy, so raising only the server's interval past that ceiling aborts every healthy long run with "the resolver stopped sending data", and both sides stay green because each is unit-tested against its own copy. The cap is worse to spot because the two constants are deliberately named differently (a limit vs a chunk size), so no grep for a shared name finds the pair: reduce the server cap without touching the FE and every large batch 400s at the validation pipe.
**Rule**: Treat *any* value duplicated across the FE/BE boundary as needing a `check:invariants` guard - numbers included, and especially a pair whose two names differ (state the pairing in the guard, since nothing else records it). For a duplicated *shape*, compare it structurally rather than as a text diff: derive the `kind` discriminants from each side's union members, compare property NAME sets (keeping `?`), and skip types the two sides declare independently. Blank comments before parsing (preserving offsets, so line numbers stay reportable) or a `{@link}` in a JSDoc block breaks the brace matching. Also check the authoritative side against *itself*: an `as const` kinds array sitting beside the union it describes can rot on its own, and only the BE has one to rot.
**Applies to**: `scripts/check-resolve-stream-mirror.mjs` (keep-alive interval, items cap, stream-event vocabulary); any FE/BE mirrored constant or interface. NOT covered by that guard and still comment-only: `EanMatchResult` itself, the `* 6` idle-ceiling factor, and the Swagger schema in the stream DTO.
**Source**: PR #2214 review (finding I9), guard added in the same PR.

## An upsert overlay must not assign a lifecycle-state column unconditionally when two decoupled writers share the row

**Context**: `webhook_deliveries` is stamped by the ingress API (`received`, then `published` after the stream publish) and, independently, by the stream consumer that reads that publish (`job_enqueued` / `deadlettered`). Both go through the same `INSERT ... ON CONFLICT DO UPDATE`, whose set-list is built from the caller-supplied overlay columns.
**Problem**: `"status" = EXCLUDED."status"` makes the *last* write win, and the consumer routinely wins the stream read before the API's follow-up write lands. So `published` overwrote `job_enqueued`, producing rows that claim `published` while carrying a `downstreamJobId` - and a `main` pipeline that went red on the #1511 drain assertion whenever the coin landed that way. Note the shape of the trap: the write that got lost was *not* the racy-looking one, and both callers were individually correct.
**Rule**: When a column encodes lifecycle progression and more than one process upserts the row, resolve the conflict by an explicit precedence ladder in SQL (`CASE WHEN rank(EXCLUDED) >= rank(current) THEN EXCLUDED ELSE current END`) rather than by arrival order, and keep the rank map beside the status union so the two cannot drift. Do not "fix" it by reordering the callers - they are deliberately decoupled, and neither can reason about the other's timing. Prove it with an integration test: the guard lives in SQL, so a mocked repository cannot exercise it.
**Applies to**: repository upserts over a status/lifecycle column with more than one writer - today `webhook_deliveries` (`libs/core/src/webhooks/infrastructure/persistence/repositories/webhook-delivery.repository.ts`); the same shape would apply to any future `*_snapshots` or delivery-audit table written from both an ingress and a consumer path.
**Source**: #1916 (CI run 30435342214).

## Profile the test harness before optimising a "slow suite" - the cost is usually per-test or per-teardown plumbing, not the test

**Context**: The `Integration Tests` job took ~18.5 min. Four hypotheses looked obvious: a slow spec (`order-reingestion-echo-guard`, 37 s), TypeORM `synchronize` running on every app boot, `TRUNCATE ... CASCADE` fan-out, and Postgres durability settings.
**Problem**: All four were wrong, and each would have cost a day. Measured instead: `synchronize` on an already-synced schema is **73 ms**; the 37 s "slow spec" runs in **6.4 s** warm and **76.3 s** cold, i.e. it was the run's first file absorbing the one-time ts-jest transform; `CASCADE` is irrelevant (the schema has **4** foreign keys); `fsync=off` + friends changed nothing and passing them via `withCommand` made a sample run *worse*. The real costs were a hardcoded `setTimeout(2000)` in a consumer's `onModuleDestroy` (paid on all 77 int-spec teardowns) and `TRUNCATE` costing ~10 ms per table **even when the table is empty**, times 18 tables, times 485 tests.
**Rule**: Before optimising an integration suite, instrument the harness phases (boot, per-test reset, teardown) and the suite ordering, and measure each candidate in isolation with a revert in between. Numbers first: a plausible mechanism that is real (`quit()` does queue behind an in-flight blocking read) can still be the wrong explanation for where the time goes. Watch specifically for (a) fixed sleeps in shutdown hooks, (b) per-test cleanup that scales with the schema rather than with what the test touched, (c) the first suite of a run absorbing cold-compile cost and looking like a slow test.
**Applies to**: `libs/test-kit/src/harness.ts`, `apps/{api,worker}/test/jest-integration.cjs`, any `onModuleDestroy` on a long-lived consumer loop.
**Source**: #1920 (four refuted hypotheses recorded in that issue's Verification log).

## An "authenticates" assertion is not a "works" assertion — assert a successful call, not just the absence of 401

**Context**: Phase 0 (#1486) shipped one MCP tool, `whoami`, reading the principal from `ctx.authInfo`. Its int-spec asserted the minted token was accepted by `/mcp` via `.expect(res => { if (res.status === 401 || res.status === 403) throw ... })`.
**Problem**: That assertion passes on a 400. `whoami` was in fact broken end-to-end: the principal lives on the **request-scoped** `McpRequestContext` handed to the server *factory*, and NOT on the context the SDK passes a tool callback at dispatch time — so every real `whoami` call would have returned "No OpenLinker principal on this request." Nothing caught it for a full phase, because the only test of the path asserted a negative (not-401) rather than the positive (a parseable result). #1487's first genuine `tools/call` surfaced it immediately.
**Rule**: When a slice's whole purpose is "X now works end-to-end", assert the SUCCESS shape — parse the response body and check a field. A not-an-error assertion is a placeholder, and it will keep passing while the feature rots. Corollary for the MCP SDK specifically: thread the factory's `ctx` into anything a tool handler needs; treat the dispatch-time context as carrying no auth.
**Applies to**: `apps/api/src/mcp/transport/mcp-server.factory.ts`, `apps/api/src/mcp/tools/tool-registry.service.ts`, any int-spec whose only assertion is a status-code exclusion.
**Source**: #1487.

## MCP protocol revision 2026-07-28 requires a per-request envelope + agreeing headers — a missing one looks like an auth/routing 400

**Context**: Hand-rolling JSON-RPC calls against `/mcp` in an int-spec (supertest, no MCP client library).
**Problem**: Every call 400'd. The revision named in `MCP-Protocol-Version` carries the handshake **on every request** (which is what makes OL's stateless, session-free serving legal per ADR-033), and enforces header/body agreement. Three separate omissions each produced a bare HTTP 400 that read like a bad token or a dead route: (1) `params._meta` absent; (2) `_meta` present but missing `io.modelcontextprotocol/protocolVersion` + `io.modelcontextprotocol/clientCapabilities`; (3) the `Mcp-Method` header absent, and for `tools/call` also `Mcp-Name` — both must match the body so an intermediary can route without parsing the payload. The SDK's error *bodies* name the missing key precisely; the status code alone tells you nothing.
**Rule**: When an MCP request 400s, read the JSON-RPC `error.message` in the response body before suspecting auth or routing — the SDK says exactly which envelope key or header is missing. Build the request helper once, with `_meta` + `Mcp-Method` (+ `Mcp-Name`) derived from the call, rather than per test.
**Applies to**: `apps/api/test/integration/mcp-tools.int-spec.ts`; any hand-rolled MCP JSON-RPC caller.
**Source**: #1487.

## `--testPathPattern` is silently ignored when a Jest config sets `testRegex` — use `--testRegex` to run one int-spec

**Context**: Iterating on a single `*.int-spec.ts` in `apps/api`, where `test/jest-integration.cjs` sets `testRegex: 'test/integration/.*\\.int-spec\\.ts$'`.
**Problem**: `--testPathPattern=mcp` and a positional `"mcp-"` both ran the ENTIRE integration suite — including the PrestaShop/MySQL container specs, so each "targeted" iteration cost ~15 minutes and booted containers that exhaust Docker. `--listTests` confirms it: the filter is dropped, not narrowed. This is the mechanism behind the older note that `test:integration -- <pattern>` doesn't filter.
**Rule**: To run one int-spec in this repo, override the config's own key: `pnpm --filter @openlinker/api exec jest --config test/jest-integration.cjs --testRegex="<file>\\.int-spec\\.ts$"`. Verify with `--listTests` before the real run — it is instant and proves the filter took.
**Applies to**: `apps/api/test/jest-integration.cjs`, `apps/worker/test/jest-integration.cjs`.
**Source**: #1487.

## A new feature's premise about an existing code path must be verified against that path's *entry point*, not against the layer it names

**Context**: #1837 added a pre-flight "already listed" confirm whose marketplace copy promised "creates a duplicate offer / Publish anyway", justified by `OfferCreationExecutionService` calling `createOffer` unconditionally. #1741 had, five days earlier, added `BulkListingSubmitService.filterAlreadyListed` - an intake guard that silently drops already-listed variants before any job is enqueued.
**Problem**: Both statements were true of the layer each named, and the premise was still false end-to-end: on the wizard path (the only FE entry point since #1754) the intake guard runs first, so confirming "Publish anyway (creates duplicate)" produced no duplicate. When *every* selected variant was already listed the empty post-filter list surfaced as the generic `EmptyBulkSubmissionException` ("requires at least one productId"), telling an operator who had just confirmed a real selection that they had submitted nothing. `docs/architecture-overview.md` meanwhile asserted the confirm was "a warning only - never a hard block" while the backend hard-excluded, and nothing reconciled the two.
**Rule**: When a feature's justification is a claim about existing behaviour ("X always happens, so warn about it"), trace the claim from the **caller the feature actually sits in front of** down to the layer that performs it, and check for guards added in between - especially for sibling features shipping in parallel under one epic. Then make the tree consistent in one pass: code, FE copy, and the `architecture-overview.md` bullet that states the guarantee. A doc bullet describing operator-visible semantics is part of the contract, not commentary.
**Applies to**: `libs/core/src/listings/application/services/bulk-listing-submit.service.ts`, `apps/web/src/features/listings/components/duplicate-guard-modal.tsx`, `docs/architecture-overview.md` §Listings; any pre-flight warning UI fronting a guarded pipeline.
**Source**: #1933 (PR #1935); premise introduced by #1837 (PR #1857) against #1741 (PR #1757).

## An exact dependency pin whose reason lives only in a source comment will be lifted by the next upgrade PR

**Symptom.** `libs/shared` pinned `sanitize-html` to `2.17.5` exactly - no caret - on the library that IS the XSS boundary. A dependency-bump PR (or Dependabot) touches `package.json`, not `libs/shared/src/html/sanitize-stored-html.ts`, so the person best placed to break it never saw why it was pinned.

**Cause.** From `2.17.6` it depends on `htmlparser2@^12`, which is ESM-only; Jest 29 loads the repo's CJS build, so the bump turned every `libs/shared` spec red with a module-resolution error rather than a test failure - a symptom that reads like a broken test, not a deliberate constraint.

**Rule.** A pin that exists for a reason belongs in this file as well as in a header comment, and the header should cite the entry. The pin is not a preference: it is a liability, so lift it immediately if an advisory lands on the pinned version - re-check `pnpm audit` first, and expect to have to solve the ESM/CJS question in the same change rather than deferring it.

**Resolution (#2233, 2026-09-02).** `pnpm audit` found GHSA-g8qq-57p8-ggw5 (stored XSS via SVG SMIL) against every `sanitize-html` version up to and including `2.17.6`, patched in `2.17.7` - so per the rule above the pin was lifted immediately rather than left for a future PR. `2.17.7` still depends on `htmlparser2@^12` (ESM-only, and so is its whole transitive closure: `domutils`, `dom-serializer`, `domhandler`, `domelementtype`, `entities`), so the ESM/Jest question had to be solved in the same change. Every jest config whose module graph can reach `@openlinker/shared/html` now routes `.js` files through `babel-jest` (repo-root `babel.esm-deps.cjs`, `@babel/preset-env` targeting `node: current`) instead of leaving them untransformed, with a `transformIgnorePatterns` override naming exactly those six packages (matched against pnpm's `.pnpm/<pkg>@<version>/...` store layout, not the naive `node_modules/(?!pkg)/` recipe, which never matches a pnpm-nested path). `sanitize-html` now carries a normal caret range (`^2.17.7`).

**Fan-out (2026-09-03, PR #2812 review).** The merge is shared via the repo-root `jest.esm-deps.cjs` — that module, not this entry, is the source of truth for the exact ESM-only package list and for which jest configs must consume it. `libs/oms/jest.config.mjs` was initially missed despite `libs/oms` depending on `@openlinker/shared`; `scripts/check-jest-esm-deps.mjs` (chained into `pnpm check:invariants`) now fails the build if a jest config under a package that declares `@openlinker/shared` as a dependency does not merge the fragment in.

**Applies to**: `libs/shared/package.json`, every jest config reachable from `@openlinker/shared` (see `jest.esm-deps.cjs`'s own docblock and `scripts/check-jest-esm-deps.mjs`), `babel.esm-deps.cjs`, `libs/shared/src/html/sanitize-stored-html.ts`, and any future exact pin on a security-relevant transitive.
**Tracked**: [#2233](https://github.com/openlinker-project/openlinker/issues/2233) - closed by this resolution.

## A gating primitive built for write affordances does not gate content — check which policy demo mode needs before reusing it

**Context**: `useWriteAccess` + `ReadOnlyLock` (#1615) were the only access primitives in `apps/web`, used at ~113 sites. `ConnectionCapabilitiesPanel` rendered an operator-facing hint ("MCP tools follow these capabilities — an already-connected agent must reconnect to see a change") with no identity check at all.
**Problem**: The existing primitive deliberately *shows* a disabled control to a demo viewer, to advertise that the capability exists. Applied to informational content that policy is backwards, so nobody applied it — and the content shipped ungated instead. A public-demo viewer holding `connections:read` alone was told to reconnect an agent it cannot have, over a toggle it cannot operate. A wider sweep then found the same omission across the app: 40 sites where a read-only session can trigger a real write, plus 26 identity-driven content decisions, reachable from only 22 helper-hook calls and 13 inline `role === 'admin'` comparisons. The primitive existing was not the same as the primitive fitting.
**Rule**: Before reusing an access primitive, ask what it should do in **demo mode** for the thing you are gating: a write affordance renders disabled (advertise), content does not render (avoid misleading). Content uses `AccessGate` (`shared/ui/access-gate.tsx`), affordances use `useWriteAccess` + `ReadOnlyLock`, and non-subtree decisions use `usePermission`. Never compare `session.user?.role` inline — it is typed `string`, so a typo compiles and returns false. Keep the session-hydration guard (`isReady` ⇒ render neither branch) inside the primitive; spelled per call site it was present at 2 of 13 sites.
**Applies to**: `apps/web/src/shared/ui/access-gate.tsx`, `apps/web/src/shared/ui/read-only-lock.tsx`, `apps/web/src/shared/auth/use-permission.ts`; any new identity-driven visibility decision in `apps/web`. Rule sheet: `.claude/rules/frontend.md` § Access control; rationale: `docs/frontend-architecture.md` § Access Control And UI Visibility.
**Source**: #1993; the write-affordance policy it contrasts with is #1615.

## `renderWithProviders` defaults to an ANONYMOUS session — a test that asserts permission-gated UI must pass its own session adapter

**Context**: #1993 moved an informational alert behind `AccessGate require="connections:write"`. Three pre-existing tests in `ConnectionCapabilitiesPanel.test.tsx` asserted that alert with plain `renderWithProviders(<Panel …/>)`.
**Problem**: `renderWithProviders` defaults `sessionAdapter` to `createNoopSessionAdapter()` (`apps/web/src/test/test-utils.tsx`), which returns `ANONYMOUS_SESSION` — `user: null`, so `usePermission` is false for **every** permission. `DEFAULT_TEST_USER` (which does carry all of `PermissionValues`) applies only when a test explicitly calls `createAuthenticatedSessionAdapter()`. The gated alert therefore never rendered, and the failure read as a *timing* problem — the gate also defers until `useSession().isReady`, so a first, wrong fix swapped `getByText` for `await findByText` and CI failed identically. Worse in the other direction: the suite's **negative** assertion ("hint absent when no capability backs an MCP tool") kept passing under the anonymous default while proving nothing, since the hint was absent for a reason unrelated to what it claimed to test.
**Rule**: When gating existing UI on a permission, pass an explicit `sessionAdapter: createAuthenticatedSessionAdapter({ …, permissions: [...] })` to every test that asserts the gated element is **present** — and to every test that asserts it is **absent**, so the absence is attributable to the condition under test rather than to a missing permission. Add one deliberate anonymous-session case so the others cannot silently revert to the default and keep passing. When a permission-gated assertion fails, check the session the test actually renders with **before** reaching for `await`/`waitFor`; `findByText` on something that will never appear looks exactly like a race.
**Applies to**: `apps/web/src/test/test-utils.tsx` (`renderWithProviders`, `createAuthenticatedSessionAdapter`); any `*.test.tsx` asserting UI behind `AccessGate`, `usePermission`, or `useWriteAccess`.
**Source**: #1993 (cost two red CI runs before the cause was read correctly).

## A boot-time singleton must resolve `globalThis.fetch` per call, or it silently escapes an integration test's `global.fetch` stub to the real network

**Context**: #1810 routed every plugin's outbound HTTP through the `@Global()` `HttpTransportFactory`; #1972 migrated the DPD plugin onto it. `HttpTransportFactory`'s constructor captured its default transport as `globalThis.fetch.bind(globalThis)`.
**Problem**: `dpd-tracking.int-spec.ts` stubs `global.fetch`, then resolves the adapter through real DI — the pre-#1972 clients read `globalThis.fetch` at *client construction*, which happens after the stub is installed, so the stub took. Routing through the factory moved that read to *app boot*, before the stub existed: the SOAP call left the CI runner and hit the real `dpdinfoservicesdemo.dpd.com.pl`, which answered with a genuine `Access denied to secured webservice method` fault. The test failed with a plausible-looking auth error rather than anything pointing at the stub being bypassed.
**Rule**: A process-wide singleton that defaults to a global (`fetch`, `Date`, `crypto`) must read it inside the call, not in the constructor — `(input, init) => globalThis.fetch(input, init)`, which also keeps the receiver an explicit `bind` was there for. When migrating a plugin client onto a shared transport, re-run the int-specs that stub `global.fetch`: an escaped call surfaces as a *remote* error, not as a missing-mock error.
**Applies to**: `libs/shared/src/http/http-transport-factory.ts`; any plugin client migrating onto `HttpTransportFactoryPort.forConnection`.
**Source**: #1972 (CI run 31015159797).
## Read attempt 1 before concluding a CI failure was spurious

**Context**: the `Build` job failed on PR #2007 (run `31081388177`), was re-run with zero code change, and passed.
**Problem**: the GitHub API returns only the **latest** attempt, so `/actions/runs/{id}/jobs` showed the green attempt 2 and the failure vanished from every default view — the PR page, `gh run view`, `gh pr checks`. Two independent investigations of that run therefore concluded "nothing was broken". The failure was a real, reproducible race in the build graph (`libs/core` and `libs/shared` in the same `pnpm -r` chunk, two `tsc -b` processes emitting into one `dist/`), which #2011 then fixed. Attempt 2 had run the *identical* four-package chunk — it just won the interleaving. The rate was 1 in 40 runs, which is the worst case: rare enough to read as "CI is moody, hit re-run", frequent enough to keep costing time.
**Rule**: when a re-run turns a job green, fetch the earlier attempt explicitly — `gh api "repos/{owner}/{repo}/actions/runs/{id}/attempts/1/jobs"` — and read the failing job's log by its own job id (`gh api repos/{owner}/{repo}/actions/jobs/{jobId}/logs`). A green re-run is evidence about scheduling, not about correctness. Before re-running a red job a second time, check whether the same job also runs a `pnpm -r <script>` whose chunk composition could differ between attempts.
**Applies to**: any investigation of a "flaky" CI failure; `gh api /actions/runs/**`; `pnpm -r` build ordering.
**Source**: #2011 (CI run `31081388177`, attempt-1 job `92550857312`).

## Redis `PX`/`PEXPIRE` take milliseconds — a TTL floor typed in seconds and passed through unconverted silently truncates

**Context**: `RedisRateLimiterAdapter`'s pace-key Lua scripts CAS-advance a "next-available-at" timestamp and set its TTL to `max(a seconds-typed floor, time-until-the-stored-timestamp)`.
**Problem**: An earlier draft passed the seconds-typed floor straight into `SET key val PX <floor>` — `PX` expects milliseconds, so the key expired ~1000x sooner than intended (a few seconds instead of the intended one-hour floor) regardless of how far in the future the stored timestamp was. This silently discarded almost every `noteRetryAfter` backoff (and any real pacing interval) almost immediately after it was set, with no error anywhere — the key just quietly vanished early.
**Rule**: When a TTL constant is expressed in one unit (seconds, for readability/config) but the Redis command it feeds expects another (`PX` = ms, `EXPIRE` = seconds), convert at the call site and compute the actual TTL from the value it must outlive (`max(floorMs, timestamp - now)`), never from the fixed floor alone. A fixed floor by itself silently truncates any stored value larger than the floor.
**Applies to**: `libs/shared/src/rate-limit/redis-rate-limiter.adapter.ts` (`PACE_ADMIT_SCRIPT` / `PACE_ADVANCE_SCRIPT` / `CONCURRENCY_CLAIM_SCRIPT`); any future Lua script setting a Redis TTL from a config-shaped duration.
**Source**: #2015 (found while drafting the pace-key TTL logic, pinned by a regression test before merge).

## A test's happy path must not depend on a self-heal/eviction window at or above the test framework's own default timeout

**Context**: `rate-limit-redis-cross-process.int-spec.ts`'s original `maxConcurrent` cross-process test awaited four `acquire()` calls via one `Promise.all` with no `release()` in between — the 3rd/4th call could only ever admit via the inflight ZSET's orphan self-heal (`MAX_CALL_LIFETIME_MS`, then 120s).
**Problem**: `MAX_CALL_LIFETIME_MS` sat at exactly Jest's default 120000ms per-test timeout — the test's only path to success (the self-heal) and its own failure clock (Jest's timeout) were racing each other with no margin, so it failed CI reliably (CI run 31472849426). The fix was two-fold: rewrite the test to drive the state transition explicitly via a real `release()` rather than waiting out an eviction window, AND decouple the two constants (`MAX_CALL_LIFETIME_MS` moved to 300s) so they can never coincide again by construction.
**Rule**: Never let a test's happy path depend on a background self-heal/eviction/orphan-timeout window — drive the state transition explicitly (call the release/complete/cancel path yourself) instead of waiting for time to pass. Separately, audit any two "looks unrelated" duration constants that happen to share a numeric value (here `MAX_CALL_LIFETIME_MS` and `MAX_TOTAL_WAIT_MS`, both 120000) — an accidental equality between two constants that bound different things is exactly the kind of coincidence that turns into exactly this bug the next time either one is tuned.
**Applies to**: `apps/api/test/integration/rate-limit-redis-cross-process.int-spec.ts`; any int-spec whose assertion path relies on a TTL/eviction window rather than an explicit state change.
**Source**: #2015 (CI run 31472849426).

## Splicing a raw-SQL `OR` boolean constant into a larger `AND`-joined FILTER clause needs explicit parens — SQL's `AND` binds tighter than `OR`

**Context**: `OrderLineItemRepository.getProductChannelBreakdown`/`getTopProductRanking` compute `unconverted_currency` via `COUNT(*) FILTER (WHERE ${unconvertedOrZeroTotal} AND rec."currency" IS NULL) = 0` as a "no unlabeled currency in this bucket" guard, where `unconvertedOrZeroTotal` was defined as a bare `'X IS DISTINCT FROM :p OR Y = 0'` string with no wrapping parens.
**Problem**: string interpolation has no operator-precedence awareness — `${unconvertedOrZeroTotal} AND rec."currency" IS NULL` textually becomes `X IS DISTINCT FROM :p OR Y = 0 AND rec."currency" IS NULL`, and SQL parses `AND` before `OR`, so this is `X IS DISTINCT FROM :p OR (Y = 0 AND rec."currency" IS NULL)` — not the intended `(X IS DISTINCT FROM :p OR Y = 0) AND rec."currency" IS NULL`. Since `X IS DISTINCT FROM :p` was true for nearly every unstamped row in the group, the guard's left branch was almost always true regardless of the right branch, making `COUNT(*) FILTER (...)` count the row unconditionally — the `= 0` check then failed even for a clean, single-currency group, and the whole `CASE` fell to `ELSE NULL`. `unconverted_currency` was `NULL` far more often than the data warranted, silently, with no error anywhere — only caught by an int-spec asserting the exact value against real Postgres (a mocked-repository unit spec can't catch a SQL-precedence bug at all).
**Rule**: a `const` string holding a raw SQL boolean expression that will ever be concatenated into a larger expression via `${...}` must be wrapped in its own parens **at the point it's defined**, not only at call sites that happen to need it today — a sibling call site added later, or an existing one edited, inherits the same trap silently. Prefer pinning the exact value with a real int-spec against Postgres; a unit spec with a mocked repository cannot observe operator precedence.
**Applies to**: `libs/core/src/orders/infrastructure/persistence/repositories/order-line-item.repository.ts` (`unconvertedOrZeroTotal`); any raw-SQL-builder helper anywhere that stores a boolean sub-expression as a string constant for reuse across `FILTER (WHERE ...)`/`CASE WHEN ...` clauses.
**Source**: #2172/#2191 (`top-products-ranking.int-spec.ts`, "labels a channel's own unconvertedCurrency...").

## TypeORM `ORDER BY` must use property paths, not raw quoted SQL — `take`/`skip` plus any join resolves every term back to column metadata

**Context**: `ReturnRepository.listReturns` had ordered by the raw string `'r."createdAt"'` since #2334 and worked in production for three slices. #2377 added a `stage` filter that `leftJoin`s a counters subquery, and every paged returns read began throwing `TypeError: Cannot read properties of undefined (reading 'databaseName')`.

**Problem**: `.take()`/`.skip()` with **no** join emits a plain `LIMIT`/`OFFSET` and never inspects the `ORDER BY` terms, so a raw quoted string passes through untouched. Add *any* join and TypeORM switches to its **distinct-pagination** path — a two-query plan that first selects the distinct primary keys, which requires promoting every `ORDER BY` term into that inner select, which requires resolving each term back to its `ColumnMetadata`. `'r."createdAt"'` is a string TypeORM cannot map to a property, so the lookup returns `undefined` and the `.databaseName` read throws.

The shape is the reason this is here rather than in a style guide: **the defect was latent and armed by a change somewhere else.** Nothing about the failing line changed — the ordering had been written that way for months, and the commit that broke it added a `leftJoin` fifty lines away for an unrelated feature. The stack trace points into TypeORM internals and names neither the join nor the `ORDER BY`, so the trigger is not guessable from the failure.

**Rule**: write `ORDER BY` terms as **property paths** — `orderBy('r.createdAt', 'DESC')`, never `orderBy('r."createdAt"', 'DESC')`. The property form works on both pagination paths; the raw-string form works only until someone adds a join. When reviewing a change that adds a join to a query builder, check whether that builder also calls `take`/`skip`, and if so read its `ORDER BY` terms — the join is the trigger, but the ordering is the defect. An int-spec catches this and a unit spec with a mocked builder cannot, because the failure lives in TypeORM's SQL generation.

**Applies to**: every `createQueryBuilder(...).take()/.skip()` call in the tree; especially any shared `buildListQuery`-style helper where a filter arm can conditionally add a join that the paged read then inherits.

**Source**: #2377 (found by `returns-stage-projection.int-spec.ts` + `returns-read-api.int-spec.ts`; `libs/core/src/returns/infrastructure/persistence/repositories/return.repository.ts`).

## A guard ordered behind a broader one is dead — and a unit test can keep it looking alive by constructing a state the real path never produces

**Context**: `markReturnCustodyNotReturned` (#2367) carried two refusals: `illegal-transition` for a line not in `advised`/`in_transit`, and the more specific `partially-received` for a line that had already received units. The state check ran first. But receiving units is exactly what moves a line to `received` — so by the time `quantityReceived > 0`, the state check has already thrown, and `partially-received` was unreachable through every real path.

**Problem**: the reason was not merely dead, it was replaced by a **wrong** one. An operator whose parcel arrived half-empty was told the line was *"already finished"* — false, and it points at the wrong remedy (the line is mid-flight and its shortfall is exactly what they were trying to record). The closed reason union, the exception filter's 409 mapping and the frontend copy map all carried an arm nothing could ever emit.

The unit test covering it passed, and that is the part worth remembering: it constructed `line({ custodyState: 'in_transit', quantityReceived: 2 })` directly — a combination the receipt transition **cannot** produce, since a receipt sets both fields together. Hand-built fixtures let a test assert against a state the state machine forbids, so the test proved the branch worked *if reached* while saying nothing about whether anything reaches it. It was an integration test driving the real `POST /receive` then `POST /mark-not-returned` that produced `illegal-transition` where the code claimed `partially-received`.

**Rule**: when a function has several refusal branches, check the **order** against the transitions that actually produce each state — a specific guard placed behind a broader one that subsumes it is dead code that type-checks and tests green. In a domain-rule test, build the "before" state by running the transition that produces it (`applyReturnCustodyReceipt(...)`) rather than by hand-constructing the fields; a fixture that assigns `custodyState` and its counters independently can describe a state the machine never enters. Where a closed reason union exists, treat each member as a claim that something can emit it, and pin the reachable ones through the real path.

**Applies to**: `libs/core/src/returns/domain/domain-services/return-custody-transitions.domain-service.ts`; any pure rule engine with an ordered guard chain over a closed reason/refusal union — `checkRequiredToSell`, `checkParameterRestrictions`, `resolveSalesDocumentRouting` and the custody/lifecycle transitions all have this shape.

**Source**: #2380 (found by `returns-write-api.int-spec.ts`, "should refuse a partially received line with an actionable 409 code").

## A tsconfig with `"files": []` and only project references type-checks NOTHING — `tsc -p` on it exits 0 having compiled zero files

**Context**: while gating #2380's frontend work, `npx tsc -p apps/web/tsconfig.json --noEmit` reported `EXIT=0` on code that did not compile — it passed `messages` to a `FormErrorSummary` whose prop is `errors`, which the component test then caught at runtime with `Cannot read properties of undefined (reading 'length')`.

**Problem**: `apps/web/tsconfig.json` is a **solution-style** config — `"files": []` plus `"references"` to `tsconfig.app.json` and `tsconfig.node.json`. `tsc -p` on such a file has no inputs, so it succeeds instantly and reports success about nothing. Pointing at the referenced config directly is no better: `tsconfig.app.json` is written to be built through the reference graph, and invoking it standalone produced ~40 pre-existing errors across unrelated features (`downlevelIteration`, `AbortSignal.any`), i.e. a false RED to match the false GREEN. Compounding it, `tsc -b` **is** correct but incremental — a first run passed against stale `.tsbuildinfo` and only `tsc -b --force` surfaced the real errors.

**Rule**: never invent a type-check invocation — run the command the package itself declares (`pnpm --filter <pkg> type-check`, here `tsc -b`). Before trusting any green type-check on a package you have just edited, confirm it actually compiled your files: a zero-input config and a clean build are indistinguishable from the exit code alone. When a build is incremental, pass `--force` for a gate you intend to rely on.

**Applies to**: `apps/web/tsconfig.json` (and any other solution-style config in the tree); every ad-hoc `npx tsc -p <path>` used as a pre-commit gate.

**Source**: #2380.

## `pgrep -f <pattern>` from a shell whose own command line contains that pattern matches ITSELF — a watcher keyed that way reports on the watcher, never on the work

**Context**: waiting for a long `pnpm test` gate to finish, I backgrounded `until ! pgrep -f "pnpm test" >/dev/null; do sleep 10; done`. The loop never exited. A second, identical watcher started later did not exit either.

**Problem**: `pgrep -f` matches against the **full command line**, and the watcher's own command line contains the literal string `pnpm test` — as does every other watcher spawned the same way. So each loop matched itself and its sibling, the condition stayed true after the real `pnpm test` had long since exited, and `pgrep -f "pnpm test"` from any *other* shell then reported `RUNNING` about two sleep loops and nothing else. The failure has **no symptom other than a wrong answer delivered confidently**: no error, no hang in the thing being watched, just a monitor that says "still going" forever and a monitor-of-the-monitor that agrees. It also produced a second-order mistake — a detached PID doing real work was read as "nothing in flight", because the only evidence being consulted was the poisoned `pgrep`.

**The mirror failure — a pattern that matches TOO LITTLE.** The same session then missed a *running* jest twice with `pgrep -f "jest --config ./test/jest-integration"`, because the real command line is `node /path/to/jest.js …` — the binary name never appears. That reported "not running" about a process consuming 13 containers. So the trap has two directions and both yield a confident wrong answer about whether work is in flight: a pattern matching too much (the self-matching watcher above) and one matching too little (the cmdline is not what you assume). The second was hit twice with the first already written down, which is the argument for consulting the ledger over trusting recollection.

**Rule**: never key a wait loop on a pattern that appears in the loop's own command line. Wait on the **PID** (`while kill -0 "$PID" 2>/dev/null; do sleep 15; done`), or on a **marker the watcher cannot produce** — a sentinel line the watched command appends on exit, or its exit-code file. If a pattern really is the only handle available, exclude self and siblings (`pgrep -f "pattern" | grep -v $$`), and treat a non-empty result as evidence only after confirming what those PIDs actually are (`pgrep -fl`). More generally: **a check that can satisfy itself proves nothing** — the same shape as a mock easier to satisfy than the thing it replaces, or a `tsconfig` with no inputs exiting 0.

**Applies to**: any backgrounded `until`/`while` poll used to serialise against a long build, test or migration run; `pgrep`/`pkill -f` used anywhere near a process whose name is a substring of the polling command.

**Source**: #2380 (two stale watchers kept each other alive across several turns while the real gate ran undetected).

## `getMany()` materialises entities and silently DROPS raw `addSelect` columns — a raw column needs `getRawMany` or its own aggregate query

**Context**: planning a `restockBlocked` boolean for the returns list row (#2381), the obvious step was to `addSelect` the existing `RESTOCK_BLOCKED_EXISTS` SQL onto `ReturnRepository.listReturns`' paged query. That query ends in `.getMany()`.

**Problem**: `getMany()` returns hydrated **entities**, built only from columns TypeORM knows as entity metadata. A raw expression added with `addSelect('<sql>', 'alias')` has no metadata, so it is computed by Postgres, returned on the wire, and then **thrown away** during hydration — no error, no warning, no log. The field is simply `undefined` forever.

What makes it worth an entry is the shape of the resulting failure. It type-checks (the DTO field exists and is typed). It passes a unit test with a stubbed repository (the stub returns whatever the test author wrote). It reaches production as **a badge that never renders — for the one state whose entire purpose is to be impossible to miss**, on a surface whose whole job is to stop an operator believing stock came back when it did not. A silent no-op is the worst available outcome for a warning surface, and this is a silent no-op that every cheap gate reports as green.

**Rule**: `getMany()` / `getOne()` return entities; **any raw or computed column needs `getRawMany()` / `getRawAndEntities()`**, or belongs in a separate aggregate query whose results are merged by id in application code. Before adding an `addSelect` of an expression, read how the query terminates. Prefer the separate-aggregate form when one already exists (in `ReturnRepository`, `aggregateCounters` is that query): it keeps the paged query free of joins, which also avoids the distinct-pagination trap in the entry above, and it correlates on the GROUP BY key so no `COUNT(*)` is fanned out — a `LEFT JOIN` to the child table would silently multiply every other counter instead. Pin the value with an int-spec against real Postgres; a mocked-repository unit spec cannot observe hydration at all.

**Corollary — sharing a predicate across two scopes.** If the constant you want to reuse correlates on a different alias than the query you are adding it to (`r.id` vs `l."returnId"`), do **not** copy the SQL. Make it a function of the correlating expression and call it from both sites: two copies that agree today are two rules, which is the same defect `orphans` cost a round in #2378.

**Applies to**: every `createQueryBuilder(...).addSelect('<raw sql>', 'alias')` in the tree; especially list reads that end in `.getMany()` and feed a DTO field a UI branches on.

**Source**: #2381 (found by the `/pre-implement` readiness gate before any code was written; `libs/core/src/returns/infrastructure/persistence/repositories/return.repository.ts`).

## Audit a plan's ONE-LINERS, not its paragraphs — and for each, ask what supplies it

**Context**: `/tech-review` on the #2381 plan returned four findings. Every one of them was a step the plan stated in a **single line** and never traced to a data source. Every part the plan had reasoned hardest about — the `getMany()` correction, the parameterised correlating predicate, the event-vs-state split between a mutation response and a read — was sound.

The four, and what each was missing:

| One-liner | What was missing |
|---|---|
| *"Post-attestation row"* | No read supplies it. Attesting flips the act out of the outstanding set, so the read the plan added returns `[]` exactly when the row must render. |
| *"the `ReturnRecord`/counters projection"* | Ambiguous placement. A boolean fact would have landed inside a published `ReturnCounters` type whose whole contract is that a derived stage is computed from it. |
| *"an unreadable value degrades to the safe direction"* | Stated for one surface, unspecified for the other — and the other's answer is harder, because `false` asserts the operator's stock is fine while `true` cries wolf page-wide. |
| *"Stock added manually by `{user}`"* | No name is obtainable. `actorUserId` is written everywhere and resolved nowhere; there is no `IUsersService`. |

**Problem**: a one-line step reads as settled precisely because it is short. Prose invites scrutiny; a bullet that names a UI element sounds like a rendering detail, so a reviewer's eye skips it and the author never asked the question either. The failure surfaces mid-implementation, when the tempting fix is whatever is nearest to hand — the mutation's own response for the row, the raw UUID for the name — and that is how a placeholder ships.

**The harder variant — a parenthetical that NAMES an additional source is not a design for reading it, and is more dangerous than saying nothing.** #2383's plan described its read as *"an order-scoped read of return events (acts — receive, dispose, attestation — plus record-level facts)"*, then designed a single query over `return_line_events`. That ledger has four kinds and supplies only the acts: `opened` and `declined` are header COLUMNS on `returns`, `refund confirmed` is a money state, and `credit note issued` lives in another bounded context entirely. The hedge is what let it through review — it reads as already thought through, so it **satisfies the audit it should have failed**. **Naming a thing is not sourcing it.** When a step names more than one source, the audit is per SOURCE, not per step.

**Rule**: when reviewing a plan (your own especially), **list every step stated in one line and ask of each: what supplies this?** A field needs a read, a control needs a write, a badge needs a flag on the wire, and **a copy string is a contract too** — `{user}` in a spec is a promise that a name is obtainable, exactly as a button is a promise that a write exists. If the answer is "the response of the action that caused it", check what happens on reload. It is a cheap pass and it would have caught all four here before a review round.

**Applies to**: every `docs/plans/implementation-plan-*.md`; the `/pre-implement` and `/tech-review` gates when the target is a plan rather than a diff.

**Source**: #2381 (four findings, four one-liners, zero from the reasoned paragraphs).

## "Would pass the demo / would pass the harness" is a reliable marker for a whole family of defects — ask what the state is when nobody is looking on purpose

**Context**: #2380/#2381 produced four defects with one shape, found at four different stages:

| Defect | Why it looked fine |
|---|---|
| A persistent inline error rendered inside a **collapsed** `DataTable` expansion | A demo expands the row. |
| The same notice fed from a mutation **response** rather than a read | Nobody reloads mid-demo. |
| A row badge from a raw `addSelect` on a `getMany()` query | Type-checks; passes a stubbed unit test. |
| `earliest-order-date.int-spec` asserting the host timezone | Passes in UTC CI. |

**Problem**: each is a surface whose entire purpose is to be **noticed**, failing in exactly the state where nobody is deliberately looking at it — collapsed, reloaded, unmocked, in another timezone. That state is never the one a demo, a review, or a hand-written test exercises, because all three involve someone attending to the thing on purpose. So the defect survives every cheap check and reaches an operator who was not attending, which is the only audience the surface was built for.

The inline-error case is the sharpest: a persistent error behind a disclosure is **not a weaker version of the requirement** — it is precisely the silent no-op the requirement exists to prevent, shipped under the requirement's own name.

**Rule**: for any surface whose job is to be noticed — an alarm, a badge, a warning, a blocked state — ask **"what is this in the state where nobody is looking at it on purpose?"** Collapsed. Reloaded. Filtered out. On a page that was already open. In a locale that is not yours. If the answer is "absent", it does not meet the requirement however good it looks when attended to. This is the same check as the one-liner audit above, applied from the other end: that one asks *what supplies this*; this one asks *who sees it when nobody is trying to*.

**The sharpest instance — "is this MOUNTED?"** #2382 built a credit-note proposal panel with nine passing component tests, exported from nothing and rendered by nothing. Every gate went green: it type-checked, it linted, its tests passed. A component test **renders the component itself**, so it can only prove the panel *would* render if something rendered it — a true statement about a counterfactual that says nothing about the product. The check and the subject were the same object, exactly as with the mock easier to satisfy than the thing it replaced, and with `pgrep` matching its own watcher.

So **mounting needs an assertion one level up** — a page test that finds the surface on the page, not a component test that renders it directly. And expect the repair to be bigger than a re-export: in #2382 the panel read a *separate* `GET`, so nothing was fetching it and the fix was a query, a query key, a parse module, a barrel export and a mount. A missing export looks like a one-line oversight; a missing seam does not. The better of the two closing tests was not the one asserting it renders — it was the one asserting the proposal is **not requested for an orphan**, because that pins a decision (the route answers 409, and asking anyway renders an error for a state the page already explains) rather than pinning wiring.

**A scoped lint run does not stand in for `pnpm lint`.** #2382 fixed two ESLint errors, verified with `npx eslint src/features/returns src/features/orders`, got a clean result — and the full gate stayed red. The remaining failure was `check-ui-vocabulary`, which runs from `pnpm check:invariants` and **is not ESLint at all**, so no folder-scoped ESLint invocation can ever surface it. The narrower check answered truthfully; it just answered a different question than the one being asked. Verify a gate with the gate's own command, and remember that `pnpm lint` chains the invariant scripts — a targeted run is a debugging aid, never a substitute.

**A long gate needs its RESULT to outlive the process — and use the harness's own background mechanism to get that, not a hand-rolled one.** #2382's integration run was cut short three times, each time leaving no exit code and only a fragment of output; a fragment is not a result, and reporting one as a result is how a partial red gets remembered as a real one. Writing the exit code to a file is right on its own merits. But a hand-rolled `nohup setsid bash -c '…' &` from inside a tool call produced **no log file at all**, while the harness's own background flag carried complete 126-suite runs in the same session — so the property that matters is the result outliving the process, not the detachment trick. Prune orphaned containers before relaunching: a killed run leaves its Testcontainers behind (9 and 13 of them here), and a long session degrading the Docker daemon is a far likelier cause of a cut-short run than any lifecycle limit.

**Corollary — a promised test that was never written is indistinguishable from a passing one.** #2381's plan specified a toast/notice overlap test; the implementation did not write it, and nothing failed, because nothing compares a plan's test list against a diff's. When a plan names a test, check it exists by name before calling the work done.

**Corollary, same shape — a cited SAFEGUARD that does not exist.** #2382's plan justified an editable-currency decision by pointing at an "existing refund-currency-mismatch guard". There is none; the only `currency-mismatch` in the tree belongs to `sales-documents`' threshold evaluator, an unrelated rule. A claim about a protection nothing verifies is load-bearing until somebody greps for it — and it is worse than a missing test, because it makes a reviewer *relax*. When a plan or a docblock leans on a guard, check the guard exists by name.

**Applies to**: any operator-facing alarm/badge/notice; any plan whose acceptance criteria name specific tests, or whose reasoning rests on a named guard.

**Source**: #2380 / #2381.

### An int-spec that cannot reach the route proves nothing — and it will say so as a business failure

**#2383.** A new `GET /returns/events` route was added, correctly declared before
`@Get(':returnId')`, and its integration spec failed **every** assertion with
`404 Not Found`. Read at face value that is a routing-order defect, and the
obvious "fix" is to move a decorator that was already in the right place.

The route was fine. The **spec** was requesting `/returns/events` while the
harness enables URI versioning, so every path needs `/v1`. Two details made this
worth an entry rather than a shrug:

1. **The 404 was indistinguishable from the real defect the test exists to
   catch.** A literal segment swallowed by a parameter route ALSO returns 404 —
   via `ReturnNotFoundError` → the global filter — so the symptom pointed
   straight at the hypothesis that was wrong. Debugging by hypothesis would have
   churned the controller indefinitely.
2. **The cheap discriminator is to probe a route you did not write.** One
   throwaway spec hitting `/returns` and `/returns/ingestion-availability` — both
   long-shipped, both passing in their own spec — returned 404 too. That
   collapses the search instantly: *nothing* on the controller is reachable, so
   the fault is in the request, not the routing. `Cannot GET /returns/events` in
   the body (Nest's own 404) versus a domain-shaped body is the same tell, one
   layer cheaper.

**When a new test fails in a way that indicts your new code, first check whether
it also indicts code you did not touch.** If it does, the test is wrong.

### A test expectation written before the seed path was read is a guess

**#2383, same spec.** Two assertions expected `['dispose', 'receive']` and got
`['opened', 'opened', 'dispose', 'receive']`. The extra entries were **correct** —
`upsertFromObservation` stamps `openedAt` from the observation, so a seeded
return really does contribute an `opened` fact. The expectations had been written
from the plan's source table rather than from what the seed helper actually
writes.

Harmless here because the surplus was visible. The dangerous direction is the
same mistake with a *narrower* expectation that happens to pass — `toContain`
where `toEqual` was meant, or a filter that quietly drops the rows a defect would
have produced. **Write the assertion against what the seed path writes, not
against what the design says it should.** And when a test's actual output is
richer than expected, establish whether the surplus is a defect or a fact before
editing either side — here it was the feature working.

### A barrel import and a module edge are different facts — "the edge already exists" must name which

**#2383.** A plan justified a new cross-context read with *"`orders` is an edge
`returns` **already has** — this is a new method on it, not a new edge."* That
was **true of the TypeScript barrel** (`libs/core/src/returns/**` really does
import `@openlinker/core/orders`) and **false of the NestJS module graph**, which
is the level dependency injection actually runs on: `ReturnsModule` deliberately
excludes `OrdersModule` and says so in three separate docblocks (*"NOT
`OrdersModule`, which imports seven siblings this context has no business
pulling in"*), reaching `orders` only through the leaf `OrderChangesModule` and a
report-don't-persist seam.

Injecting the service into `ReturnsService` would therefore have added exactly
the edge that module was designed to avoid — and the claim would have survived
review, because a reviewer checking "does returns import orders?" gets `yes`.

**The claim survives review precisely because it is true in one sense.** That is
the tell: a dependency assertion that does not name its LEVEL is not yet a fact.
There are at least three, and they disagree routinely:

1. **Barrel/type import** — `import type { X } from '@openlinker/core/orders'`.
   Costs nothing at runtime, so a context can carry dozens.
2. **NestJS module edge** — `imports: [OrdersModule]`. Pulls that module's whole
   transitive provider graph into this one, which is what the exclusion above is
   protecting against.
3. **Constructor DI on an injected token** — needs (2) to be satisfied
   *somewhere*, which is why "the interface layer already holds it" can be a
   complete answer while "the context already imports it" is not.

**Check the module file, not the import list.** And when the answer is that the
edge exists one layer up, that is usually the better place for the code: here it
moved the refund read to a controller whose module already imported
`OrdersModule`, which produced **strictly less coupling than the plan
described** — the rare direction for a mid-implementation correction.

### A safe fallback beside a confident wrong one is worse than two loud failures

**#2645 review, #2383's mapper.** One module authored the rule *"an act whose
actor is unknown gets NO eyebrow rather than a guessed one: an omitted
attribution is silent, a wrong one is a claim"* — and two functions below it,
`resolveBy` used a ternary that sent every `executedBy` value except one to
`"an operator"`. `null` included, and every future member.

Unreachable today (the column is `NOT NULL` with two members), so it would have
survived indefinitely. But `refundExecutedBy` is an **open string on the wire**,
so the day a `MasterRefundExecutor` writes a third value, every such row reads
`Refund confirmed · an operator` — OpenLinker attributing to a human a refund a
machine made, silently, on a surface built to be auditable.

**The tell was the asymmetry, not the ternary.** `resolveTitle`, twelve lines
down, already had an honest `unknownKind` arm. So the title failed safe while
the attribution failed loud and wrong, and *that combination is the dangerous
one*: **a safe title beside a confident wrong actor is more dangerous than both
failing, because the safe half makes the row look checked.** A reader who sees
`Refund confirmed` rendered correctly has no reason to doubt the `an operator`
beside it.

Two rules follow.

1. **Where one arm of a shape degrades honestly, every arm must.** When you write
   an unknown-value fallback, grep the same file for its siblings — the one that
   guesses is rarely the one you were editing.
2. **A closed-looking ternary over an open string is a default arm in
   disguise.** `x === 'a' ? A : B` is a total map only if the type is `'a' | 'b'`.
   Over `string`, it silently claims every future value is `b`. Use a
   `Record<string, T>` lookup and let the miss be `undefined`.

## A denormalised counter that sums two semantic classes must be scoped by EVERY reader, and "the published quantity is unaffected" is only half the blast radius

**Context**: ADR-061's advisory reservation ledger. A hold carries an immutable `atpEffect` stamp —
`published` reduces what OpenLinker promises, `diagnostic` records the hold and is contractually
inert. `inventory_items.olReservedQuantity` is denormalised over the ledger and legitimately sums
**both** stamps.

**Problem**: the design was justified with *"on a default install every hold is `diagnostic`, so
nothing published moves"*. That is true about the **published quantity** and silent about the
**counter**. Two shipped readers subtracted the raw counter — the admission guard
(`availableQuantity - olReservedQuantity >= q`) and the shortfall reconciler
(`olReservedQuantity > availableQuantity`) — so a stamp that promises nothing still refused
reservations and opened operator-visible "stock at risk" episodes naming real orders. It was not a
tail case: on the DEFAULT `omp_fulfilled` topology the marketplace ships, OL creates no `Shipment`,
no cancellation arrives, and the expiry sweep is fail-closed — so nothing ever closes a hold and the
counter grows monotonically for the life of the install. A healthy catalogue degrades on a clock.

**Rule**: when a denormalised aggregate sums rows of more than one semantic class, enumerate its
readers and scope each one, at the same time as the class is introduced. Reviewing "does the
headline output change?" is not enough — walk every consumer of the aggregate, including guards and
reconcilers that never surface a number of their own. And a value class whose whole contract is
*"record this, let it restrict nothing"* must be checked against that contract literally: any
operator-visible consequence at all — a refusal, an episode, a badge — contradicts it. Prefer one
shared SQL/expression definition for the scoped sum over per-reader copies, so a new reader inherits
the scoping instead of re-deriving it.

**Applies to**: `libs/core/src/inventory/**` (`ReservationRepository.applyGuardedAdd`,
`ReservationShortfallRepository`, `publishedReservedSum`); generally any denormalised counter or
cached aggregate in `libs/core`.

**Source**: PR #2628 review (ADR-061).

## When a test you wrote fails against an implementation you also wrote, decide which one encodes the decision you actually made — before changing either

**Context**: a narrowing where the same author owns both sides. In PR #2628 the fix scoped a
guard's *subtrahend* to one class of rows, and deliberately did **not** exempt the other class from
the guard's headroom requirement — a considered line, argued in the commit and the docblock. The
acceptance fixture written in the same sitting then asked for more units than that line permits, and
went red against correct code.

**Problem**: this is the inverse of the failure shape the rest of this ledger warns about. The
familiar danger is a test that passes for the wrong reason — self-satisfying, or green against a
harness rather than the behaviour. This one is rarer and worse: **the fixture encoded the design the
author had considered and rejected**, so the *correct* implementation is what makes it fail. The
instinct on a red test is to move the code toward the test, and here that would have reinstated the
rejected exemption and silently undone the fix the whole change existed to make — with a green suite
afterwards, and the review already passed. Author-owns-both-sides removes the usual protection: when
a test and an implementation come from different people, the disagreement surfaces as a
conversation; when they come from one person, it surfaces only as a red line that is cheapest to
make green.

**Rule**: a red test is a *disagreement between two artefacts*, not automatically a defect report
about the code. Before touching either side, name the decision in dispute out loud and check which
artefact encodes it — the one that can cite the ADR, the docblock, or the commit message wins, and
the other is the bug. Be most suspicious when the failure is *convenient*: if making the test pass
would relax a constraint you deliberately chose, treat that as the signal, not the fix. Then say so
in the report rather than quietly re-sizing the fixture, because "my test assumed the behaviour I
rejected" is evidence the constraint is easy to forget and belongs where the next person will see
it. A fixture corrected this way should carry a comment recording *why* its value is the ceiling, so
the next author does not re-derive the same wrong assumption.

**Applies to**: any test the change's own author writes against a constraint that change introduces
— guards, gates, validators, narrowings, refusals. Sharpest where the constraint is a *deliberate
non-exemption*, since nothing in the type system marks one.

**Source**: PR #2628 review (ADR-061) — `diagnostic-holds-are-inert.int-spec.ts`, where the guard's
subtrahend was scoped by `atpEffect` but a `diagnostic` claim still needs headroom the size of the
claim.

## A merge that drops a closing brace leaves no marker — check the seam, in a language a gate parses

**Context**: integrating OMS Wave 2 bodies A and C into body B. Both sides had appended a new block
at the same place in two files, so git produced a textbook additive conflict and the union looked
obviously right. In `orders.controller.ts` it aligned body A's trailing `};`/`}` with the closing
braces of body B's `toReservationShortfallDto`, silently truncating that method. In
`apps/web/src/index.css` it did the identical thing to `.stock-at-risk-callout__items`.

**Problem**: the two defects were caught by completely different luck. The controller is TypeScript,
so `pnpm type-check` failed loudly — but only because a resolution one line different would have
compiled and been *wrong* rather than unparseable. The CSS was not caught at all: it shipped through
lint, type-check, 4142 web unit tests and 130 integration suites in the previous merge round and was
only found a round later, by eye. **Nothing in the pipeline parses `index.css`**, so an unclosed rule
is invisible to every gate — and under CSS nesting it does not even error, it silently re-scopes the
following rules as descendants, so the styles are still "there" and simply never apply. Absent
conflict markers are not evidence of a correct merge; a green suite is not evidence either, for any
artefact no gate parses.

**Rule**: after resolving a conflict, re-read the **seam itself** — the last lines of the first block
and the first lines of the second — and confirm the first block still *closes*. Do it structurally,
not by eye: strip comments and compare `{` / `}` counts for the whole file, which takes seconds and
catches the whole class. Prefer this specifically where both sides append to one list and the
resolution is "obviously" a union, because that is exactly the shape whose closing punctuation is
identical on both sides and therefore eligible to be treated as shared context. And when the file is
one no gate parses (CSS, YAML, JSON fixtures), treat the structural check as **mandatory** rather
than a double-check, since nothing downstream will do it for you.

**Partly graduated (#2674)**: the stylesheet half of this lesson is now a gate.
`scripts/check-css-structure.mjs` runs under `pnpm lint` (chained into `check:invariants`) and fails
on an unclosed block, a stray `}`, an unclosed `(`, a stray `)`, an unclosed comment or an
unterminated string in any `.css` / `.scss` / `.sass` / `.less` file, reporting `file:line:column`.
Parenthesis balance was added by #2677: a dropped `)` in `@media (min-width: 700px {` leaves braces
balanced and still kills the block. One thing it deliberately does not do, so the manual habit above
still matters everywhere else: it does not parse **YAML or JSON fixtures**. The seam re-read remains
the rule for every artefact the gate does not cover.

**Applies to**: any merge or rebase touching an append-heavy file — a stylesheet, a barrel, a job-type
union, a DI provider list, a long positional constructor. Sharpest when several parallel bodies of
work land in one integration branch, because every one of them appends at the same seam.

**Source**: PR #2628 Wave-2 integration merges (bodies A and C). Also surfaced two stale counts of
the same family: the ADR-050 lane tripwire's dummy-handler count was wrong on *both* sides and its
test could not fail (surplus constructor args become `undefined`), and the orders Status-cell row
height was documented as four lines by two bodies independently when the composition is six.
## A paged read that stops on a budget must throw, never return a short array

**Context**: epic #2590 hit this three separate times in the PrestaShop adapter - the pack-component read (#2598), a filtered list read (#2616), and the shared helper itself (#2608).

**Problem**: each unbounded list read had its own paging loop, and every one of them ended the same way: stop after N pages (or after one), return what was read. The caller receives a short array, and **nothing anywhere distinguishes "that is the whole collection" from "that is as far as I looked"**. The consequences are silent and land far away - a pack whose components were half-read is priced wrong, a filter that returned page one links the wrong products, and a partial enumeration feeding anything that reasons about *absence* turns a paging bound into a false deletion (which is [ADR-048](./architecture/adrs/048-incremental-catalog-replication.md) decision 2's whole subject, and exactly what its deleted `MAX_PAGES` guard did one layer up: it warned `pagination may be truncated` and then returned `outcome: 'ok'`). A `truncated: true` flag beside the data is the same defect wearing a hat - it is only as good as every caller checking it, and the callers that most need to are the ones that read a shorter array as a smaller world.

**Rule**: page to the end of the collection or throw. End paging only on a **short page**; filling the whole budget is an error, not a completion. Route every unbounded list read through the shared helper (`readAllPrestashopResourcePages` / `findAcrossPrestashopResourcePages` in `libs/integrations/prestashop/src/infrastructure/http/prestashop-paged-read.ts`), which throws `PrestashopTruncatedReadException` naming the resource, connection and budget. Two related traps come free with it and are worth knowing separately: an offset scan with **no `ORDER BY` has no tiling guarantee at all** (MySQL may repeat a row and never return another - the #2605 order-feed failure), so a paged resource read injects `sort: ['id_ASC']`; and the page size is a **per-connection configuration value**, so a budget expressed in pages means something different on each shop - express it in rows and convert. A call site that must degrade on other errors still has to rethrow the truncation explicitly (the pack resolver does).

**Applies to**: `libs/integrations/prestashop/src/**` - any list read over a paginated resource. The defect class is not PrestaShop-specific; any adapter growing its own paging loop is due for it.

**Source**: #2608 (the policy + helper), #2598, #2616, #2605; [ADR-068](./architecture/adrs/068-page-to-the-end-or-fail-loudly.md).

## In PHP, `empty()` is true for a stored `"0"` - test for absence explicitly, and remember `id_shop = 0` means global

**Context**: two independent instances in the same epic's PrestaShop module. The 1.10.0 upgrade seeds two operator-visible defaults (#2652), and the 1.5.0 settings migration partitions configuration rows into global and per-shop (#2602).

**Problem**: PHP's `empty()` is true for `0`, `"0"`, `""`, `null` and `false` alike, so an upgrade guard written as `if (empty($stored))` treats a **deliberately chosen zero** as an unset value - and, because a module upgrade re-runs, it silently resets that operator's choice on every version bump, with no error and nothing in the logs. The sibling case is the same shape in someone else's data model: the settings migration selected shop-scoped rows with `id_shop IS NOT NULL`, but PrestaShop core treats `id_shop = 0` as **global** (its own `sqlRestriction` defends against the zero, and legacy dumps, SQL imports and third-party writes all produce such rows). On such a database the migration picked the global row up as per-shop, wrote the global value into that same row, and then deleted it - so the webhook signing secret ended up in no row at all, webhooks stopped authenticating, and there was nothing left to recover the value from.

**Rule**: in PHP, never use `empty()` to mean "not set". Test the states you actually mean - `$stored === false || $stored === null || $stored === ''` for a `Configuration::get*` read, which returns `false` for an absent key. And before writing a predicate over somebody else's column, check what **their** code treats as the sentinel: for PrestaShop's `id_shop` / `id_shop_group`, global is `NULL` **or** `0`, so the predicate is `COALESCE(id_shop, 0) <> 0 OR COALESCE(id_shop_group, 0) <> 0`. Pin both with a test against real MySQL - a unit test with a mocked configuration store cannot observe either bug.

**Applies to**: `apps/prestashop-module/openlinker/**`, especially `upgrade/upgrade-*.php` (which re-run) and any migration partitioning `ps_configuration`; more generally any PHP guard over a numeric setting.

**Source**: #2652 (`upgrade-1.10.0.php`), #2602 (the `id_shop = 0` predicate, pinned by two MySQL tests that both fail under the old one).

## A job's lane is chosen by the cost of starving it, which is a property of its TRIGGER, not of its type

**Context**: `master.product.syncByExternalId` was registered in the `realtime` lane ([ADR-050](./architecture/adrs/050-workload-isolation-concurrency-lanes.md)). It is a webhook-driven single-product sync that someone is waiting on - and it was *also* the child the catalogue sweep enqueued a budget wide, every tick (#2594).

**Problem**: one job type carried two different costs of starvation, so the lane assignment was wrong in **both** directions at once. A catalogue cycle filled the `realtime` lane's per-scope slots ahead of a buyer's order, *and* the catalogue was throttled to a cap deliberately sized small for waited-on work. The measurement made the second half unmistakable: raising the connection's own rate limit from 60 to 300 req/min moved shop traffic from 50 to only 63 req/min, because the limiter was never the ceiling - the lane cap was. A sibling instance had the same flavour with a different field (#2609): `inventory.propagateToMarketplaces` was enqueued with a synthetic all-zero connection id, so every stock write in the installation shared one scope and a `fan-out` per-scope cap of 1 serialised all of them - measured on the demo stack as a queue growing ~145 jobs/h faster than it drained. Right lane, meaningless scope.

**Rule**: before registering a job type in a lane, ask *who is waiting on this instance* - and if the answer differs by trigger, **split the type** (`…syncFromSweep` beside `…syncByExternalId`, both registered against the same handler instance) rather than picking the lane that hurts less. Keep both types registered across a deploy so a child queued under the old name still runs and the boot coverage assertion still holds. Separately, check that the job's `scope` names something real: a synthetic or constant scope id silently turns a per-scope cap into a global one, and the symptom (a queue that grows under ordinary operation) looks like a capacity problem rather than a configuration one. And do not reach for a new lane - ADR-050 decision 1 makes a fifth lane a reversal gate, not a tuning step.

**Applies to**: `apps/worker/src/sync/handlers/handler-registration.service.ts` (every `register(jobType, handler, lane)` call); any enqueue site supplying a `connectionId` that is not a real connection.

**Source**: #2594 (the split + the first measured `bulk` caps), #2609 (the scope), [ADR-050](./architecture/adrs/050-workload-isolation-concurrency-lanes.md) § Amendment (#2594) and § Amendment (#2609).

---

## `overflow` only clips a descendant the box is a containing block for — a `position: static` scroller clips nothing absolute

**Context**: the Wave-2 responsive audit (#2388), measuring `/orders` at 768 px.

**Problem**: `.data-table__container` declared `overflow-x: auto` and was believed to bound its
contents. It does not bound an **absolutely-positioned** descendant, because an element only clips a
descendant for which it is in that descendant's containing-block chain, and a `position: static` box
never is. `.sr-only` is `position: absolute`, so every screen-reader label sat at its static x —
inside the 1176 px-wide table — escaped the container entirely, and extended the **document's** own
scroll area: `documentElement.scrollWidth` 947 against `clientWidth` 768, with the page really
scrolling ~180 px sideways onto blank space.

It was invisible to the obvious diagnostic. Scanning for elements whose `right` exceeded the viewport
and excluding the allowed scroll containers returned **zero** offenders, because the only offenders
were 1 px and `clip`ped — visually absent, structurally load-bearing. `document.body.scrollWidth`
also read a clean 768; only `documentElement` disagreed.

**Rule**: a scroll container that must actually bound its contents needs `position: relative` as well
as `overflow`. When `documentElement.scrollWidth > clientWidth` but nothing visible overflows, look
for absolutely-positioned descendants — `.sr-only` first — and check whether their nearest scrolling
ancestor is positioned. Confirm a page really scrolls by assigning `scrollLeft` and reading it back;
`scrollWidth` alone does not prove a user can reach it, and `body.scrollWidth` can disagree with
`documentElement`'s.

**Applies to**: `apps/web/src/index.css` — any rule pairing `overflow` with content that may contain
absolutely-positioned descendants.

**Source**: PR #2676 (#2388).

## A `max-width` breakpoint must be the fractional complement of its `min-width` partner, or the two bands overlap by one pixel

**Context**: same audit; `/settings/who-decides` at exactly 768 px.

**Problem**: `.who-decides-row` was guarded by `@media (max-width: 768px)`, which **matches at
768 px**, while `DataTable`'s own card/table switch and all three `hide-below` queries use
`767.98px`, which does not. At that one width `matchMedia('(max-width: 767.98px)')` was `false` while
`matchMedia('(max-width: 768px)')` was `true`, so the authority row rendered its single-column mobile
layout while every table on the page was still in its desktop branch — two components disagreeing
about which band they were in, at one of the three audited widths.

**Rule**: the house complement of a `min-width: N` band is `max-width: (N - 0.02)`, not
`max-width: N`. `apps/web/src/index.css` uses `479.98` / `767.98` / `1023.98`, and
`data-table.tsx` reads `(max-width: 767.98px)` — match those exactly rather than rounding. Test the
boundary AT the breakpoint, not one pixel either side, and read the branch off `matchMedia` rather
than inferring it from a rect: a classic scrollbar makes `clientWidth` ~15 px narrower than the width
media queries evaluate against, which at a boundary inverts the reading.

**Applies to**: `apps/web/src/index.css`; any component pairing its own media query with
`DataTable`'s card/table switch.

**Source**: PR #2676 (#2388), asserted by `who-decides-styles.test.ts`.

---

## A captured exit file proves nothing unless its mtime belongs to THIS run — and HEAD, not an exit code, is what proves a commit happened

**Context**: the long-running-gate pattern this repo leans on for anything past the Bash tool's timeout — launch detached, redirect to a log, capture `echo $? > <name>.exit`, then poll for the file. Used across a session for `pnpm lint`, `type-check`, `test`, `test:integration` and finally `git commit` (whose pre-commit hook runs the full lint + test and comfortably exceeds ten minutes).

**Problem**: **a stale artifact and a fresh one are identical by content.** A `.exit` holding `0` and a `.log` ending in plausible output look exactly the same whether they were written thirty seconds ago or in a previous session, and nothing in the pattern forces a freshness check. It failed twice in one session, escalating each time. First a `tc.log` left over from an earlier run was read as the current type-check — the log even ended in `apps/api type-check: Done`, so the wrong answer was the *reassuring* one. Then, at the worst possible moment, a `commit.exit` dated 34 minutes earlier held `0` while the real `git commit` was still executing its hook: the pattern reported a successful commit, and `git log` showed `HEAD` still on the base commit. The failure mode has no error anywhere in it — the danger is precisely that the stale answer is plausible, and a stale `0` next to a still-running command is indistinguishable from success. Shared or long-lived scratch paths make it worse, since a concurrent agent's run can supply the plausible file.

**Rule**: an artefact is evidence only when its mtime belongs to **this run** *and* its path **cannot be reached by a sibling** — two conditions, not one; satisfying either alone still admits a plausible wrong answer. Cheapest sufficient practice, in the pattern itself: **delete the `.exit` and `.log` immediately before launching**, use a session-scoped (never shared `/tmp`) path, and when a result is surprising or load-bearing, check the file's mtime — or have the runner write its own start timestamp — before trusting it. If a `.exit` exists but the log is still growing, the file is stale by definition; the live process is the authority, not the file. And for anything with a durable side effect, **verify the side effect, not the exit code**: `git rev-parse HEAD` is the only proof a commit landed (the absence of an error is not), and the remote ref (`git rev-parse origin/<branch>` equalling local `HEAD`) is the only proof a push did. **The path itself is half the freshness question**: a bare `/tmp/<gate>.log` is reachable by every concurrent agent, so "is this mine?" and "is this from this run?" are two separate checks and the first one has no mtime to consult. Observed live on #2404 — a `/tmp/lint.log` read as the current lint belonged to a **sibling worktree** running its own gate at the same moment, which is worse than the own-stale-run case above because the file was genuinely fresh, plausible, and about a different tree. Namespace gate artifacts by issue *and* worktree (`/tmp/2404-lint.log`), delete them before each launch, and never a bare `/tmp/lint.log`. This sharpens the existing "never pipe `git commit` through `tail`/`head`" lesson — the pipe was one way to lose the exit code, and a stale file is another, but both are covered by checking the thing the command was supposed to change.

**Applies to**: every detached long-running gate (`pnpm lint` / `type-check` / `test` / `test:integration` / `build`, `git commit` under the pre-commit hook); any agent workflow using a scratchpad `*.exit` / `*.log` convention.

**Source**: #2390 (two occurrences, the second a falsely-reported commit); sharpened by #2404 (a concurrent sibling worktree's log read as this run's).

## A zero-rows assertion about what a MIGRATION does is vacuous under a `synchronize`-built harness

**Context**: #2405 had to prove that no migration seeds an `openlinker` connection row — ADR-055's zero-config non-negotiable, because a seeded row enters every existing install's authority candidate sets and flips previously-single-candidate selections to `ambiguous`.

**Problem**: the obvious test — boot the integration harness, assert `COUNT(*) = 0` — **cannot fail**. `libs/shared/src/database/database.module.ts` sets `synchronize: NODE_ENV !== 'production'` and `migrationsRun: false`, so the harness schema is entity-derived and **no migration runs in that path**. The assertion is green whether or not a seeding migration exists, which is worse than no test because it reads like coverage. This is the same root cause as the pre-existing "migration-only FKs don't exist there" entry, one step further: there, a real constraint was *absent*; here, a whole class of migration *effects* is unobservable.

**Rule**: to assert anything about what the migration chain **does** (or does not do), build it for real — a second database on the same Testcontainers Postgres with `synchronize: false`, then `runMigrations()`. Copy `apps/api/test/integration/fulfillment-work-migration-parity.int-spec.ts` (#2392), which also carries the `uuid-ossp` workaround (#2684) and the teardown order. Always include a **non-vacuity** assertion that the chain built the table first, or two empty result sets compare equal and the file asserts nothing. And prove the test can fail: add a temporary seeding migration, watch it go red **for the right reason** (an assertion failure with `Tests: N failed`, not a compile error with `Tests: 0 total`), then delete it.

**Applies to**: any claim about migration behaviour; `apps/api/test/integration/**`.

**Source**: #2405 (the parity spec from #2392 is now load-bearing for a second issue).

## A manifest that advertises no capabilities stamps an EMPTY `enabledCapabilities`, permanently

**Context**: #2405 shipped the OL-OMS manifest with `supportedCapabilities: []`, following the Erli #980 precedent that a capability name enters the manifest together with the adapter that delivers it.

**Problem**: `ConnectionService.create` defaults `enabledCapabilities` from the manifest when the caller omits it, and that column is stamped at create and **never retro-filled** (the #2085 shape). So a connection created against an empty manifest carries `enabledCapabilities: []` for ever, and both `getCapabilityAdapter` and `listCapabilityAdapters` gate on it — meaning a capability added to the manifest *later* is unusable on every connection created before it, throwing `CapabilityNotEnabled` with a log line reading `enabled: <none>`.

**Rule**: when a PR adds a capability name to a manifest that previously advertised fewer, it must also retro-fill `enabledCapabilities` on existing connections of that `platformType` **in the same PR**. An UPDATE-only migration is the right shape and does not conflict with a "nothing is seeded" assertion, which is about INSERTs. Say so explicitly in the issue that defers the capability, or the obligation is discovered by an operator instead.

**Applies to**: `apps/api/src/integrations/application/services/connection.service.ts`; any adapter manifest whose `supportedCapabilities` grows after connections exist. **Named obligation: #2409**, which adds `FulfillmentExecutor` to the OMS manifest.

**Source**: #2405.

## A "bootstrap the missing prerequisite" remedy wired as an automatic side effect makes its own guard unreachable

**Context**: #2407 refuses to enable fulfilment routing until at least one active `inventory_location` exists, and offers a one-click bootstrap that mints `MAIN` as the remedy.

**Problem**: the tempting wiring is to mint the location automatically — on connection create, on enable, or from a migration. Every one of those makes the refusal **unreachable**: the precondition is satisfied by the same act that would have violated it, so the guard is dead code that no test can exercise except by deleting the seeding it was written against. Worse, the automatic row is a *fabrication* — a bootstrapped location holds no stock and has no country, so seeding it silently converts "this install has not been configured" into "this install has a warehouse", which is a claim about the operator's business that OpenLinker is not in a position to make.

**Rule**: a remedy offered by a guard must be an **explicit operator action**, never a side effect of the transition the guard sits on and never a migration. Keep the mint idempotent (insert-then-recover on the unique key, not a read-then-write), report what it did and did not create so a re-run is visibly a no-op, and keep the guarded write and the remedy on separate routes so a test can drive the refusal, apply the remedy, and re-drive the same request as the control.

**Applies to**: any first-run precondition guard and its bootstrap; `apps/api/src/integrations/application/services/connection.service.ts`, `libs/core/src/inventory/application/services/location.service.ts`.

**Source**: #2407.

## A hidden control is not a guard — assert the endpoint refuses independently

- **Context**: #2666, the automation retry chain. `resolveRetryEligibility` is read by two
  surfaces: the run projection (which decides whether `Try again` renders enabled) and the
  retry endpoint (which enforces the refusal). Its own docblock already states the rule —
  *"the projection is a rendering fact and this is the guard. If only the endpoint knew, the
  UI would lie; if only the UI knew, a direct call would bypass it."*
- **Problem**: the terminality fix bounded a retry chain by an attempt budget, and the design
  read as complete because the frontend hides the `Try again` control on a superseded row
  (`AutomationRunActions` returns `null` on `!needsAttention`). But the eligibility rule never
  tested supersession, so `POST /automations/runs/{id}/retry` on an already-retried parent
  still succeeded — minting a second chain head whose budget restarted at 1. The budget
  bounded each branch while the number of branches stayed unbounded, and the attention count
  grew a second row for one underlying failure: the exact defect the issue existed to close,
  restored through the API path. No test failed, because every test drove the UI's predicate.
- **Rule**: when one predicate gates both a rendered affordance and an endpoint, write a test
  that calls the **endpoint** with the affordance's precondition violated. "The button is
  hidden" is not evidence the request is refused. Ask specifically: *which arm of this rule
  does only the UI know about?*
- **Applies to**: any pure rule consumed by both a projection/DTO and a controller —
  `resolveRetryEligibility`, `isAutomationRunAttentionWorthy`, `checkRequiredToSell`,
  `resolveSalesDocumentRouting`, and the `check-*-mirror.mjs` family that exists for the same
  class of split-brain.
- **Source**: #2666 (plan-stage `/tech-review`, escalated to BLOCKING before implementation).

---

## Grep the live `@Controller` prefixes and the DTO class names before adding a route — neither collision fails anything

**Context**: #2953 added an operator CRUD surface for the OL fulfilment router's ruleset. The
natural prefix was `connections/:connectionId/routing-rules`, and the natural response class was
`RoutingRuleResponseDto`. Both were already taken by
`apps/api/src/mappings/http/fulfillment-routing.controller.ts` — the ADR-012 *dispatch* surface
(#836), which answers a different question over a different table.

**Problem**: two silent collisions, neither of which any gate in this repo detects.

- **Duplicate route path.** NestJS registers both handlers for `GET /connections/:id/routing-rules`
  and the first-registered wins. Depending on module order in `app.module.ts`, either the dispatch
  rules or the sourcing rules become unreachable — no boot error, no failing test.
  `route-authorization-coverage.spec.ts` walks every controller but checks **decorators**, not path
  uniqueness, so it stays green either way.
- **Duplicate DTO class name.** `@nestjs/swagger` keys schema definitions by CLASS NAME, so a
  second `RoutingRuleResponseDto` in a different folder silently overwrites the first in the
  generated OpenAPI document. Both classes compile, both are type-correct, and the published
  contract ends up describing one surface with the other's fields.

**Rule**: before adding a controller, run `grep -rn "@Controller('" apps/api/src` and confirm the
prefix is unclaimed; before naming a DTO, grep the class name across `apps/api/src/**/dto`. Prefer
a prefix that names the **question the surface answers** (`sourcing-rules`) over one that names the
mechanism (`routing-rules`), because the mechanism word is the one two unrelated features
independently reach for. Where the two surfaces are deliberately kept apart by an ADR, say so in
each controller's docblock and point at the other.

**Applies to**: any new `apps/api` controller or request/response DTO — especially in a domain
where an adjacent context already owns similar vocabulary (`routing`, `fulfillment`, `mapping`,
`status`).

**Source**: #2953 (caught by `/pre-implement` before implementation; both collisions were in the
first draft of the plan).

---

## Format only the touched files with the workspace's own pinned prettier binary — never `npx prettier`

**Context**: #3031 touched ten files. A convenience pass over all of them with `npx prettier
--write` (intending to just clean up the new hunks) reformatted every one **in full** — hundreds of
unrelated lines, stripping trailing commas from every multi-line call/array/constructor across
files nobody was asked to touch.

**Problem**: `npx prettier` resolves (and may fetch) a prettier build outside this pnpm workspace's
`node_modules`, so it does not reliably pick up the repo's pinned `prettier@3.2.5` or apply
`.prettierrc` (`trailingComma: "es5"`) the way the workspace's own tooling does. The result reads
like an intentional whole-file reformat and is easy to miss in a large diff — `git diff --stat`
before-and-after is the tell (a 12-line intended change became 700+ lines across 5 files). Re-running
the SAME command with the LOCAL binary (`node_modules/.bin/prettier` / `pnpm exec prettier`)
reproduced the identical mass-reformat, which ruled out a version mismatch and confirmed the
project's own quality gate (`pnpm lint` → `.eslintrc.js`'s `extends: ['prettier']` is
`eslint-config-prettier`, which only *disables* conflicting stylistic ESLint rules — it does **not**
run `eslint-plugin-prettier`) never enforces prettier formatting as a lint error, and CI has no
separate `format:check` step either. So running prettier at all here bought nothing the gate needed
and cost a large, unreviewable diff.

**Rule**: don't run prettier as a formatting pass on a diff unless the task is specifically a
formatting task. When touching a handful of files, format by hand to match the surrounding style
(the existing lines are the spec) and verify with `git diff --stat` that only the intended lines
changed. If prettier must run, target the exact files with the local pinned binary
(`node_modules/.bin/prettier --config .prettierrc --write <files>`), never `npx prettier`, and
`git diff --stat` immediately after to catch a whole-file reformat before it's mixed into a commit.

**Applies to**: any edit to existing `*.ts`/`*.tsx` files in this repo, especially a small,
surgical change to a large pre-existing file.

**Source**: #3031 (caught before commit by comparing `git diff --stat` line counts against the
size of the intended change).

---

## A more destructive reset needs its own audit before it is made global — do not just copy the sibling suite's fix

**Context**: #2999, the worker-side twin of #2986/PR #2996. `apps/worker/test/integration`
holds 27 int-specs sharing one Testcontainers Postgres + Redis at `maxWorkers: 1`, and
`jest-integration.cjs` declared no `setupFilesAfterEnv` at all — so six specs
(`automation-dispatch-boot`, `automation-emission-boot`, `fulfillment-no-injection-boot`,
`fulfillment-router-binding-boot`, `invoicing-auto-issue-boot`, `oms-module-boot`) reset
nothing between their own test cases, and 21 more only reset in `afterEach`, which is a
courtesy to the next FILE, not isolation for the current one.

**Problem**: the api's fix (root `beforeEach`/`afterEach` via `setupFilesAfterEnv`) could not
be copied blindly. The worker's `reset()` is materially more destructive — alongside
Postgres `TRUNCATE`s it calls `redisClient.flushDb()`, wiping ALL of Redis, and the worker
harness boots a real background consumer (`MasterDeletionToJobHandler`, gated by neither of
the two env vars the harness already forces off for this reason) holding live stream
consumer groups and Pending Entries Lists. Registering the global hook without first
checking whether any spec creates a consumer group / dedup key / lock in `beforeAll` and
reads it back from a LATER `it()` in the same file would have risked breaking exactly the
kind of test the fix should never touch, and the failure would have looked like a consumer
bug rather than a harness one.

**Rule**: before making a MORE destructive reset (one that clears more than a plain table
truncate — a full cache flush, a stream wipe, anything shared infrastructure depends on)
unconditional between every test case, audit every file in the suite for what it creates
OUTSIDE its own test body (`beforeAll`) and reads back INSIDE a later, sibling test body.
Record the audit in the PR/commit rather than asserting safety from the sibling suite's
precedent — a fix that was safe for Postgres-only truncation is not automatically safe for
a whole-Redis flush.

**Applies to**: `apps/worker/test/integration/**`, wired in
`apps/worker/test/jest-integration.cjs` via `setup-each.ts` (which carries the full
per-spec audit) and guarded by `harness-isolation.int-spec.ts`.

**Source**: #2999.

---

## Bound the fan-out when the hook escalates to the full suite; never reach for `--no-verify`

**Context**: a change that touches a core context's top-level barrel
(`libs/core/src/<ctx>/index.ts`) or its `<ctx>.tokens.ts` is classified by
`scripts/smart-test.mjs` as a **wide** trigger (`CORE_BARREL_RE` /
`CORE_TOKENS_RE`) — correctly, since both are published-contract changes. The
wide branch then runs `pnpm test`, which is `pnpm -r test`.

**Problem**: `pnpm -r` fans out at pnpm's DEFAULT `workspace-concurrency` of
**4**, so four packages' Jest instances run at once, each defaulting to about
`cores - 1` workers. On a memory-constrained machine that is an OS OOM-kill,
which surfaces as `signal=SIGKILL` / `exitCode=null` and reads like a test
failure rather than a resource one. `test:ci` was bounded to
`--workspace-concurrency=2` back in #976 for exactly this, but the pre-commit
hook's path was never bounded — so the same machine passes CI-shaped runs and
dies on a commit.

The tempting escape is `git commit --no-verify`, and it is the wrong one: it
skips **lint and type-check as well**, so the commit lands verified by nothing.
On a stacked epic whose PRs target a sibling branch rather than `main`, CI does
not run either (`ci.yml` is `pull_request: branches: [main]`), so the hook is
the only gate there is.

**Rule**: bound the fan-out for that one commit instead of skipping the gate —

```
npm_config_workspace_concurrency=1 git commit -s -F <message-file>
```

Where a full local run is genuinely impractical, run `pnpm lint` and
`pnpm type-check` by hand plus the suites for every package the diff touches,
and say so in the commit body. "I skipped the hook" and "I ran the gate another
way" are different claims and the reader cannot tell them apart afterwards.

**Applies to**: any commit touching `libs/core/src/<ctx>/index.ts` or
`libs/core/src/<ctx>/<ctx>.tokens.ts`; more generally any diff `smart-test.mjs`
classifies wide. See `docs/testing-guide.md` § "Red suite with `SIGKILL`" for
diagnosing the OOM itself — that section does not name this trigger.

**Source**: #3188 (rider), building on #976.

---

## Read GitHub issues and retarget PRs through `gh api`, not `gh issue view` / `gh pr edit`

**Context**: this repository still carries Projects (classic) data, and the
`gh` CLI resolves `repository.issue.projectCards` on several of its
higher-level commands.

**Problem**: both `gh issue view <N>` and `gh pr edit <N> --base <branch>` fail
outright with

```
GraphQL: Projects (classic) is being deprecated in favor of the new Projects
experience ... (repository.issue.projectCards)
```

This is not a transient error and no flag avoids it. It matters more than a
missing convenience: several `docs/plans/*.md` instruct the reader to retarget
a dependent PR with `gh pr edit <n> --base main`, which cannot work, and a
stacked epic needs exactly that operation.

**Rule**: use the REST endpoints, which are unaffected —

```
gh api repos/openlinker-project/openlinker/issues/<N> --jq '.title + "\n" + .body'
gh api repos/openlinker-project/openlinker/pulls/<N> -X PATCH -f base=<branch>
```

Note also that `gh pr checks <N>` returns nothing for a PR targeting a sibling
branch; the working read is
`gh api repos/openlinker-project/openlinker/commits/<branch>/check-runs`.

**Applies to**: any agent or contributor scripting against this repo's issues
and PRs, and to the plan documents that still recommend `gh pr edit`.

**Source**: #3188 (rider).

## A leaf-bound value import from a main `@openlinker/core/<ctx>` barrel can undefine a DI token in a sibling context

**Context**: #3187 threaded the three-state buyer tax id onto the fiscal-receipt path, and its
mapper reached for `decodeBuyerTaxIdColumn` through `@openlinker/core/orders` — the main orders
barrel. That barrel publishes `OrdersModule` and every orders service, one of which
(`SalesDocumentViewService`, #2516) value-imports `@openlinker/core/fiscalization` straight back.

**Problem**: a real CJS cycle, `invoicing -> orders -> fiscalization -> invoicing`, whose only
symptom was a Nest error that names the wrong culprit: *"Nest can't resolve dependencies of the
SalesDocumentViewService (…, ?, …), make sure the argument dependency at index [2] is available in
the RootTestModule context"* — while the spec provided all five tokens. `?` there does **not** mean
a missing provider. It means the token the `@Inject()` decorator recorded was `undefined` at class
evaluation, because the barrel it came from was still mid-load. Twenty-four tests failed on that
one import, and two plausible fixes (a type-only import of the fixture class, reordering the spec's
own imports) each moved the number without touching the cause.

**Rule**: when a Nest dependency error prints `?` for a token the test clearly provides, stop
looking at the providers array and log the token at the *service module's* own evaluation
(`console.log(String(TOKEN))` above the `@Injectable()`); `undefined` proves a cycle. Then fix the
cycle at its source — import the symbol from the context's `@openlinker/core/<ctx>/types`
cycle-breaker sub-barrel, which publishes the vocabulary without the module, the services or the
ORM entities. Never repair it by reordering imports in the spec: that moves which module loses the
race, so the failure reappears one level up (here, `OrdersModule`'s own `imports` metadata lost
`FiscalizationModule`) and the production cycle survives untouched.

**Applies to**: any `libs/core/src/<ctx>` file importing a *value* from a sibling context's main
barrel, and especially the mutually-importing `orders` / `invoicing` / `fiscalization` triangle.

**Source**: #3189 (fixing an edge introduced by #3187); the sub-barrel contract is
`docs/engineering-standards.md § Import Aliases` and `scripts/check-types-sub-barrels.mjs`.

## A guarded UPDATE's cross-table subquery does not see a concurrent committer, even after the row lock unblocks

**Context**: `ReservationRepository.applyGuardedAdd` guards a reservation claim with one
`UPDATE inventory_items SET olReservedQuantity = ... WHERE availableQuantity - (SELECT SUM(...)
FROM reservations WHERE ...) >= $delta`. Two concurrent claims for the last unit of stock
(different `orderRecordId`, same position) intermittently both got granted in CI —
`reservations-ledger.int-spec.ts`'s "exactly one of two concurrent claims" test failed with
`granted.length === 2`.

**Problem**: PostgreSQL's READ COMMITTED re-check (EvalPlanQual) for a blocked UPDATE only
refetches the ROW BEING UPDATED once the blocking transaction commits — it does **not** take a
fresh snapshot for a correlated subquery against a *different* table referenced in the WHERE
clause. The subquery still runs against the snapshot the statement started with, which predates
the other transaction's commit. So transaction B, blocked on the `inventory_items` row A holds,
unblocks after A commits, re-checks the row itself against the new version, but its subquery
into `reservations` still doesn't see A's just-committed reservation row — B computes the same
"nobody else holds this" sum A did, and both pass the availability guard. This is documented
Postgres behavior ("it does not see effects of [concurrent] commands on any other rows in the
database" — PostgreSQL docs § Read Committed Isolation), not a driver or ORM bug, and it only
manifests when the two transactions' timing causes one to actually block on the other — hence a
CI-only intermittent failure rather than a deterministic one.

**Rule**: when a guard's WHERE clause combines the target row with a correlated subquery
against another table, acquire the target row's lock as its **own** prior statement
(`SELECT ... FOR UPDATE`) before issuing the guarded UPDATE. The guarded UPDATE then runs as a
brand-new statement that only starts once the lock is actually held — under READ COMMITTED,
a new statement always takes a fresh snapshot, so the concurrent committer's row is now visible
to the subquery. A single statement that both locks and reads cross-table state cannot be made
safe this way; it must be split into two.

**Applies to**: any guarded `UPDATE ... WHERE <column> - (SELECT ... FROM <other table>) >= ...`
pattern — currently `libs/core/src/inventory/infrastructure/persistence/repositories/reservation.repository.ts`'s
`applyGuardedAdd`.

**Source**: PR #3035 CI failure, fixed same-branch.

---

## A cache that exists is not a cache that hits — measure the key, not the directory

**Context**: #3271 investigated why the `Test` job takes 14m54s. The self-hosted
runner's containers are long-lived and their jest cache directory held **33 GB
across ~2M files**, written to daily. Every surface reading suggested a healthy,
warm cache, so "add caching" was rejected as already done.

**Problem**: the cache was never read back. Jest's transform-cache key is a
function of the file's content **and** its mtime, and `actions/checkout` rewrites
every file on every run. Each run therefore minted a complete new set of keys,
could not match the previous run's entries, and appended a full new set beside
them. Jest applies no TTL, size cap or eviction to that directory, so it only
grew. Measured on `libs/integrations/prestashop` with content byte-identical
throughout: warm 73-82 s, after a bare `touch` of `libs/core/**/*.ts` 168.7 s
**and 1030 freshly written cache entries**. `pnpm install` and `pnpm -r build`
invalidated nothing; only mtime did.

The size of the directory was actively misleading: it was large *because* it was
never hit, and reading it as evidence of warmth inverted the diagnosis.

**Rule**: to decide whether a cache helps, measure a repeat run against a cold
one and count the entries the repeat *writes*. Zero new entries means a hit; a
full new set means the key moved. Never infer hit-rate from the cache's presence,
age or size.

**Applies to**: any CI cache — jest transform cache, ts-jest, pnpm store, build
output — especially on long-lived self-hosted runners where a stale cache never
disappears on its own.

**Source**: #3271.

---

## A safety test must vary the exact dimension the mechanism keys on

**Context**: #3271 pins every tracked file to one fixed mtime so the jest cache
can hit. That is only sound if a *changed* file still misses the cache, so the
change was gated on a safety test: break a file, roll its mtime back to the
identical stamp, confirm the suites fail.

**Problem**: the first version of that test appended a line. It failed the suites
as hoped — but it had changed the file's **size** as well as its content, and
jest's file-metadata check is `(mtime, size)`. The test therefore proved nothing
about the case that actually matters: content that changes while both mtime and
size stay identical, which a one-character edit produces routinely. Had the key
been `(mtime, size)` rather than content-derived, the test would still have
passed and the change would have shipped a CI that silently runs stale code.

The corrected test replaced one word with another of equal length, preserving the
byte count exactly (20069 → 20069), and still failed 21 suites — which is what
established the key is content-derived.

**Rule**: when a change is gated on a safety property, write the test so that
every dimension the suspected mechanism could key on is held constant except the
one under test. If the test would still pass under the hypothesis you are trying
to rule out, it is not evidence.

**Applies to**: cache-invalidation work, memoization, content-addressed storage,
any "is this stale?" guard.

**Source**: #3271.

---

## A skipped step must fail loudly, or it reads as a passing one

**Context**: #3271 added a CI step that stamps every source file with a fixed
mtime so the jest cache can hit. The first version asked the VCS for the file
list, and wrapped that call so an unavailable binary degraded to a no-op with a
printed message and exit 0 — reasoning that a step which only *accelerates* a
build must never *break* one.

**Problem**: the runner has no git binary (`actions/checkout` succeeds through
its tarball/API path — a condition `ci.yml` already documents elsewhere). So the
step ran, printed `version-control listing unavailable, skipping`, exited 0, and
stamped nothing. The job showed a green tick beside a step that did nothing at
all, and the change looked deployed while being entirely inert. It was caught
only because someone noticed the job was slower than before, not because
anything reported a problem.

The "safe" degradation was the bug: it converted a hard dependency into an
invisible one.

**Rule**: when a step degrades instead of failing, the degradation must be
impossible to mistake for success — fail the step, or emit a `::warning::` that
surfaces in the job summary. Better still, remove the dependency: here, walking
the working tree needs no external binary and cannot silently return an empty
list.

**Applies to**: CI steps that optimise rather than verify; any `try/catch` whose
catch branch continues as if nothing happened.

**Source**: #3271.

---

## Do not bundle an unmeasured safety knob with a measured change

**Context**: #3271 raised `maxWorkers` from 2 to 8 under CI on the strength of a
lab run (whole job 753.9 s -> 538.1 s; that raise was itself later reverted for
most packages — see the next entry). A review suggested also adding
`workerIdleMemoryLimit: '512MB'` to the three packages newly taking 4x the
workers, since only prestashop and allegro had a ceiling. It sounded prudent, so
it shipped alongside — untested.

**Problem**: `libs/core`'s workers legitimately peak near **2.8 GB**, five times
that ceiling. Jest recycles a worker whenever its heap crosses the limit, so the
package re-spawned a process and rebuilt its whole module graph after almost
every file: **74 s became over 17 minutes** on the real runner. The measured part
of the change was fine; the unmeasured "precaution" bundled with it was the
regression, and because they shipped together the first CI run could not say
which half was at fault.

There was also nothing to protect against at the time — the whole job's peak RSS
at 8 workers had been measured at 32.4 GB of the runner's 251 GB, on an idle box.
Under the real job an `apps/api` worker was later OOM-killed anyway, which is the
next entry's subject.

**Rule**: ship the measured change alone. A knob nobody measured is a change,
not a safeguard, and bundling it destroys the attribution the measurement was
for. If a ceiling is genuinely wanted, size it above the package's observed
working set — never by copying a neighbour's number.

**Applies to**: `workerIdleMemoryLimit`, worker/concurrency caps, timeouts, pool
sizes — any tuning value copied from one package to another.

**Source**: #3271.

---

## A lab number from an idle machine is not a CI number

**Context**: #3271 needed to know whether raising jest's `maxWorkers` from 2 to 8
would speed the `Test` job up. The self-hosted runner was available, so the whole
job was run there directly, twice, at each setting — the real hardware, the real
suite, the real commit. It measured 753.9 s -> 538.1 s cold and 490.3 s ->
256.8 s warm, and the change shipped on that evidence.

**Problem**: the lab runs had the machine to themselves. The real `Test` job runs
alongside seven other jobs of the same workflow — Build, Lint, Type Check, Docker
Build Smoke, PHP Unit Tests, Integration Tests — spread across the same four
long-lived runner containers on one host. Re-measured there, the raise was net
harmful: it helped only the three largest packages and made everything else
slower, doubling `apps/api` (80.0 s -> 163.0 s) and reproducing the
`signal=SIGKILL, exitCode=null` OOM its own config comment had warned about since
444244f. Two packages at eight workers each is sixteen processes competing with
whatever else the host is running, and on an empty box that contention does not
exist to be measured.

The mistake was not using a lab. It was treating "same hardware, same suite" as
"same conditions", when the variable under test — contention for a shared
machine — was precisely the one the lab removed.

**Rule**: before trusting a resource-contention measurement, ask what else is
running in production that was not running in the lab. If the answer is anything,
the lab bounds the *best* case only; confirm on the real pipeline before drawing
a conclusion, and treat a result that contradicts an existing in-code warning as
the warning being right until proven otherwise.

**Applies to**: worker/concurrency/pool sizing, memory ceilings, timeouts,
rate-limit tuning — anything whose behaviour depends on what else shares the box.

**Source**: #3271.

---

## Two runs on different machines are two cold runs, not a cache experiment

**Context**: #3271 pinned every source file's mtime so jest's transform cache
could stop missing. To confirm it worked on the real pipeline, the same commit
was run twice — once to write the entries under the new stable stamps, once to
read them back. `apps/api` came in at 260.6 s and then 163.0 s, `apps/worker` at
242.0 s and then 142.9 s, and everything else stayed flat. That reads exactly
like a transform cache doing its job on the two packages with the largest
compile graphs, and it was written up as the confirmation.

**Problem**: the jest cache directory is per runner *container*, and this pool
holds four. Checking `Runner name:` in the job logs afterwards showed four
consecutive runs on four different containers. Both halves of the "cold versus
warm" comparison were cold. The difference was host load: the second run started
after the rest of the workflow had finished, so it had the machine to itself —
the same confound as the idle-lab entry above, arrived at from a different
direction.

What made it convincing was that the result *matched the hypothesis*. A
transform cache should move exactly the packages with the biggest compile graphs
and leave the rest flat, and it did. Plausibility is not evidence.

**Rule**: a cache measurement has to establish that both runs shared the cache,
not just that they ran the same code. Identify the host, or count what the second
run *writes* — zero new entries is a hit, a full new set means the key moved or
the store was empty. On a multi-runner pool, assume a fresh store unless the log
proves otherwise.

**Applies to**: any per-host cache on self-hosted CI — jest, ts-jest, pnpm store,
docker layers, compiler output.

**Postscript**: the controlled repeat — two runs that did share a container —
confirmed the mechanism outright: the whole job went 13m46s -> 8m10s, every one
of the nineteen packages faster, most by 70-87%. The withdrawal was still right.
The first result was true by accident, and a number arrived at by accident cannot
be relied on the next time.

**Source**: #3271.

---

## Measure the whole thing, interleaved, or the drift measures you

**Context**: #3271 needed to choose a `maxWorkers` / `--workspace-concurrency`
pair for the CI test job. Three attempts to raise workers had already been
reverted off real CI runs, so the next round moved to the runner host itself.

**Problem, twice over.** The first lab pass measured ONE package at a time and
reported that `libs/core` goes 70 s -> 26 s at 8 workers and `apps/api`
47 s -> 21 s. Both true, both useless for the decision: the whole backend
command at 8 workers then took 17m12s on real CI, because a single package on a
quiet box is not the same question as twenty packages beside `Test (web)`,
`Integration Tests` and `Lint`.

The second pass measured the whole command, which was right, but ran the
candidates in sequence while the host's load average happened to fall from 85
to 45. Every later candidate got a quieter machine than the one before it, and
the config that ran last "won". Running them interleaved over two rounds
reversed part of the ordering and produced a stable answer instead
(`4 x 2` 90/97 s, `4 x 4` 82/83 s, `3 x 8` 88/91 s).

**Rule**: measure the same unit of work the decision is about, not a component
of it; and when the environment can drift, interleave the candidates rather
than running A then B. A one-percent spread across interleaved repeats is
evidence. A single ordered sweep on a busy host is a ranking of when each
candidate happened to run.

**And know what your harness cannot see.** The lab still understates high
worker counts, because it runs without the sibling CI jobs. A measurement
environment that is missing a load source will always flatter the option that
consumes the most of it.

**Applies to**: performance tuning of any kind on shared hardware, A/B timing
comparisons, benchmark harnesses that model one process out of many.

**Source**: #3271.

---

## Raising a test-suite worker count turns a lazy-boot check-then-act into a race

**Context**: #3263 raised the api integration suite from `maxWorkers: 1` to 6, made safe for
Postgres/Redis by giving every worker its own database and logical DB. `startSharedPrestashopContainer()`
was left as-is: `readLiveSharedRecord()` returns nothing on first use, so the caller boots a fresh
container pair and writes the record only once the boot finishes.

**Problem**: with several workers now able to reach that function inside the same ~90s boot
window, "no record yet" is not the same fact as "nobody else is booting." A second worker sees the
same absence and boots its own pair — a real Testcontainers boot cannot be prevented by rechecking
the same file faster, only by a distinct claim the loser can observe *before* it starts booting.
The two extra PS+MySQL pairs then compete for the same 24 GiB / 8-CPU cgroup cap this PR's own
6-worker analysis was sized around, and only the last writer's ids survive to `globalTeardown`, so
the others leak on the persistent CI runner (the #1285 failure mode, reopened one layer up).

**Rule**: raising a suite's parallelism is not just "the shared containers already get per-worker
databases" — audit every OTHER piece of cross-worker shared state for the same lazy
check-then-act shape, and replace it with an atomic filesystem claim (`openSync(file, 'wx')`,
which fails `EEXIST` if a peer already created it) rather than a plain existence check. A loser
polls for the winner's completed record instead of retrying the boot; a stale claim (winner died
mid-boot) needs its own age-based reclaim path or every later spec in the run polls out to a
timeout for nothing.

**Applies to**: any lazily-booted, cross-worker-shared Testcontainer or fixture whose dedup is a
record file — currently `startSharedPrestashopContainer()` in
`apps/api/test/integration/helpers/prestashop-container.helper.ts`.

**Source**: PR #3276 review (piotrswierzy), fixed same-branch.

---

## `internalOrderId` is `text` (`ol_order_{uuid}`), never a bare `uuid` column

**Context**: the G03 orders-list epic (#3507) added `order_notes` and `order_tag_assignments`,
each carrying an `internalOrderId` column, and both migrations declared it `uuid NOT NULL` — matching
`authorUserId`/`assignedByUserId` right next to it, which really are uuids.

**Problem**: an internal order id has the shape `ol_order_{uuid}` (`docs/architecture-overview.md §
Identifier Mapping Service` — `ol_{prefix}_{uuid}`, stored as `TEXT`), so a real order id is not
valid `uuid` input and every insert against a real order would fail with a Postgres type error. Every
other reference to this exact column in the same context — `order_holds`, `order_changes`,
`refund_records` — already types it `text`; the two new tables were the only ones that got it wrong,
and nothing caught it because the integration test fixtures happened to use literal uuid-shaped
strings as order ids, which pass a `uuid` column silently.

**Rule**: when adding a column that stores an internal id (`internalOrderId`, `internalProductId`,
etc.), grep the SAME entity type in a sibling table first (`grep -B2 'internalOrderId!:' libs/core/src/orders/infrastructure/persistence/entities/*.ts`)
rather than inferring the column type from what LOOKS like a uuid in a test fixture. An internal id's
wire format is `text`; only a genuine platform-native uuid (`users.id`, a Postgres-generated PK) is
`uuid`.

**Applies to**: any new ORM entity/migration carrying `internalOrderId`, `internalProductId`, or any
other `ol_*`-prefixed internal id as a foreign-value column.

**Source**: session-013 recovery pass on #3507 (G03), caught by code review before merge — no
migration had shipped yet, so both were fixed in place rather than needing a follow-up migration.

---

## A migration backfill must copy application logic, never call it — and never lean on an optional Postgres extension for correctness

**Context**: the `order_records.searchText` backfill migration (#3527) used PostgreSQL's `unaccent()`
extension to normalize existing rows, reasoning that it was "close enough" to the application's own
`deriveOrderSearchText`/`normalizeOrderSearchText`.

**Problem**: two separate problems compound. First, `unaccent` is an optional contrib extension not
guaranteed available on every managed Postgres, and even where installed its diacritic-folding table
is NOT guaranteed byte-identical to the application's own normalizer — `normalizeOrderSearchText`'s
own docblock names the exact trap (`ł`/`ø`/`ß`-class letters plain NFD does not decompose, which is
why that function carries a hand-maintained `NON_DECOMPOSING_LETTERS` table `unaccent` may fold
differently or not at all). Second, and more generally: any migration backfill that calls a database
extension or re-derives logic separately from the application's own function is a SECOND
implementation of that logic, which drifts the moment either side changes.

**Rule**: a migration backfill of an application-derived column copies the application's pure
function verbatim into the migration file (with a comment naming the source function and the
migration that must be kept in sync), and runs it in TypeScript against pages of rows read with
`SELECT`, never inside a bare SQL `UPDATE` calling a database extension. This is the same rule
`1892000000000-inline-sales-document-rule-amounts.ts` already established for its own hash
canonicalization ("the canonicalisation is COPIED, not imported... a migration has to reproduce the
rule as it stands AT THE MOMENT IT RUNS") — apply it to a backfill's *value computation* too, not
only to its hashing.

**Applies to**: any migration backfilling a column that mirrors what an application-layer pure
function computes.

**Source**: session-013 recovery pass on #3507 (G03) review, fixed same-branch before the migration
had run anywhere.

---

## A static route under a parametric controller's prefix must be registered BEFORE that controller

**Context**: #3530 added `OrderColumnPresetsController` at `@Controller('orders/column-presets')`
beside `OrdersController` at `@Controller('orders')`, whose detail route is `@Get(':internalOrderId')`.
The new controller was appended to `OrdersModule.controllers` after `OrdersController`.

**Problem**: Express matches routes in registration order and Nest registers controllers in the
order of the module's `controllers` array, so `GET /orders/column-presets` — two segments, the same
shape as `/orders/:internalOrderId` — was answered by the order-detail handler with `404 Order not
found: column-presets`. Every three-segment preset route (`workspace-default`, `:id`) still worked,
so saving a preset succeeded while listing presets failed; the defect only showed on the live API
(#3507 G03-10). No gate notices: the route-authorization coverage spec reads decorators, not path
precedence, and a controller unit spec calls the handler directly, bypassing routing entirely.

**Rule**: when a controller's prefix extends another controller's prefix with a STATIC segment
(`orders/column-presets`, `orders/export` under `orders`), list it before the parametric controller in
the module's `controllers` array, with a comment saying why the order is load-bearing. Prove it with
an HTTP int-spec that hits the static path's shortest route (the one with the same segment count as
the parametric route) AND a real id on the parametric route, so the fix cannot invert the defect.
Cross-module shadowing follows the same rule at the `imports` level of the host app.

**Applies to**: `apps/api/src/**/*.module.ts` `controllers` arrays; any new controller whose prefix
starts with another controller's prefix (`grep -rn "@Controller('" apps/api/src` — the companion
lesson above on prefix collisions).

**Source**: #3507 G03-10 (live API: `GET /v1/orders/column-presets` → 404); fixed in
`apps/api/src/orders/orders.module.ts`, guarded by
`apps/api/test/integration/orders/order-column-presets-routing.int-spec.ts`.

---

## A default-install status fixture can be ambiguous for a status your test doesn't already cover

**Context**: #3526 added `delivered` and `in-progress` to `OrderLifecycleEvent`, and the
PrestaShop adapter maps `in-progress` onto its native `OrderStatus` `'processing'` through the
same shop-catalogue-derivation seam `dispatched`/`cancelled` already use (`deriveOrderState` in
`prestashop-order-state-semantics.ts`).

**Problem**: `DEFAULT_INSTALL_ORDER_STATES` (`libs/integrations/prestashop/src/__tests__/fixtures/`),
the shared fixture every existing PrestaShop status-writeback spec builds on, carries TWO rows —
id 2 ("Payment accepted") and id 3 ("Processing in progress") — that both derive to `'processing'`
(`paid=1, shipped=0, delivered=0`, matched by `deriveOrderState`'s `paid-flag` basis; `stateIdFor`
resolves the ambiguity silently by returning the lowest matching id). Every status the *existing*
tests exercised (`shipped`/`delivered`/`cancelled`) happens to resolve uniquely against that
fixture, so the ambiguity was invisible until a test needed `'processing'` specifically — writing
an assertion against `id_order_state: 2` (or 3) would have been asserting an implementation detail
of `stateIdFor`'s iteration order rather than a real requirement.

**Rule**: before writing a status-writeback test against a shared default-install fixture, check
whether the TARGET status resolves to more than one row in that fixture — grep the fixture for the
flag combination (`paid`/`shipped`/`delivered`) your target status derives from. If it's ambiguous,
build a small unambiguous fixture (one row per status, the `CUSTOM_STATES` shape in
`order-state-mapping.spec.ts`) rather than asserting against whichever id the default install
happens to resolve first — a passing assertion against an ambiguous fixture proves nothing about
the mapping logic and can silently start asserting a different id the day `stateIdFor`'s iteration
or the fixture's row order changes.

**Applies to**: any PrestaShop test asserting a specific `id_order_state` against
`DEFAULT_INSTALL_ORDER_STATES` for a status that isn't `shipped`/`delivered`/`cancelled`.

**Source**: #3526 (epic #3506), 2026-09-28.

---

## An HTTP client's default retry loop is opt-out only for methods that are idempotent by definition

**Context**: #3505 (epic G01) found that the InPost, Allegro, WooCommerce and PrestaShop HTTP
clients all retried a POST on an ambiguous `5xx` or a network/timeout error exactly like a GET —
the retry loop keyed on status code and error type, never on the HTTP method. `POST
/v1/organizations/{id}/shipments` (InPost label create), `POST /sale/product-offers` (Allegro offer
create), `POST /orders` (WooCommerce), and every PrestaShop Webservice `createResource` call
inherited this. A committed-but-lost response — the request succeeded on the platform, but the
client never saw the 2xx — is indistinguishable from a genuine failure, so the retry re-sent an
identical create: a second paid shipping label, a second live marketplace offer, a second shop
order. The correct precedent already existed in the same tree (DPD, eParagony, Erli, KSeF all
gated retry by method), so this was an inconsistency, not a missing pattern.

**Problem, restated as the rule that was missing**: a shared retry loop's default must be
"idempotent methods retry, everything else does not," with a per-call opt-in
(`{ idempotent: true }`) for the rare POST that is genuinely safe (the platform holds its own
dedup key, or the call is a read dressed as a POST). `429` is the one exception that retries
*regardless* of method or the opt-in, because a 429 means the platform refused the request before
doing any work — there is nothing to double.

**A shared test fixture that predates the fix can itself become the regression surface.** Fixing
this exposed a second-order defect: `PrestashopOrderProcessorManagerAdapter` sends `order.orderNumber`
verbatim as `ps_orders.reference`, a `VARCHAR(9)` column under non-strict MySQL — so a 36-character
Allegro `checkoutFormId` was silently truncated, and the duplicate-recovery lookup's *exact* filter
on the untruncated value could never match what was actually stored. The shared
`createTestOrder()` fixture's default `orderNumber: 'TEST-ORDER-001'` (14 characters) had been
exercising this truncation-unsafe path in every test that used it, unnoticed, because no test
asserted on the literal reference sent — only on the mocked response. Once the fix derived a
column-safe reference, every assertion of the literal shape `orderReference: order.orderNumber`
had to become `orderReference: derivePrestashopOrderReference(order.orderNumber)`.

**Rule**: when a shared fixture's default value happens to sit on the safe side of a boundary
(≤ 9 chars, a `0`/exempt tax rate, an always-`false` flag), a later correctness fix that makes that
boundary load-bearing will pass against the fixture and still ship a genuine bug — or, as here,
break silently because the fixture was ALREADY on the wrong side, worked around by no test
depending on the literal value. Audit a shared fixture's defaults against the new boundary
explicitly, not just "do the existing tests still pass."

**Applies to**: any shared retry-loop implementation (`libs/integrations/*/src/infrastructure/http/*-client.ts`)
and to `createTestOrder()` / equivalent shared order fixtures across the integration packages.

**Source**: #3469, #3470, #3472, #3473 (epic #3505).

---

## A workspace package missing from `tsconfig.base.json`'s `paths` degrades to `any` under `pnpm lint`, with no diagnostic and a misleading failure site

**Context**: #3003 — `pnpm lint` failed on a clean checkout at `apps/worker/src/plugins.ts:45`,
the line assigning the whole `workerPlugins: PluginEntry[]` array literal, reported as "Unsafe
assignment of type `any[]`". The issue's own bisection blamed `@openlinker/oms` (rebuilding its
`dist` made the symptom disappear).

**Problem**: `@openlinker/oms` was not the cause. `.eslintrc.js`'s `parserOptions.project:
['./tsconfig.eslint.json']` with `tsconfigRootDir: __dirname` anchors to the REPO ROOT regardless
of which package's own `pnpm run lint` invoked ESLint, so every package's lint run shares ONE
TypeScript program built from `tsconfig.eslint.json` (which only extends `tsconfig.base.json` —
`apps/api/tsconfig.json` and `apps/worker/tsconfig.json`'s own `paths` are never consulted by
ESLint at all). `tsconfig.base.json`'s `paths` map was missing entries for two packages,
`@openlinker/integrations-dpd-polska` and `@openlinker/integrations-infakt` — bisecting the
literal array (binary search, removing half the elements at a time) isolated `DpdIntegrationModule`
as a *standalone* reproducer with `OmsModule` entirely absent from the file, proving the report's
own root-cause claim wrong. A workspace import missing from `paths` falls through to plain
`node_modules` resolution, which needs a built `dist` (the package's `types`/`exports` field) to
succeed; absent that, TypeScript's resolver logs "module name ... was not resolved" internally
(confirmed with `tsc --traceResolution`) but — for reasons not fully explained by this repo's own
config once resolution genuinely fails — raises **no** `TS2307` diagnostic anywhere in the whole
compile; the import's type silently becomes `any`. Because `any` in one element of an array
literal widens the WHOLE literal's inferred type to `any[]`, `no-unsafe-assignment` fires on the
array's declaration line — nowhere near the actually-broken import — so bisecting by *symptom
line* points at the wrong culprit; only bisecting the array's *elements* finds it. And because
`pnpm build` builds every workspace package via `pnpm -r build`, rebuilding ANY sufficiently-widely-
imported package (including one that was never the cause) makes the symptom disappear too, which
is what produced the original misattribution.

**Rule**: when `pnpm lint` reports an `any`-typed value from an import that "should" have real
types, do not trust the reported line — it names where the `any` got USED (often an array/object
literal several imports away from the real one), not where it originated. Bisect by commenting out
individual imports/array elements until the error disappears, not by reading the stack trace.
Once found, the fix is to add the missing package to `tsconfig.base.json`'s `paths` (pointing at
its `src/index.ts`, matching every other workspace package) rather than building `dist` — a `paths`
entry resolves to source with **no** prior build step, on every future clean checkout, which a
built `dist` does not survive past the next `git clean`. `apps/api/tsconfig.json` and
`apps/worker/tsconfig.json` were also individually incomplete (each missing a different subset of
packages) — irrelevant to `pnpm lint` for the reason above, but relevant to a live editor's
language server (which uses the PER-PACKAGE tsconfig, not `tsconfig.eslint.json`) and to
`pnpm type-check` in edge configurations, so keep all three `paths` maps in sync with the full
workspace package list rather than growing them ad hoc per import.

**Applies to**: `tsconfig.base.json`, `apps/api/tsconfig.json`, `apps/worker/tsconfig.json`; any
new `libs/integrations/<name>` or `libs/<name>` package — add its `paths` entry to all three
in the SAME commit that first imports it from `apps/api` or `apps/worker` source, or the import
type-checks fine locally (dist already built from prior work) and silently degrades to `any` for
the next contributor's clean checkout.

**Source**: #3003.

## A probe that skips the auth boundary proves nothing about auth

**Context**: #3462. `SubiektConnectionTesterAdapter` verified a Subiekt connection with
`GET /health`, and the same adapter backs the `subiekt.bridge.reachabilitySweep` job. Both
Subiekt bridges deliberately exempt `/health` from their auth middleware so a load balancer or
monitoring probe needs no credential.

**Problem**: the probe therefore proved reachability and nothing else. A connection created with
no bridge token got a green "Connection test passed - OK" and then failed `401` on its first
invoice, because every `/api/*` route is closed until the token is configured. The wizard
compounded it by calling the field optional, so the operator was told to leave it blank, told the
setup was fine, and found out at the first real document. The sweep was blind to the same thing -
a rotated bridge token is the likeliest way a working connection stops working, and the sweep kept
reporting green through it.

**Rule**: a connection test must exercise the same authorization the real work does. Probe a route
that sits BEHIND the auth boundary and is a side-effect-free read, so any answer other than
401/403 proves the credential works; assert the probed URL in the test, not the client method
name, so swapping back to the unauthenticated route fails even if the method keeps its name. When
a health endpoint is deliberately anonymous, that is a reason not to build a credential check on
it - not a convenience.

**Applies to**: every `ConnectionTesterPort` implementation, and any periodic reachability job
built on one. Currently `libs/integrations/{subiekt,subiekt-nexo}/src/infrastructure/adapters/subiekt-connection-tester.adapter.ts`.

**Source**: PR #3464, issue #3462.

## Documentation can state the opposite of the code, and the test can agree with the documentation

**Context**: #3463. Three Subiekt guides (`setup-guide.md`, `tutorial.md`, `runbook.md`) said the
bridge credentials were *"hardcoded constants in the bridge, not read from an environment variable
or config file - consult the bridge operator"*.

**Problem**: `BridgeConfig.cs` resolves every key as env `OL_BRIDGE_*` -> `appsettings.json` ->
built-in default, and the three credentials have no default at all, so the operator both CAN and
MUST set them. The bridge's own `appsettings.example.json` said so in its `_readme`
(*"choose your own"*), one directory away. Two independent sources of truth disagreed for months,
and nothing noticed, because the connection test (see the lesson above) agreed with the wrong one.
The guides also shipped an example `appsettings.json` that was the OTHER product's bridge schema
with names swapped - every key wrong - and told the reader the public bridge repository was
*"not yet published"*.

**Rule**: when a document states a fact about a component's behaviour, cite where that behaviour is
defined and read it. Prefer pointing at the authoritative artifact (`appsettings.example.json`, a
port interface, a migration) over restating it in prose, because a restatement is a second copy
that can drift. When a claim turns out to be wrong in the direction that blocks the reader, say so
where it was: a one-line note that the previous text claimed X saves the next reader from
concluding the correction is the mistake.

**Applies to**: `libs/integrations/*/docs/**`, `docs/user-guide/**` - anywhere prose describes
runtime behaviour defined in another repository or another language.

**Source**: PR #3465, issue #3463.

## Green locally does not mean green in the image, and a rebuilt stack may not include the service you changed

**Context**: #3461 added a new workspace package (`libs/integrations/subiekt-nexo`) and a
migration, then deployed to the demo stack to verify.

**Problem**: two independent failures, both silent. The `Dockerfile` enumerates every workspace
`package.json` by hand before `pnpm install`, so a new package is invisible to the image until it
is named there - `pnpm lint`, `type-check` and every test pass locally while the image build dies
on `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND`. Separately, `docker compose build api worker web` does not
rebuild `migrate`: it is its own service with its own `build.target` and its own image, so the
migration ran from the previous build and the command still exited 0.

**Rule**: adding a workspace package is a `Dockerfile` edit as well as a `tsconfig`/`plugins.ts`
edit. Before concluding a deployment verified a change, confirm the container that performs it was
one of the containers rebuilt - list the compose services and check each one's build target rather
than rebuilding the ones whose names match the change. A zero exit code from a build or a compose
command is not evidence the new code ran.

**Applies to**: `Dockerfile`, `docker-compose.yml`, and any verification run on a locally built
stack.

**Source**: PR #3464.

## TypeORM keys an applied migration by class NAME, so renumbering one makes it run again

**Context**: while checking a suspected duplicate migration prefix, the demo database's
`migrations` table was read directly.

**Problem**: it contained BOTH `SplitSubiektGtIdentity1898000000000` and
`SplitSubiektProductLines1898000000000` - two different classes at the same timestamp, both
recorded as applied. TypeORM matches executed migrations by class name (`MigrationExecutor`), not
by timestamp, so a duplicate prefix does not collide at runtime at all; it is caught only by
`scripts/check-migration-timestamps.mjs` rule 3, and only within ONE tree. Two branches can each
carry a different migration at the same prefix and both pass their own lint - the failure appears
when the second one merges.

The corollary bites in the other direction: renumbering an already-merged migration changes its
class name, so TypeORM treats it as new and runs it again. On any environment that already applied
it, a plain `ALTER TABLE ... ADD COLUMN` then fails on "column already exists".

**Rule**: before picking a migration prefix, scan every remote ref, not just the current branch and
`origin/main` - the guard cannot see the branch that will collide with yours. If a merged migration
must be renumbered, make its `up()` and `down()` idempotent (`ADD COLUMN IF NOT EXISTS` /
`DROP COLUMN IF EXISTS`) in the same commit, and say in a comment why that one is idempotent so the
pattern is not copied without cause. Check whether the colliding branch has already renumbered
before doing it yourself: a stale branch can keep a prefix its own base has already moved off.

**Applies to**: `apps/api/src/migrations/**`, `scripts/check-migration-timestamps.mjs`.

**Source**: #3461 (investigated; renumbering proved unnecessary once the colliding branch turned
out to be three commits behind its own base).

## An order field has to be named in THREE allowlists, and each omission fails differently

Adding a field to an entity and to every mapper that produces it is not enough to make it survive.
`OrderRecordService.persistOrder` projects order items through an explicit allowlist on the way
INTO the `orderSnapshot` jsonb, and `orderFromReadySnapshot.readItems` projects them through a
second one on the way back OUT. A field named in only one of the two is silently dropped - and
which half is missing decides which paths break, so the bug looks path-dependent rather than
structural.

It has now happened twice in the same function. #2254 lost the per-line tax rate on the write side,
which left every MANUAL issuance path rehydrating a rate-less order while the auto-issue path -
which composes from the live `Order` and never reads the snapshot - was fine. #3365 lost the
source-reported gross unit price the same way: the mapper read it, the adapter carried it, the
ingestion service carried it, the reader was updated to accept it, and the writer was not, so a
PrestaShop order reached the destination adapter with no gross price and was refused for not
reporting one it HAD reported.

Both times every unit test passed. Both times it was found by a live run. That is not a coincidence:
a unit test naturally exercises one side of the pair, and the round trip is the only thing that
exercises both.

**There is a THIRD list, and it is the worst one to miss.** `OrderSyncService` projects `Order`
into `OrderCreate` field by field before handing it to a destination adapter. A field missing there
is invisible to every destination while being visibly present on the order and in its snapshot -
so the data is demonstrably there and the adapter still says it is not, which is the hardest of the
three to diagnose. #3365 hit all three in one change, one after another, each found only by the
next live run.

**Rule**: adding an `OrderItem` or `OrderTotals` field that must reach a destination is a
THREE-file edit, in one commit:

| file | what it feeds | how the omission shows |
|---|---|---|
| `order-record.service.ts` (writer) | the persisted snapshot | manual/rehydrating paths lose it; the auto path works |
| `order-from-ready-snapshot.ts` (reader) | rehydrated `Order` | manual paths lose it, invisibly |
| `order-sync.service.ts` (`OrderCreate`) | every destination adapter | present everywhere except where it is used |

Add a spec per site asserting the key is present when set and ABSENT when not - absent rather than
`undefined`, because the snapshot is a JSON contract and consumers distinguish the two. Before
trusting a live run, confirm the running container is on the image you just built: the first
"verification" of each of these ran against a stale one.

**Applies to**: `libs/core/src/orders/application/services/order-record.service.ts`,
`libs/core/src/orders/domain/order-from-ready-snapshot.ts`,
`libs/core/src/orders/application/services/order-sync.service.ts`.

**Source**: #2254 (first occurrence, writer only), #3365 (all three, in sequence, each found by a
live run after the previous fix).

---

## Two paths can agree about a VALUE and disagree about IDENTITY, and nothing notices

**Context**: `SubiektProductMasterAdapter` mints a standalone towar's variant
under the external id `{symbol}::variant` and, on the model path, minted the
same towar's variant under the bare `{symbol}` (#3365, round 3).

**Problem**: grouping a standalone towar into a model therefore minted a SECOND
internal variant id, orphaning and pausing every offer attached to the first —
on the very grouping operation the feature introduces. It survived three
verification rounds because `SubiektInventoryMasterAdapter` strips `::variant`
before asking the bridge, so **stock resolved correctly under either shape**.
Every quantity assertion passed. The only thing that differed was which row the
identity pointed at, and nothing asserted that.

It also survived a grep: searching for `::variant` returns a hit on the
*standalone* path, which reads as evidence the model path is fine.

**Rule**: when two code paths mint an identifier for the same real-world thing,
assert they produce the SAME identifier — not merely that both downstream reads
work. A reader that normalises the two shapes (a strip, a trim, a case-fold, a
`??` fallback) is precisely what hides the divergence, so its existence is a
reason to test identity harder, not evidence that identity is fine. And when a
grep for a literal is your evidence that a path is correct, check which path the
hit is on.

**Applies to**: any adapter with more than one path minting ids through
`getOrCreateInternalId`; anywhere a reader normalises an id shape before use.

**Source**: PR #3365 (`resolveMemberVariantId`, and the strip it revealed in
`subiekt-inventory-master.adapter.ts`)

## Changing a minting key orphans existing rows unless the old key is consulted first

**Context**: fixing the divergence above (#3365).

**Problem**: simply switching the model path to the canonical key would have
caused, once and on upgrade, exactly the orphaning it was fixing — every install
whose model members already carried the bare key would be re-identified on the
next sweep.

**Rule**: a change to a minting key is a data migration wearing a code change's
clothes. Consult the OLD key first and reuse it when present, then mint the new
one; the fix then applies only to rows that do not yet exist under either. State
which of the three cases each test covers (legacy reused, canonical reused,
fresh minted), and confirm the legacy case passes with AND without the change —
that it does not move is the no-change-on-upgrade guarantee, not a weak test.

**Applies to**: `getOrCreateInternalId` call sites; any `identifier_mappings`
key format change.

**Source**: PR #3365

## A diagnosis that never checked which BUILD was running cost three wrong answers

**Symptom**: a live e2e run failed with a destination error, and three successive
explanations were written for it - a lane cap, then a queue back-fill, then the real one.
The first two were confidently reasoned from real data and were both wrong.

**What actually happened**: `Subiekt rejected the request: Parametr jest niepoprawny.` was
the OLD `resolveTowarSymbol` putting a model's grouping key (`model:1`) on the wire as a
towar symbol. The fix for it had been written, tested and committed hours earlier in the
same session - and the `api` and `worker` containers were two days old, so none of it was
running. The bridge had been redeployed twice during that session; OpenLinker had not.

**The specific trap**: this repository already carries the entry *"Green locally does not
mean green in the image, and a rebuilt stack may not include the service you changed"*. It
was applied - to the C# bridge, which was correctly rebuilt and verified each time. Having
applied it once, the same session then read every OpenLinker-side e2e result as evidence
about code it had just written. A rule remembered for one component is not remembered.

**What made it findable**: replaying the same failing order through the bridge BY HAND, in
six shapes - buyer name, `uwagi`, a symbol-less shipping line, PLN, EUR, minimal. All six
created a ZK. Only once the bridge was positively ruled out did the image become the
obvious suspect. The wrong two answers had both been reached without ever reproducing the
failure outside the stack.

**Rule**: before explaining ANY behaviour observed on a running stack, verify the running
artefact contains the change being reasoned about. One command:

```bash
docker inspect <container> --format '{{.Created}}'
docker exec <container> grep -rc '<a symbol from the new code>' /app/node_modules/...
```

A container older than the commit under discussion invalidates every observation made
through it - including the ones that look like they confirm something.

**Source**: PR #3365

## Anchor a price parity test on what the buyer pays, never on the previous hop

**Context**: a PrestaShop product at 100.00 net in a 23% group was published to Allegro as an active offer at 100.00 (#3737, ADR-077).

**Problem**: the golden path compared OL's price with PrestaShop's raw `price` field, then the Allegro offer with OL's price. A net figure carried through unchanged satisfies both equalities, so the suite stayed green while every PrestaShop-mastered offer was underpriced by the VAT. The local PrestaShop stack hid it a second time: its default country was the United States, so the storefront showed net prices as well. And `Product.price` had no stated tax basis, so each master adapter filled it with whatever field its platform stores.

**Rule**:
- A price test asserts against the platform's own figure for the buyer: PrestaShop's computed `price[..][use_tax]=1` for a stated country, or an explicit gross in the fixture. Never against the previous hop.
- A numeric field that crosses a context boundary states its basis in its docblock.
- A fixture that exercises tax must use a product whose tax group is not "No tax", with net and gross set apart.

**Applies to**: `apps/e2e/tests/golden-path/full-flow/*`, `apps/e2e/tests/pricing/*`, master-adapter mapper specs, any `price` field on a core type.

**Source**: #3737, [ADR-077](./architecture/adrs/077-catalogue-prices-are-gross.md)

## Build web fixtures from the API's field names, not from the web type alone

**Context**: the Pricing & sync page (#3149/#3166/#3167) declared a per-source
`isCustomOverride` in `apps/web`, while the API had always sent two flags,
`modeOverridden` and `ruleOverridden`.

**Problem**: `apps/web` cannot import the API's DTOs, and the API client passes
the response body through unmapped, so the web type was a hand-written claim
about the wire. Every test built its fixtures from that same wrong type, so
type-check and the whole suite stayed green while the field was `undefined` at
runtime. Every reader of it saw "no override", and because the PATCH replaces
both override maps wholesale, a Save silently deleted existing overrides with
no confirmation (#3729).

**Rule**: when a web type describes an API response, copy the field names from
the DTO (`apps/api/.../*-response.dto.ts`) rather than from another web file,
and make at least one test's fixture exercise each field the UI branches on.
When the write is a full replace, test that an override the operator did not
touch is re-sent - "does not crash" does not cover "does not delete".

**Applies to**: `apps/web/src/features/**/api/*.types.ts` and the specs that
mock them.

**Source**: #3729

## Write the channel snapshot, never the effective one, once an overlay exists

**Context**: operator edits to an order (#3542) are an overlay merged over the
channel's `orderSnapshot` when a record is read, because ingestion rewrites the
snapshot wholesale on every poll. `OrderRecord.orderSnapshot` is therefore the
EFFECTIVE (edited) view.

**Problem**: any code that reads `record.orderSnapshot`, changes it and writes
it back - or diffs it against the channel - now treats the operator's edit as
the channel's own words. The source-amendment diff would report every edit as a
source amendment on the next poll, and a read-modify-write would persist the
edit into the channel original, where re-ingestion could no longer tell them
apart. A reader cannot see the difference: both views have the same shape.

**Rule**: read `record.channelSnapshot` for anything about what the channel
reported or charged (amendment diff, FX, analytics) and for anything WRITTEN
back to the `orderSnapshot` column; `toOrm` must map `channelSnapshot`. Keep a
spec that `toOrm`/`upsert` writes the channel snapshot even when `orderEdits` is
non-empty. Do not add `orderEdits` to an ingestion statement: a column the
statement never names is what survives it.

**Applies to**: `libs/core/src/orders` repositories, services and any worker
handler that touches `order_records.orderSnapshot`.

**Source**: #3542


## Read the affected count of a raw UPDATE from `result[1]`, never `rows.length`

**Context**: an order edit that lost its row (#3542, case E-66) was reported as
confirmed. The repository issued a raw `UPDATE ... WHERE` through TypeORM's
`query()` and decided success from the returned array's length.

**Problem**: on TypeORM 0.3.17 with the Postgres driver, `query()` returns
`[rows, rowCount]` for `UPDATE` and `DELETE`, but plain rows for
`INSERT ... RETURNING`. So `rows.length` on an `UPDATE` result is always 2,
whether zero or a hundred rows matched, and the "did it apply" check could
never be false.

**Rule**: for a raw `UPDATE` / `DELETE`, read the affected count from
`result[1]`. Keep the `INSERT ... RETURNING` idiom (`raw.length > 0`) for
inserts only. Pin it with a spec whose mock returns the real driver shape,
including the zero-row case.

**Applies to**: raw `query()` calls in `libs/core/**/infrastructure/**`
repositories.

**Source**: #3542, fixed in 20362a600.

## Keep the API's keep-alive longer than the browser's, or a reused socket fails with no response

**Context**: `/orders`, `/products` and `/listings` on a local stack, the browser on the Windows host and the API in Docker under WSL2. Firefox logged "Cross-Origin Request Blocked … CORS request did not succeed. Status code: (null)" when switching pages after a pause.

**Problem**: it is not a CORS header problem. "Did not succeed" with a null status means the request got no response at all. Node's `http.Server` closes an idle keep-alive socket after 5 s, while a browser keeps one for reuse much longer. A request sent on a socket the server just closed fails at the transport level, and Firefox files every such cross-origin failure under CORS. It did not reproduce from a headless browser inside WSL, so the transport hop is part of it. Cancelling superseded queries is not a fix: an aborted cross-origin request produces the same console line.

**Rule**: set `server.keepAliveTimeout` above the browser's idle window (65 s) and `headersTimeout` above that, in `apps/api/src/main.ts`. Before chasing CORS config, check the status: a real CORS refusal has one, a transport failure has none.

**Applies to**: `apps/api/src/main.ts`, any reverse proxy in front of the API, CORS bug reports.

**Source**: #4058

## One foreign key carries one ON DELETE rule, so encode "owner or not" in the column

**Context**: #4241 saved views: a deleted user must take their personal views but leave the shared ones.

**Problem**: "CASCADE for personal, SET NULL for shared" cannot be one foreign key; a column has one delete rule. The `synchronize`-built test schema also has no migration-only FKs, so a harness int-spec cannot show it either way.

**Rule**: make the owner column NULL for shared rows (FK `ON DELETE CASCADE`), pin "personal <=> owner present" with a CHECK, and keep the shared author in a separate un-FK'd column. Prove the delete behaviour against the migrated schema (`fulfillment-work-migration-parity.int-spec.ts`).

**Applies to**: `libs/core/src/saved-views`, any table whose rows are sometimes owned and sometimes shared.

**Source**: #4241

## Strip free-text search from a stored query on the server

**Context**: a saved view stores the list's filter query, and a shared view is visible to every role.

**Problem**: `search` is whatever a person typed, often an email or a name; storing it in a shared view discloses buyer data to others, and a client-side filter is not a boundary.

**Rule**: the server removes `search`, `offset`, `cursor`, `limit` and `withTotal` before persisting (`SAVED_VIEW_STRIPPED_QUERY_KEYS`); the client lists them as non-view params too.

**Applies to**: `apps/api/src/saved-views`, any feature that persists a list query.

**Source**: #4241

## A stored query uses the DTO's key names, not the page's URL param names

**Context**: stored view queries are validated against the page's existing list DTO.

**Problem**: Orders spells `invoicing=blocked` in the address while the DTO validates `salesDocumentBlocked=true`; a view saved with the URL spelling is refused, or a stale link quietly turns into `true`.

**Rule**: give the registry a `storedQuery` codec that renames only the expected value and leaves any other value under its own key so the endpoint refuses it by name. Check each page's DTO keys before adopting views.

**Applies to**: `apps/web/src/features/*/lib/*.list-config.ts`, `ORDER_STORED_QUERY_CODEC`.

**Source**: #4241

## A page's own `view` param may already be taken, so name the saved-view param

**Context**: Listings uses `view` as a mode switch (All listings / Price changes).

**Problem**: the engine's default `view` param carrying the applied view id collided with it.

**Rule**: set `viewParam` on the registry (Listings uses `savedView`) and keep the page's own param in `nonViewParams` so it is never saved into a view.

**Applies to**: any list page with its own `view` param.

**Source**: #4241

## A default view must not override a deep link

**Context**: the default-view chain applies a view to the address on load.

**Problem**: applying the default unconditionally rewrote a link carrying filters or a view id, so shared links stopped reproducing what the sender saw.

**Rule**: apply the default chain only to a bare address; a view param or any filter in the URL wins.

**Applies to**: `apps/web/src/features/saved-views/hooks/use-list-view.ts`.

**Source**: #4241

## Prove parity with an approved mockup by measuring both pages, not by looking at screenshots

**Context**: the release center was ported from a mockup (`docs/plans/mockups/release-center.html`) and declared "matched" after a pass of eyeballing screenshots. It still was not: the dialog was 448px wide against the mockup's 480px (a later rule in the mockup's stylesheet overrode the first), text was 16px where the mockup renders 14px, buttons carried a 1.5 line height the mockup's do not, and none of the entrance animations ran.

**Problem**: a mockup's stylesheet is cascaded like any other, so the number you read first is often not the number that applies, and a portalled dialog or popover inherits the page's 16px rather than the mockup's 14px. None of this is visible at a glance; all of it is visible in `getBoundingClientRect` and `getComputedStyle`.

**Rule**: load the mockup state and the live page at the same viewport, dump the rect (relative to the component root) and a fixed list of computed styles for each pair of elements, and diff them; compare `animation-*` and `transition-*` per element and the `@keyframes` text the same way. Neutralise copy differences in the page under test (set the live text to the mockup's) so the numbers measure CSS, not wording. A flex child that holds a long wrapping title needs `min-width: 0`, and the button beside it `flex-shrink: 0`, or the button is squeezed; the measurement found that one too.

**Applies to**: any surface built from a `docs/plans/mockups/*.html` design; portalled UI (Radix dialog, popover, dropdown) most of all.

**Source**: #4154

## Prove a reference against something that already exists when the reference is written

**Context**: the release center guard required each curated highlight hash to be listed in `CHANGELOG.md`, a file the release-please PR writes only when the release is cut.

**Problem**: the check could be satisfied only after the release PR existed, so every release PR started red and needed a manual commit on the bot's branch, which the next release-please run could overwrite. A check whose evidence appears later than the thing it guards turns into a standing manual step.

**Rule**: pick the evidence that exists at authoring time (here: the commit is in git history) and make CI able to see it (full clone, `fetch-depth: 0`). When a guard must read an artifact a later automation writes, ask whether the guarded value can be checked against the source of that artifact instead.

**Applies to**: `scripts/check-release-center-catalog.mjs`, `release-highlights.ts`, any invariant that reads generated files.

**Source**: #4262, ADR-086 amendment

## Build a list panel from the existing list primitives before writing a new pattern

**Context**: the Insights panels and the dashboard "not syncing" banner were reworked for an install with 288 connections. The first passes invented their own tabs, row layout and pager (`.ledger*`, ~60 px two-line rows, a second "1 / 29" pager) beside `StatusTabs`, `DataTable`, `FilterDropdown`, `.list-search` and `ListPagination`.

**Problem**: every invented part looked slightly different from the rest of the app, which is what reads as unprofessional: a row height the style guide does not list, a pager that is not the app's pager, tabs without the sliding underline and keyboard handling the real ones have. Three review rounds went into polishing the copies instead of using the originals.

**Rule**: for a list or table, start from `docs/frontend-ui-style-guide.md` (Density & Row Heights, MVP Primitives) and `/dev/ui`, and compose `StatusTabs` + `.list-search` + `FilterDropdown` + `DataTable` (+ `ListPagination` AFTER the table) the way `/promotions` and `/orders` do. Two mechanics that are easy to get wrong: `DataTable`'s `footer` prop is the fixed bulk-action rail, not a place for pagination; and `.data-table td .mono-text` is capped at `20ch`, so a mono column that IS the row's content needs that cap lifted for its own class.

**Applies to**: `apps/web` list and table surfaces, `pages/insights/*`.

**Source**: list-overflow audit (branch `list-overflow-audit`)

## Give a custom `<button>` its own hover, or the global primary hover takes it over

**Context**: sort headers, the analytics info marks (ⓘ, †) and the `Copy` affordance beside ids are `<button>`s that reset their background at rest. On hover they turned into orange primary buttons.

**Problem**: the global `button:hover` rule weighs one element plus one pseudo-class (0,1,1), which beats a component's single-class rest rule (0,1,0). Any component that only styled the rest state inherited the primary button's hover and active backgrounds. A screenshot at rest shows nothing wrong, so it survived review across the app.

**Rule**: the bare-element hover/active rules are written as `:where(button):hover` / `:where(button):active`, so a component's own rest background wins by source order and `.button:hover` keeps the full primary treatment. When adding a custom `<button>`, check it in the hover and pressed states, not only at rest. To audit a page, hover every visible button and flag any whose background turns to the primary hover colour without being a `.button` primary.

**Applies to**: `apps/web/src/index.css` base button rules; any component that renders a bare `<button>`.

**Source**: list-overflow audit (branch `list-overflow-audit`)

## Delete a component's old CSS in the change that rebuilds it on a shared primitive

**Context**: the Insights "Connection health" panel was rebuilt from a hand-rolled table onto `DataTable`, and the new rows kept the old row class (`conn-health__row`) for tone.

**Problem**: the old stylesheet still held a container query that turned `.conn-health__row` into a two-line grid below 620 px of panel width. The panel sits in a half-width column, so on a 1440 px screen the rebuilt table rendered with its header intact and every body row scattered into grid cells. The component's own tests passed, because jsdom applies no container query.

**Rule**: when a component moves onto a shared primitive, grep its old class names and delete every rule the new markup no longer uses, in the same change. Do not reuse an old row or cell class on the new markup for a tone modifier; give the tone its own class. Check the rebuilt surface at the width it is actually laid out at, not only at the full window.

**Applies to**: any `apps/web` component rebuilt onto `DataTable`, `StatusTabs`, `ListPagination` or another `shared/ui` primitive.

**Source**: design-token pass on PR #4428
