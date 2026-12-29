# ADR-039: Order analytics read model — denormalized columns + line-item table, no materialized view

- **Status**: Proposed
- **Date**: 2026-08-07
- **Authors**: @jakubret

## Context

`/analytics` (#1976) needs order data to be queryable without JSON expansion. Today all
analytically-relevant order data lives only inside `order_records.orderSnapshot` (JSONB): totals,
currency, tax treatment, per-line prices/quantities, and the buyer's true order time (`placedAt`).
There is no `order_items` table and no money columns. "Top products by revenue" means
`jsonb_array_elements` per query; a date-range filter on order time means a JSONB path expression
under `->>`.

#1985 must decide, and document, the persistence strategy for making this queryable: live query
over denormalized/typed data, generated columns, or a materialized projection — per its own
acceptance criteria ("the chosen strategy... is recorded with its rationale"). [ADR-036](./036-cross-context-read-model-joins.md)
already rejected a materialized view for a *different* problem (products-list sort/filter/pagination)
at current data volume; this ADR makes the equivalent call for the analytics substrate, where the
access pattern is materially different (aggregate SUM/COUNT/GROUP BY over a bounded date range, not
per-request pagination).

This persona's volume (10–100 orders/day) means the total corpus is small for years; there is no
current evidence a live query won't perform acceptably.

## Decision

1. **Denormalize four scalar order-level facts onto `order_records`** — `placedAt` (timestamptz,
   nullable), `currency` (varchar(3), nullable), `taxTreatment` (varchar, nullable — `null` means
   "not asserted by the source", never defaulted), `totalAmount` (numeric, nullable, from
   `totals.total`). This follows the existing precedent of `dispatchByAt` / `fulfillmentState`
   (#927/#1108) — denormalize at write time (`persistOrder`) rather than read every aggregate
   through a JSONB path expression.
2. **Add a new child table `order_line_items`**, one row per order line, written transactionally
   alongside `order_records` at `persistOrder` time (delete-then-reinsert per order, idempotent
   under re-ingestion). Carries `orderRecordId`, `lineNumber`, `productId`, `variantId`, `quantity`,
   `unitPrice`, denormalized `sourceConnectionId` + `placedAt` (so a channel/time-bucketed
   per-product query never has to join back to `order_records`).
3. **No materialized view, no refresh job.** Aggregates read the live tables directly. Revisit only
   if a real deployment's query latency becomes a measured problem — matching the migration-path
   discipline in ADR-036.

## Alternatives considered

- **Materialized view aggregating revenue/units per day/channel/product.** Rejected: adds a
  refresh-staleness story (conflicts directly with the data-trust "freshness" pillar, L1–L3 of the
  spec) and a migration/ops surface disproportionate to 10–100 orders/day. A stale materialized view
  is exactly the "quietly wrong number" risk (spec § 1a) this epic is trying to eliminate.
- **PostgreSQL generated columns on `order_records` for the scalars (instead of a write-time
  denormalize in `persistOrder`).** Rejected: a generated column re-derives from `orderSnapshot` on
  every write regardless of whether the source data actually changed, and cannot express the
  line-item fan-out at all (`items[]` needs a real table, not a scalar generated column). Using it
  only for the four scalars while still needing an application-level write for the line-item table
  would split one concern across two mechanisms for no real benefit.
- **Live JSONB expansion at query time (`jsonb_array_elements`), no new columns or table.**
  Rejected: this is the status quo the epic explicitly identifies as the problem — no index can
  cover an expression that must first explode a JSON array, and every consuming query (#1987, #1988)
  would re-implement the same fragile parsing `readItems`-style logic independently.

## Consequences

**Pros:**
- Every downstream aggregate (#1987 sales/channel, #1988 top-products) reads typed columns with
  ordinary btree indexes — no JSONB parsing duplicated across issues.
- No refresh/staleness window; the trust header (L1–L3) can assert data is current as of the last
  successful ingestion, full stop.
- Matches an already-accepted pattern in this exact table (`dispatchByAt`, `fulfillmentState`).

**Cons / trade-offs:**
- `order_line_items` is a second table that must be kept in sync with `order_records` at write
  time — a bug in `persistOrder`'s transaction could desync them. Mitigated by writing both inside
  one transaction and by the backfill migration being idempotent/re-runnable.
- The four denormalized scalars duplicate data already present in `orderSnapshot`; a future
  snapshot-shape change must remember to update both the JSONB writer and the column writer. Same
  trade-off already accepted for `dispatchByAt`/`fulfillmentState`.
- Cancellation exclusion depends on #1984 landing first with its own column; this ADR's tables are
  designed to be additive and independent of that column so the two efforts don't block each
  other's schema work, but the exclusion predicate itself cannot be wired until #1984 merges.

**Migration path (if applicable):**
- If a real deployment's order volume grows enough that live aggregate queries measurably degrade,
  revisit a materialized/incrementally-refreshed projection then, with real numbers — not
  speculatively now.

## Amendment (#2886) - the persona changed by 10×; the decision holds, the argument does not

`docs/specs/product-spec-oms-wave3b-scan-pick-pack.md` § 1.1 widened the operator persona
**programme-wide** to P-D, ~1000 orders/day. The Context above rests on a sentence that is now
false: *"This persona's volume (10–100 orders/day) means the total corpus is small for years"*. It
is not. At 1000 orders/day `order_records` gains ~365 000 rows a year, and `order_line_items` two to
three times that if an order has two to three lines (an assumption, not a measurement). The corpus
stops being small inside the first year, and the Alternatives section's *"disproportionate to 10–100
orders/day"* names a number wrong by an order of magnitude. The persona table this ADR took its volume
from, `product-spec-1976-analytics.md` § 2, now points here.

Size does matter once a read is not bounded, and that part has been measured. On a seeded
`order_records` of one million rows, about 2.7 years at 1000 orders/day, #2843 found an unindexable
`COUNT(*)` taking 142 ms of a 149 ms `/orders` request (`docs/engineering-standards.md` § When A
Paginated Total Is Expensive). That is the orders list, not an analytics read.

**Decision 3 (no materialized view) still stands, on a different argument.** The property that
makes the live aggregate cheap was never corpus size - it is that the sales, channel and top-product
aggregates this ADR exists for are **bounded date-range aggregates over indexed, typed columns**.
They scan one range, not one history: at 1000/day a 30-day window is ~30 000 order rows and, on the
same assumption, 60 000-90 000 line rows, whatever sits behind it, and `order_records.placedAt`,
`order_line_items (sourceConnectionId, placedAt)` and `(productId, placedAt)` are the indexes that
keep it bounded. `PERCENTILE_CONT` sorts the window, not the table. A materialized view would
still buy a refresh-staleness story the trust pillars (spec § 1a, L1–L3) exist to eliminate, and
that trade is unchanged by volume.

So the restatement is: **the read is bounded, therefore the view is unnecessary** - not *the table
is small, therefore nothing matters*. The two arguments recommend the same thing today and diverge
the moment a query is added that is not date-bounded.

**One read behind these pages is not date-bounded.** `findEarliestOrderDateByConnection` (#2083; the
service method is `getEarliestOrderDateByConnection`) supplies the per-channel `coverageComplete`
signal on `/analytics/sales` and the coverage date on `/analytics/trust`. It is
`MIN(COALESCE("placedAt", "createdAt"))` grouped by connection **over each connection's entire
history**, and because of the `COALESCE` no existing index can answer it as a min-scan. That is the same
shape #2615 found and split on `sync_jobs`. It is not known to be slow, and this amendment does not
claim it is: #2843 did not time it, and nobody has that number. **It needs measurement at ~1000
orders/day volume before anything is done about it, and #2886 stays open as the owner of that
measurement.** If it does degrade, the remedy is a bounded or cached coverage floor, not a materialized
view of the aggregates.

**Plans that still quote the old volume** are point-in-time records and stay as written:
`implementation-plan-top-products-analytics.md`, `implementation-plan-order-cancellation-record-state.md`,
`implementation-plan-sales-channel-aggregates.md`, `implementation-plan-order-analytics-read-model.md`,
`implementation-plan-analytics-trust-earliest-order-date.md` and
`implementation-plan-tax-coverage-bounded-fetch.md`. Do not reuse their "10–100 orders/day" argument.

**Unchanged:** the Migration path above already says to revisit with real numbers rather than
speculatively. That instruction is now live rather than hypothetical.

## References

- Related issues: #1985, #1976, #1984, #1987, #1988
- Related ADRs: [ADR-036](./036-cross-context-read-model-joins.md) (rejected materialized view for a
  different read-model problem at current scale — same reasoning applied here)
- Spec: `docs/specs/product-spec-1976-analytics.md` § 1a, § 4 (dependencies [L][T][X][G])
