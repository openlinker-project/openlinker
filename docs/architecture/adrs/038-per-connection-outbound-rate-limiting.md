# ADR-038: Per-connection outbound rate limiting via a shared transport + ambient priority context

- **Status**: Proposed
- **Date**: 2026-07-30
- **Authors**: @jakubret

## Context

A user's shared-hosting PrestaShop VPS was blocked by their host (#1772) after OpenLinker's worker
sent outbound bursts against it. No integration in the repo has a proactive outbound throttle —
every plugin HTTP client fires `fetch` immediately; the only pacing anywhere is reactive
retry-after-failure. A repo-wide audit found **9 in-client HTTP call sites** across 9 integrations
(Allegro, PrestaShop, Erli, WooCommerce, InPost, DPD, infakt, KSeF, Subiekt) plus **7 ad-hoc `fetch`
bypasses** that skip their own client entirely — a per-call-site `acquire()` design is unenforceable
because any scheme that must be *remembered* per call site will leak, and it re-litigates for every
future integration.

#1815 already shipped a **minimal, PrestaShop-only** prerequisite (`PrestashopRateLimiter` +
`PrestashopRateLimiterRegistry`, wrapping `PrestashopWebserviceClient.requestWithRetry`) so an
operator could see rate-limit status while this generic architecture was still being designed. That
implementation is plugin-scoped, single-pool, has no `Retry-After` handling, and does not divide its
cap across worker replicas — explicitly deferred to this decision.

## Decision

Introduce one **shared transport seam** all outbound integration HTTP goes through, rather than a
per-call-site throttle:

1. A neutral `ConnectionConfig.rateLimit? : { requestsPerMinute?, maxConcurrent? }`, validated once
   in core `ConnectionService`, following the existing `invoicing` / `stockSafetyBuffer` /
   `pricingRule` sub-object precedent (no migration, no ORM change, no `Connection` constructor
   change).
2. `@openlinker/shared/rate-limit` (minimum-interval spacing + a concurrency semaphore, one bucket
   per connection with a background/interactive reservation) and `@openlinker/shared/http`
   (`HttpTransportFactoryPort.forConnection(connection): FetchLike`), wired as a **required**
   `HostServices.http` field.
3. Priority (`background` vs `interactive`) and cancellation are carried by `AsyncLocalStorage`,
   entered once in `SyncJobRunner.processJob` and once in an apps/api `APP_INTERCEPTOR` — not
   threaded through `SyncJobHandler.execute` or any adapter signature. The wait for a slot also
   honours the request's own `init.signal` (2026-10-26): a request cancelled while queued ends with
   `RateLimitAbortedError` and never claims a slot, and `apps/api` answers either limiter error
   with 503 + `Retry-After` (`RateLimitBusyFilter`) rather than 500.
4. Every plugin HTTP client takes an optional `fetchImpl: FetchLike = globalThis.fetch` constructor
   param; bare `fetch` becomes an ESLint `no-restricted-globals` error under `libs/integrations/**`,
   enforced by `scripts/check-outbound-http.mjs`.
5. A prerequisite fix: a `heartbeat` tick in `SyncJobRunner.processJob` so a job queued behind a
   saturated limiter for >15 minutes isn't duplicated by the existing stuck-job reclaim sweep.

#1815's PrestaShop-only limiter is **generalized, not duplicated**: `PrestashopRateLimiter` /
`PrestashopRateLimiterRegistry` are retired in favour of the shared `@openlinker/shared/rate-limit`
primitive, and `PrestashopConnectionConfig.requestsPerMinute` migrates to the neutral
`ConnectionConfig.rateLimit.requestsPerMinute` (with a config-read fallback so an operator's existing
value keeps working across the cutover — see the implementation plan's migration step).

## Alternatives considered

- **Per-call-site `acquire()` at each of the ~16 known sites.** Rejected: the original PrestaShop-only
  version of this issue found only 4 of 5 real sites in one package; unenforceable at 9 packages.
- **Widen `SyncJobHandler.execute(job, signal?)` across 26 handlers + the port** to carry priority
  explicitly. Rejected: the objection ("no such ambient primitive exists here") is an argument for
  adding one, not for threading a parameter through every handler forever, and does nothing for the
  apps/api request path.
- **A burst-tolerant token bucket** (the common default). Rejected: we are the sole client of a
  fragile remote; a cold capacity-100 bucket fires 100 requests instantly, and fixed-window bucket
  edges double the effective rate at boundary crossings.
- **Adopt `bottleneck`** (full feature set: per-key groups, priority, Redis quota). Rejected: last
  released 2019-08-03 — a frozen dependency on a control path. `rate-limiter-flexible` is a counter,
  not a scheduler; `p-queue` is single-process. ~150 dependency-free lines matches this repo's
  hand-rolled-retry idiom.

## Consequences

**Pros:**
- One mechanism, one enforcement point (`HostServices.http`) — a new integration writes zero
  rate-limiting code and cannot forget it (lint-blocked).
- Zero signature changes across 26+ sync-job handlers; priority/cancellation live in one place.
- `Retry-After` handling and multi-replica cap division become repo-wide free wins instead of
  9 one-off implementations.

**Cons / trade-offs:**
- `AsyncLocalStorage` is the first ambient-context primitive in this codebase — a new pattern
  reviewers must learn once, and a plugin that spawns detached async work outside the ALS-entered
  scope silently loses its priority classification (defaults to `background`, the safe direction).
- `HostServices.http` as a **required** field is a breaking change to the plugin contract at exactly
  5 typed construction sites — deliberate, so it cannot be silently skipped, but it is a coordinated
  cross-package change landing in one PR.
- (historical — resolved in #2015, see § "Cross-process coordination — resolved" below) In-memory-only
  bucket state means a multi-replica deployment needs the static
  `OL_WORKER_REPLICAS` division (v1) rather than a true shared cap; Redis-backed coordination is a
  documented, no-new-dependency follow-up behind the same `RateLimiterPort`.
- (historical — resolved in #2015, see § "Cross-process coordination — resolved" below) **`apps/api` and
  `apps/worker` never share a bucket for the same connection, independent of
  `OL_WORKER_REPLICAS`.** `RateLimitModule` is `@Global()`, but that scopes a *single Nest process*
  — it provides one `HttpTransportFactory`/`RateLimiterRegistry` instance per process, not one per
  deployment. A connection's `config.rateLimit` is therefore enforced against two independent
  buckets: the worker's (background sync jobs) and the api's (webhook install/ping, "Test
  connection", and any future synchronous api-side adapter call as Phase 5 wires more plugins onto
  `HostServices.http`). `OL_WORKER_REPLICAS` divides the cap *within* each process type's own pool;
  it does not — and cannot, as an env-var-only division — make the two pools cooperate. Concretely,
  a connection configured for 60 requests/min can see close to 120/min of real outbound traffic
  (60 from each process's independent limiter) even with exactly one api replica and one worker
  replica. This is the same class of gap as the multi-replica case above and is closed by the same
  documented Redis-backed follow-up, but it applies unconditionally — not only under horizontal
  scaling — and is worth calling out on its own since it directly weakens the guarantee against the
  #1772 incident this ADR exists to prevent.

### Cross-process coordination — resolved (#2015)

The gap above is closed: `RateLimiterRegistry`'s construction site (`libs/plugin-sdk/src/rate-limit.module.ts`)
now resolves `RedisRateLimiterAdapter` (`libs/shared/src/rate-limit/redis-rate-limiter.adapter.ts`) instead of
the in-memory `RateLimiter`, backed by the same `'REDIS_CLIENT'` token `RedisConfigModule` already exposes to
both `apps/api` and `apps/worker`. `RateLimiterPort`'s method signatures are unchanged — every integration
adapter and `HttpTransportFactory` required zero code changes. The static `OL_WORKER_REPLICAS` division is
removed: once the bucket is shared across every process and replica, dividing it further would only shrink the
operator's configured cap for no reason.

That client must carry non-blocking commands only: a blocking read on it (the worker's `jobs.sync` intake
`XREADGROUP BLOCK` did exactly this until the 2026-10-26 fix) queues every limiter call behind it, each one
times out and the process silently falls back to per-process limiting. Blocking consumers get a dedicated
client of their own (see `docs/lessons.md`).

Two Redis primitives, chosen to preserve the in-memory limiter's exact algorithm rather than substitute an
approximate one:

- **Pacing** (`requestsPerMinute`): a single CAS'd "next-available-at" timestamp key
  (`ratelimit:pace:{connectionId}`), advanced via a Lua script that reads Redis's own `TIME` (not the caller's
  local clock, so a skewed host cannot mis-pace relative to the other process). This is the same
  minimum-interval-spacing algorithm as the in-memory `RateLimiter`, not a windowed counter — preserving the
  "no burst" property this ADR argues for above. `noteRetryAfter` CAS-advances the same key, so a `Retry-After`
  observed by either process is honoured by the other's very next pacing check. The key's TTL is computed as
  `max(one-hour floor, time-until-the-stored-timestamp)`, not a fixed value — an earlier draft that used a fixed
  floor truncated any pacing interval or `Retry-After` delay longer than the floor almost immediately.
- **Concurrency** (`maxConcurrent`): a single atomic Lua script (`CONCURRENCY_CLAIM_SCRIPT`) evicts anything
  older than a bounded call lifetime (self-heals a crashed caller that never released), adds a scored member,
  and admits iff this call's own rank is below the cap — rolling itself back inside the same script when it
  isn't. Rank, not a count-then-compare, is what stays correct under concurrent admission from both processes.
  The initial draft mirrored `McpRateLimiter.claimRank`'s (`apps/api/src/mcp/tools/ratelimit/mcp-rate-limiter.ts`,
  #1487) local-clock-scored, four-round-trip shape; tech review (#2019) found it under-protective at the scale
  this file operates at (see the "Concurrency claim scoring" bullet below) and it was rewritten to a single
  Redis-`TIME`-scored atomic script instead.

Two trade-offs accepted for v1, both scoped to observability/fairness rather than correctness of the cap
itself:

- **`getStatus()` is per-process-approximate, not a live cross-process read.** `RateLimiterPort.getStatus()` is
  synchronous by contract, so a Redis-backed adapter cannot do a live network round-trip inside it — it reports
  only what the calling process instance has itself observed. `RateLimitStatusService` (#1941) is unchanged, and
  the approximation is **not** currently surfaced to the operator anywhere — the service header, the response
  DTO, and the FE readout all still read as if the count were authoritative. Tracked as a follow-up (a one-line
  service-doc update plus a "this process only" FE caveat); widening `getStatus()` to `Promise<RateLimitStatus>`
  was considered and rejected as an unrelated breaking change to a port every in-memory caller also implements,
  for a capability no consumer currently needs.
- **Priority (`background` vs `interactive`) is not arbitrated across processes.** The in-memory `RateLimiter`
  holds every waiter as a live in-process queue it can strictly reorder; a Redis-backed adapter has no such
  queue to reorder across processes without a materially heavier scheme (shared priority-weighted queues).
  Priority remains a weak, local, per-process bias only (`RedisRateLimiterAdapter.pollDelayFor`) — not a hard
  guarantee even within one process: every poll re-claims with a fresh member/score, so there is no seniority
  queue, and the bias only nudges who re-polls sooner, not who is admitted first. It is closer to "the fast path
  when there is no contention" than to a scheduling guarantee once two processes contend for the same
  connection's bucket.

Two further trade-offs, added on tech review (#2019) once it was clear the pacing gate's unconditional check
(needed so a bare `maxConcurrent`-only policy still honours `noteRetryAfter`, see `RedisRateLimiterAdapter`'s
class doc) meant a connection with **no `config.rateLimit` at all** would otherwise pay a mandatory Redis
round-trip on every outbound call — a cost the pre-#2015 in-memory limiter never had for that case:

- **Bounded-staleness local cache for the unconfigured-pacing fast path.** `RedisRateLimiterAdapter` caches
  "pacing is clear" locally for a short grace window (default 200ms, `unconfiguredPaceGraceMs`) whenever
  `requestsPerMinute` is undefined, skipping the Redis round-trip entirely while the cache holds. This bounds —
  rather than eliminates — how quickly this process instance observes a `noteRetryAfter()` pushed by a
  *different* process while riding the cache (up to the grace window), in exchange for collapsing the common
  no-rate-limit-configured case back to near-zero Redis cost. A `noteRetryAfter()` call on the *same* instance
  invalidates its own cache immediately, so same-process backoff is never delayed by it.
- **Concurrency claim scoring is now Redis-`TIME`-based and atomic (tech-review follow-up, #2019).** An earlier
  draft scored the claim by the caller's local clock and tie-broke same-millisecond claims by a raw UUID member,
  mirroring `McpRateLimiter.claimRank`'s shape. That mistake over-admits past the cap: `ZRANK` breaks equal
  scores lexicographically by member, so a later arrival can out-rank one already admitted (reproduced at ~50%
  of trials for two same-millisecond claims against `maxConcurrent: 1`), and under real clock skew a
  slower-clocked process wins every contested round and starves the other. `CONCURRENCY_CLAIM_SCRIPT` fixes
  both in one atomic Lua script (evict, add, expire, rank, and roll back on rejection — one round trip instead
  of four): the score is Redis's own `TIME`, with a persisted per-key monotonic counter breaking same-millisecond
  ties by SCRIPT EXECUTION ORDER (Redis serializes `EVAL`, so this is real arrival order, not a UUID comparison).
  `MAX_CALL_LIFETIME_MS` is 300s, deliberately distinct from `MAX_TOTAL_WAIT_MS` (120s) — the two bound unrelated
  things and an earlier accidental equality made an integration test race its own timeout.
- **Fails DEGRADED, not open, on a Redis outage or a hung call (tech-review follow-up, #2019).** An earlier
  draft failed open on any Redis error — admitting unconditionally, with zero pacing and zero concurrency cap,
  for as long as Redis was unavailable. Two problems: node-redis's default offline queue means a post-boot
  socket drop HANGS a command rather than rejecting it, so a Redis blip could silently stall every outbound HTTP
  call in the process rather than degrade; and even a clean rejection removed all throttling, which is a
  regression against the pre-#2015 in-memory limiter (which had no Redis on the request path at all) and risks
  a marketplace API ban, not just a hygiene lapse. Every Redis await is now bounded by a timeout (default 1s),
  and on a bounded timeout or a rejected call `acquire()` delegates the current call to a private per-process
  in-memory `RateLimiter` ("insurance limiter") instead of admitting unconditionally — the same pattern
  `rate-limiter-flexible` ships as `insuranceLimiter`. `noteRetryAfter()` mirrors a `Retry-After` into the
  insurance limiter synchronously, so a 429 observed mid-outage is not silently dropped either.

### The cap is per connection

`config.rateLimit` means "this connection's total outbound rate", no matter how many processes or
replicas act on the connection's behalf. Pre-#2015, exactly one axis divided that number —
`OL_WORKER_REPLICAS` — so a multi-replica deployment's operator-configured value stayed the true
aggregate instead of being multiplied by the process count. Since #2015 the registry is Redis-shared
across every process/replica directly (see § "Cross-process coordination — resolved" above), so that
division is gone too: the configured number is already the aggregate. Nothing may multiply or divide
it, and in particular **not the hostname**.

This was decided against a concrete temptation. Allegro serves REST from `api.allegro.pl` and image
uploads from `upload.allegro.pl` (#1968), so a per-host bucket looks natural: bulk image uploads stop
crowding out offer CRUD. It was rejected because the quota being paced against belongs to the
*remote*, and remotes scope quotas by credential, not by DNS name — Allegro publishes exactly one
ceiling, **9000 requests/min per Client ID**, plus optional lower **per-resource** sub-limits (e.g.
`GET /sale/product-offers/{id}` at 3500/min). No Allegro documentation suggests `upload.` draws from
a second pool. Splitting per host would therefore have (a) doubled a connection's real aggregate
against a single server-side budget, and (b) made one config field mean "per host" here while
meaning "divided across replicas" there — an operator reading the field would size it wrong.

Two consequences worth stating, since both are cheap to get wrong later:

- A plugin with several hosts per connection passes the *same* `FetchLike` to each of its clients
  (see `AllegroAdapterFactory`), rather than resolving one transport per host.
- `RateLimiterRegistry` keys are therefore plain connection ids. `RateLimitStatusService.getStatus`
  (#1941) reads `registry.getStatus(connectionId)` with the bare id, so it stays correct for every
  plugin. Had buckets been host-scoped, that readout would have reported `inFlight: 0, queued: 0`
  for an Allegro connection the transport was actively pacing — confidently wrong, and invisible
  until an operator trusted it.

Starving one host's traffic behind another's remains a real concern; the mechanism's answer is the
**priority** axis (interactive drains ahead of background), not a second bucket.

**Migration path:**
- #1815's PrestaShop-only `PrestashopRateLimiter`/`PrestashopRateLimiterRegistry` and
  `PrestashopConnectionConfig.requestsPerMinute` (branch `1815-prestashop-rate-limit-observability`,
  PR #1941) have **not** merged to `main` as of this decision — verified via
  `git merge-base --is-ancestor`. No fallback-read migration is needed: that branch is rebased onto
  this mechanism and rewritten to consume `ConnectionConfig.rateLimit` / `HostServices.http` directly
  before it merges, so the bespoke primitive never lands in `main` at all. See the accompanying
  implementation plan's Phase 4 for the exact steps.

## References

- Related issues: #1810, #1772, #1815, #2015 (closed the cross-process coordination gap — see § "Cross-process coordination — resolved" above)
- Related PRs: #1941 (PrestaShop-only #1815 prerequisite this ADR generalizes)
- Primary doc section: [docs/architecture-overview.md § Sync Manager](../../architecture-overview.md#7-sync-manager), [§ Plugin Manager / Integrations](../../architecture-overview.md#10-plugin-manager--integrations)

## Amendment (2026-10-25): shared bucket for a remote quota scoped wider than a credential

**Context.** § "The cap is per connection" rests on one premise: *remotes scope quotas by credential*.
Shoper does not. Its API limit is per SHOP and shared by every token and every integration installed on
that shop - measured live: a sustained 10 req/s is answered in full, 15 req/s draws `429`s, and two
tokens hammering one shop together get about 5 req/s each. Two OpenLinker connections to one shop are an
ordinary setup (the shop as order source on one connection, as publish destination on another), and with
one bucket per connection they paced independently, so together they could exceed the shop's budget.

**Decision.**

1. `HttpTransportFactoryPort.forConnection` gains an optional third argument,
   `options?: { bucketKey?: string }`. Absent (or empty) keeps the default - one bucket per connection
   id, byte-identical for every plugin that does not pass it. A third argument rather than a widened
   second one, because `defaultRateLimit` is itself a `ConnectionRateLimit` and an options bag in that
   slot would make every existing call site ambiguous to read.
2. Under a shared bucket the policy is `tightenRateLimit(defaultRateLimit, config.rateLimit)`
   (`@openlinker/shared/rate-limit`): the plugin's `defaultRateLimit` is the remote's ceiling, and a
   connection's own `config.rateLimit` can only make each knob stricter for that connection, never raise
   it. One connection's generous config must not loosen a budget every sibling draws from. It is ONE
   acquire on the shared bucket, not a second acquire on the connection-id bucket: a stricter
   connection claims against its own lower concurrency cap and advances the shared pacing key by its
   own longer interval, which can only slow the shared bucket, never speed it up. A second limiter
   would express the per-connection limit exactly, at the cost of ordering two acquires (and two
   releases) on every call, for a knob that is a safety valve rather than a fairness tool.
3. The cached `FetchLike` is keyed by connection id AND bucket key, so a call site asking for a
   different bucket is never handed a closure bound to the wrong one. `evict(connectionId)` drops the
   connection's own bucket and its cached shared-bucket fetches, but evicts a SHARED bucket only once no
   other connection in the process still uses it - disabling one of two connections to a shop must not
   reset the limiter the other is queued on.
4. A plugin opts in through `AdapterMetadata.resolveRateLimitBucketKey?(connection)`, a pure function
   that every `forConnection` call site in the plugin uses AND `RateLimitStatusService` reads (through
   `readRateLimitBucketKey`), so the operator's status panel shows the bucket that is actually paced and
   the policy through the same `tightenRateLimit`. For a shared bucket the live counters are therefore
   the shop's (every connection drawing from it in that process), not the one connection's.

**Shoper is the first user**: `shoper:host:<normalised host>`, from `parseShoperBaseUrl`, at a budget of
300 req/min with 4 in flight - half of the measured shop limit, leaving the rest to the merchant's panel
and other integrations, which OpenLinker cannot see. The per-connection default, the reasoning against
per-HOST buckets, and Allegro's single-bucket-across-two-hosts shape above are unchanged: a shared key
names the remote's quota scope, not a hostname, and is only for a remote that documents (or is measured
to have) a quota wider than one credential.

## Amendment (#4612): a per-host bucket for product pictures

**Context.** The API's product image proxy fetches pictures from the shop when somebody opens a list. It
sent every request at once and outside this mechanism, and a shop that counts requests per IP can then
block the whole OpenLinker host. The proxy cannot use a connection's bucket. A stored picture url does not
name a connection, and a page of thumbnails on that bucket would delay orders and stock.

**Decision.**

1. The proxy calls `forConnection` with the id `product-images:<host>` and its own policy: 60 requests per
   minute (`OL_PRODUCT_IMAGE_FETCH_PER_MINUTE`) and 2 in flight. Every redirect hop draws from the bucket of
   the host it goes to.
2. The bucket is per host because the limit it protects against is per IP at that host, not per credential.
   This is the only per-host bucket. "The cap is per connection" above still holds for every plugin: a
   plugin has a connection and must use its id, or a `bucketKey` for a quota wider than a credential.
3. `RateLimiterRegistry` keys are therefore plain connection ids, plugin bucket keys, or
   `product-images:<host>`.

**Consequences.**

- The pictures and the synchronisation of one shop pace independently. Their sum can reach the connection's
  own limit plus 60 requests per minute.
- Nothing evicts these buckets, because no connection owns them. They stay for the life of the process, one
  small entry per host. A redirect can name a new host, but the pace of the first host limits how fast new
  entries appear.
- The rate-limit status panel reads by connection, so it does not show these buckets.
- One pace applies to every host. A public CDN (Shopify, Amazon) does not need it, and its pictures load at
  the same pace as those of a self-hosted shop.

## Amendment (2026-12-23): a pause of our own when the remote names none (#4608)

**Context.** The transport slowed a bucket down only when a `429`/`503` carried a `Retry-After`. Shoper
answers its rate limit with `429` and an HTML page without that header, and so do common WAF and CDN
limits. The bucket then kept its configured pace against a host that already refused it. One reporter's
IP was blocked by a Shoper store for several hours.

**Decision.**

1. On a `429`/`503` without a usable `Retry-After`, the transport pauses the bucket itself through
   `noteRetryAfter`: 30 s, doubling per consecutive throttle, at most 15 min. A header is not usable when
   it is missing or unparseable, or when it names no wait: zero, a date that has passed, or a value that
   is not finite. The limiter ignores a delay of zero, so such a header would pause nothing. The first
   answer with another status resets the streak. A usable header always wins. Each pause is logged as
   `outbound_throttled_without_retry_after bucket=... status=... streak=... pauseMs=...`.
2. Only a request sent after the last counted throttle counts. A burst of parallel requests that all
   draw a `429` is one throttle, not five, and a late success of an earlier request does not reset the
   streak (`ThrottleStreak`).
3. The pause is shared through Redis by every process on the bucket. The streak is per process, so two
   processes escalate separately. The longer pause wins.
4. The pause is longer than the request timeout of most plugin clients (15-30 s), so a queued request
   often ends with `RateLimitAbortedError`. That request was never sent. A plugin client must rethrow it
   unwrapped (`isRateLimitWaitError`), never as a network failure or an ambiguous write, because an
   ambiguous write is terminal for its job. `RetryClassifierRegistryService` answers a 30 s deferral for
   such an error, also when it is wrapped in a `cause` chain and no plugin classifier answers. The worker
   then requeues the job without a retry attempt, inside the bounded deferral budget (#2613). Order sync
   asks the same registry, so an order create that never left the queue is deferred and not marked
   `failed`. A non-retryable answer from a classifier wins.
5. The 30 s deferral does not follow the pause behind it, which grows to 15 min. During a long pause a
   deferred job is claimed again after 30 s, holds a lane slot while it waits out its client timeout
   (15-30 s), and is deferred again: 15 to 20 cycles per job across one 15 min pause. That churn is a
   known tradeoff. It sends nothing to the remote and stays well inside the 24 h deferral budget.
   Letting the limiter report the remaining pause, so the deferral can match it, is the way to remove it.
