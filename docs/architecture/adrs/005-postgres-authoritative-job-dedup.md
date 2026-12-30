# ADR-005: Postgres-authoritative job dedup with Redis Streams as transport

- **Status**: Accepted
- **Date**: 2026-05-13
- **Authors**: OpenLinker maintainers (retrospective documentation of decisions made in #711)

## Context

OpenLinker's webhook ingestion path was initially Redis-only for dedup: incoming webhooks were checked against a Redis `SET`-based "seen-events" cache, then published to Redis Streams for downstream processing. This worked for the happy path but had a fundamental durability gap — if Redis was wiped or restarted between the original delivery and a source-side retry, the dedup gate would no longer block the replay. A platform-shipped retry (PrestaShop, Allegro) could replay events from hours or days ago that we'd already processed; Redis dedup keys had typically expired.

We needed event dedup that survives Redis-state loss while keeping the Redis-Streams-based transport.

## Decision

Make **Postgres authoritative for dedup**, with Redis as a fast-path safety net:

1. Webhook arrives. Validate timestamp + signature first.
2. **Postgres dedup gate**: `INSERT ... ON CONFLICT DO NOTHING` on `webhook_deliveries (provider, connection_id, event_id)`. Returns whether the row was newly inserted.
3. **Redis inner gate** (`markProcessing`): fast-path safety net while Postgres row is in flight.
4. Publish to the Redis Stream.
5. On success: `UPDATE` the row to `status='published'`, `markDone` in Redis.
6. On publish failure: `DELETE` the row + `clearProcessing` in Redis, so the source's retry can re-enter the gate cleanly.

The `uq_webhook_deliveries_event_key` unique constraint on `(provider, connection_id, event_id)` is the durability primitive. Failed-validation webhooks (bad signature, stale timestamp) do NOT insert a row — they're logged-only — so the unique constraint never blocks a legitimate retry of a previously-rejected event.

## Alternatives considered

- **Redis-only with longer TTLs** — Rejected: longer TTLs delay the inevitable; durability gap remains. A Redis wipe (operations event, version upgrade, infra migration) reopens the replay window.
- **Postgres-only (no Redis fast path)** — Rejected: every webhook hits Postgres twice (insert + update), serializing through the row-level lock. Redis fast-path absorbs the high-concurrency case.
- **Use the Redis Stream's `XADD` MAXLEN to bound history + idempotency at consumer-group level** — Rejected: consumer-group dedup is brittle across consumer restarts and doesn't survive `XADD` MAXLEN truncation. Pushes correctness onto downstream consumers, where we want it at the ingestion gate.

## Consequences

**Pros:**
- Dedup survives Redis state loss; the durable record is the Postgres row.
- Failed-publish path explicitly deletes the row so retries work — no "stuck" rows blocking legitimate replays.
- Validation failures (bad signature, stale timestamp) are gated *before* the dedup write, so they don't pollute the dedup table.
- Replay-window timestamp validation is independently configurable (`OL_WEBHOOK_SKEW_WINDOW_MS`, default 120 s, clamped to `[1 s, 300 s]`).

**Cons / trade-offs:**
- Every webhook now hits Postgres on the happy path (one insert + one update). Higher baseline DB load than Redis-only.
- Two-gate dedup (Postgres outer + Redis inner) means careful failure-handling on both sides; the "what if Postgres succeeds but Redis fails" branch needed explicit logic.
- The `webhook_deliveries` table grows linearly with webhook volume; needs a periodic compaction policy (deferred — see #711 follow-up notes).

## Amendment (#2886) - the deferred compaction policy is still a gap, and what a horizon must respect

The Cons above defer a `webhook_deliveries` compaction policy to a "#711 follow-up" that was never
filed. #2886 re-checked it after the programme-wide persona change to ~1000 orders/day
(`product-spec-oms-wave3b-scan-pick-pack.md` § 1.1). State of `main` on 2026-12-29:

**The table still has no retention.** Other append-only tables have since got one (`sync_jobs` in
#2946, `inventory_movements` in #3565), but nothing deletes `webhook_deliveries` by age. It gains one
row per verified inbound delivery, so it grows with *event* volume rather than order volume. Nobody
has measured the per-order event fan-out on a real install, and this amendment does not invent one.

**A routed event has two durable guards, not one.** Since #2280 the gate transaction inserts the
`sync_jobs` row first (`ON CONFLICT ("idempotencyKey") DO NOTHING`) and the delivery row second. So:

- Delivery row gone, job row still there: a redelivery finds the old job and nothing runs twice. Only
  the delivery history is wrong, because a new row points at a job that already finished.
- Job row gone, delivery row still there: a redelivery is acknowledged as a duplicate, **but the job
  is inserted and runs again**. The #2946 sweep makes this reachable: `succeeded` jobs are deleted
  after 30 days by default (operator-settable, 30-365).
- An event that produced no job (a ping or a dead-lettered delivery) has the delivery row as its only
  guard.

The replay window for a routed event is therefore set today by `sync_jobs` retention, not by this
table. A re-run job is meant to pull current state from the platform, because a webhook is a trigger and not
the source of truth. How far that has to carry depends on the source, because the replay window is checked
only when the decoder returns a timestamp (`verifyResult.timestampMs` in `webhook.service.ts`):

- **With a signed timestamp**: the default OpenLinker decoder (the PrestaShop module), and InPost when its
  client is configured to sign `{x-inpost-timestamp}.{body}`. A captured request that is replayed as is
  gets rejected. What is left is a source that signs and sends an old event again.
- **Without one**: Shopify, WooCommerce, Shoper, Erli, inFakt and Furgonetka, and InPost when it signs the
  body only. There the timestamp header is not covered by the signature, so it can be dropped or replaced,
  and OpenLinker is not told which form a client uses. A captured request that is replayed after its job
  row was pruned passes authentication, is acknowledged as a duplicate, and runs the job again.

**What a compaction policy has to argue.** A horizon must come from how late the sources redeliver,
not from table size, and it must be chosen together with the `sync_jobs` window. For the sources without a
signed timestamp it must also accept that a captured request can be replayed at any later date. "No safe horizon
exists, keep the table" is an acceptable answer.

**Status: not on `main`.** A proposed design exists only on the unmerged `perf-programme-2840` branch
(#2919, epic #2840): `docs/operations/data-retention.md` and an ADR numbered 072 there. That number now
belongs to a different ADR on `main`, so the design needs a new one when it lands. #2949, filed for this
gap, is closed although no compaction shipped. This ADR's decision - Postgres as the authoritative dedup
gate - is unchanged.

## References

- Primary doc: [docs/architecture-overview.md](../../architecture-overview.md) § Webhook Ingestion Flow.
- Related ADRs: [ADR-007](./007-syncjob-status-vs-outcome-split.md) (the downstream SyncJob status model that consumes these events).
- Related PRs: #711 (the original implementation).
