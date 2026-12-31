/**
 * Handler Registration Service Unit Tests
 *
 * Pins the ADR-050 lane partition (#2278): every `JobTypeValues` member is
 * registered with exactly one lane, the per-lane counts match the ADR's
 * table (19 realtime / 40 bulk / 5 fiscal / 8 fan-out across 71 job types -
 * `subiekt.bridge.reachabilitySweep` joined `bulk` with #3358: it re-probes a
 * Subiekt connection's own reachability on a cron, nobody is waiting on any
 * one tick of it, and a late check costs nothing beyond a delayed log line;
 * `fiscalization.register` joined `fiscal` post-ADR, #2156;
 * `inventory.provenance.backfill` joined `bulk` with #2317; the three returns
 * types joined realtime/bulk/fan-out with #2330; `returns.orphan.reconcile`
 * joined `bulk` with #2332; `orders.taxRate.backfill` joined `bulk` with #2440;
 * the two sweep-triggered master children moved to `bulk` with #2594;
 * `master.product.syncBatch` joined `bulk` as another catalogue-sweep child
 * with #2593 and `master.inventory.syncBatch` beside it with #2648;
 * `orders.holds.reconcile` joined `bulk` with #2340 (Wave 2 body A); the three
 * reservation sweeps joined `bulk` with #2346 / #2347 / #2349 (Wave 2 body B);
 * and `automation.trigger.deadlineSweep` joined `bulk` with #2360 (Wave 2 body
 * D); `marketplace.offerQuantity.reconcile` joined `bulk` as a scan-style
 * pass over adapter-internal pending state with #2621; and
 * `analytics.currency.recalculate` joined `bulk` with #2468 (the Data Coverage
 * currency-restatement driver); `fulfillment.work.timeoutSweep` joined `bulk`
 * with #2712 and `fulfillment.work.relaySweep` beside it with #2728. #2609
 * changed no
 * assignment at all), and the consequential assignments
 * the ADR calls out cannot silently churn. `fulfillment.work.autoDispatch`
 * joined `realtime` with #3340 (closing #2729) — a NEW job type beside its
 * `fulfillment.work.dispatch` producer, for the identical
 * cost-of-starvation reason. `inventory.saleDecrement` joined `realtime`
 * with #3453 (a late decrement is an oversell window), and
 * `fulfillment.work.rerouteSweep` joined `bulk` with #3485, and `orders.export`
 * beside it with #3534. `marketplace.sourceFulfillment.statusSync` joined
 * `bulk` beside its destination-side twin (ADR-012 amendment).
 * `fulfillment.routing.reapSweep` joined `bulk` with #2731.
 * `salesDocument.batch.tick` and `salesDocument.batch.run` joined `bulk` with
 * #3583: cron-paced orchestration whose documents are the `fiscal` jobs it
 * enqueues. `marketplace.refunds.poll` joined `fan-out` with #4695.
 *
 * @module apps/worker/src/sync/handlers
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call -- test constructs the service with 76 interchangeable dummy handlers */
import type { SyncJobHandler } from '@openlinker/core/sync';
import { JobTypeValues, SyncJobLaneValues } from '@openlinker/core/sync';
import { SyncJobHandlerRegistry } from '../sync-job-handler.registry';
import { HandlerRegistrationService } from '../handler-registration.service';

describe('HandlerRegistrationService (ADR-050 lane partition, #2278)', () => {
  let registry: SyncJobHandlerRegistry;

  beforeEach(() => {
    registry = new SyncJobHandlerRegistry();
    // The constructor takes the registry followed by 76 handler instances.
    // The dummies are DISTINCT objects so that "these two job types share one
    // handler instance" (#2594) is a real assertion rather than a tautology;
    // the partition under test keys on jobType, so they are otherwise
    // interchangeable.
    const handlers = Array.from(
      { length: 76 },
      () => ({ execute: jest.fn() }) as unknown as SyncJobHandler
    );
    const service = new (HandlerRegistrationService as any)(registry, ...handlers);
    (service as HandlerRegistrationService).onModuleInit();
  });

  it('should register every JobTypeValues member with a lane (full-union coverage)', () => {
    expect(registry.getRegisteredJobTypes().sort()).toEqual([...JobTypeValues].sort());
    expect(() => registry.assertFullLaneCoverage()).not.toThrow();
  });

  it('should partition the job types 21/44/5/10 per ADR-050 decision 1', () => {
    // 17: four of the SIX fulfilment job types are `realtime` by
    // cost-of-starvation. The other two, #2712's
    // `fulfillment.work.timeoutSweep` and #2728's
    // `fulfillment.work.relaySweep`, are deliberately NOT — see the `bulk`
    // block below. Stated as a count rather than "all of them" because the
    // rule is per job type, and a blanket claim about the family is what
    // would make the next fulfilment sweep look like it belonged here.
    //
    // #2395's `fulfillment.work.route` decides whether an order ships AT ALL,
    // so starving it behind a catalogue sweep delays every order's fulfilment.
    // It is the clearest case of the rule stated below: the enqueuing side is
    // an internal pass, and the lane is about who is hurt when it is late.
    //
    // #2399's `fulfillment.work.dispatch` is the outbound "tell the holder to
    // ship" for a just-routed order, where lateness costs a shipment.
    //
    // #2400's `fulfillment.work.statusSync` is the inbound half: an executor's
    // progress report is WAITED ON — a picker is standing at a station and the
    // worklist shows stale counters until it drains — the same argument that
    // puts inbound order sync here. It outranks the "core-owned internal pass"
    // instinct that would suggest `bulk`, because that instinct is about who
    // ENQUEUES a job and the lane is about who is hurt when it is late.
    //
    // #3340's `fulfillment.work.autoDispatch` (closing #2729) is the fourth:
    // buying the label is the same outbound "someone is waiting on this" act
    // as `fulfillment.work.dispatch` — a packer at the bench, this time,
    // rather than the holder's own acceptance.
    //
    // #3365's `shipping.shipment.notifyDispatched` is the eighteenth, and the
    // first `realtime` member outside that family: a buyer is waiting to be
    // told their parcel is on its way and the marketplace's own dispatch clock
    // is running, so it is the same outbound-half-of-a-sale profile as
    // `fulfillment.work.dispatch` rather than the paced reconcile its
    // `marketplace.shipment.statusSync` neighbour is.
    //
    // #831's `shipping.courierPickup.statusPoll` follows a courier booking the
    // carrier has not answered yet: the operator is waiting on a same-day
    // courier, so it is a waited-on read, not a paced sweep.
    expect(registry.getJobTypesByLane('realtime')).toHaveLength(21);
    // 27, and every one of the additions since the lane split shares one
    // profile: background catch-up work that enqueues no children, writes
    // locally, and whose lateness costs nobody a request — so `fan-out` (whose
    // subject is a job whose cost is the wave it emits) is wrong for all of
    // them, and none may contend with the `realtime` order ingestion that is
    // what RESOLVES their backlog.
    //
    // #2340 `orders.holds.reconcile` and #2440 `orders.taxRate.backfill` (a
    // paced backfill) took it to 17. #2346 `inventory.reservations.expire`,
    // #2347 `inventory.reservations.consume` and #2349
    // `inventory.reservations.shortfall` took it to 20 — each safe in the same
    // direction: a hold examined a tick later STAYED held, a shipment consumed
    // a tick later is stock released a tick later (never stock oversold), and
    // shortfall names risk rather than repairing anything. #2360
    // `automation.trigger.deadlineSweep` — a page of automation evaluations —
    // is the twenty-first. The catalogue-sweep children take it the rest of the
    // way: the two #2594 moved out of `realtime`, plus #2593's
    // `master.product.syncBatch` and #2648's `master.inventory.syncBatch`.
    // #2621's `marketplace.offerQuantity.reconcile` is the twenty-sixth - a
    // scan-style pass over adapter-internal pending state, the same profile,
    // and #2468's `analytics.currency.recalculate` (the Data Coverage
    // currency-restatement driver) is the twenty-seventh. #2712's
    // `fulfillment.work.timeoutSweep` is the twenty-eighth, and fits that one
    // profile exactly: it reaps `submitted` fulfilment work whose holder never
    // answered, so its subject is work ALREADY STALLED BY DEFINITION — nobody
    // is waiting on it, and one more tick of delay on a dispatch silent for
    // hours is immaterial. It is the first `fulfillment.work.*` type NOT in
    // `realtime`, which is the rule working rather than an exception to it: a
    // dispatch and a route are outbound acts an order waits on, and letting a
    // reaper take a slot from an actual dispatch is the wrong trade in the one
    // direction that costs a shipment. #2728's `fulfillment.work.relaySweep`
    // is the twenty-ninth, on a STRONGER version of that same argument: its
    // candidates have by construction been unrelayed for at least the grace
    // window, AND unlike the reaper beside it each one fans a lifecycle relay
    // out to N participant adapters — heavy outbound work, which is what
    // `bulk` is for. #3144's `pricing.propagateToMarketplaces` is the
    // thirtieth (ADR-072 decision 8/9): like `marketplace.offer.create`, it
    // is single-unit work that can arrive up to N wide from a bulk-accept
    // wave (#3145/#3148) — the operator-wave shape decision 1 assigns to
    // `bulk`, not the single-item "someone is waiting on this" shape
    // `realtime` is for. #3485's `fulfillment.work.rerouteSweep` is the
    // thirty-second, and the third fulfilment sweep in `bulk` for the reaper's
    // reason: its candidates are orders ALREADY held because routing could not
    // place them (out of stock, typically), so a tick of delay is immaterial.
    // The routing itself happens in the `fulfillment.work.route` children it
    // enqueues, which stay `realtime`. #3534's `orders.export` is the
    // thirty-third: an operator-requested CSV/XLSX export is a query-then-write
    // job, not a buyer-facing write, the restatement driver's reasoning.
    // #3629's inventory sale-decrement reconcile sweep is the thirty-fourth,
    // and `marketplace.sourceFulfillment.statusSync` the thirty-fifth, laned
    // with its destination-side twin `marketplace.fulfillment.statusSync`: a
    // paced scan over parcels that have already shipped, each candidate a
    // marketplace readback. #2731's `fulfillment.routing.reapSweep` is the
    // thirty-seventh, the fourth fulfilment sweep in `bulk` for the reaper's
    // reason: its candidates have waited past the routing-decision TTL by
    // construction, and the re-route it triggers runs in a `realtime` child.
    // #3583's `salesDocument.batch.tick` and `salesDocument.batch.run` are the
    // thirty-eighth and thirty-ninth: cron-paced orchestration whose documents
    // are the `fiscal`-lane jobs a run enqueues.
    // #4228's `marketplace.orders.import` is the fortieth: a paced history walk
    // nobody waits on, which must never take a `realtime` slot from a buyer's order.
    // `fulfillment.work.statusPoll` is the forty-first: a cron-paced read of a
    // polling holder's accepted work.
    // #4488's `invoicing.salesDocumentRules.reevaluate` is the forty-second:
    // a re-decision of orders already waiting, whose documents are `fiscal` jobs.
    // `fiscalization.registration.reconcile` is the forty-third: a cron-paced
    // re-check of in-doubt receipts that nobody is waiting on.
    expect(registry.getJobTypesByLane('bulk')).toHaveLength(44);
    expect(registry.getJobTypesByLane('fiscal')).toHaveLength(5);
    // #4179's `marketplace.notifications.drain` is the eighth: like the orders
    // poll it shortens, one cron-paced read that enqueues `realtime` children.
    // #3608's `marketplace.buyerMessages.poll` is the ninth: a cron-paced sweep
    // of each order source's buyer threads, metadata only.
    // #4695's `marketplace.refunds.poll` is the tenth: one list read that
    // enqueues an order sync for each order that the source refunded.
    expect(registry.getJobTypesByLane('fan-out')).toHaveLength(10);
  });

  it('should lane the routing reaper bulk and its re-route child realtime (#2731)', () => {
    expect(registry.getLane('fulfillment.routing.reapSweep')).toBe('bulk');
    expect(registry.getLane('fulfillment.work.route')).toBe('realtime');
  });

  it('should lane the sale decrement realtime (#3453)', () => {
    // Named for the same reason as the routing commit below: until it runs, the
    // product master and every other channel still sell units already sold.
    expect(registry.getLane('inventory.saleDecrement')).toBe('realtime');
  });

  it('should lane the sale-decrement reconcile sweep bulk, its subject realtime (#3629)', () => {
    // Named rather than left to the count: the decrement job is a sale a buyer is
    // racing, but every candidate of the backstop has by construction gone at
    // least the grace window without a job, so it must not hold a realtime slot.
    expect(registry.getLane('inventory.saleDecrement.reconcileSweep')).toBe('bulk');
    expect(registry.getLane('inventory.saleDecrement')).toBe('realtime');
  });

  it('should lane the routing commit realtime, never bulk (#2395)', () => {
    // Named rather than left to the count above: a count moves whenever any
    // lane gains a member, so it would not notice this type silently sliding
    // into `bulk`. Routing gates whether an order ships at all — a late route
    // is a late shipment, and `bulk`'s per-scope cap is sized for work an
    // operator tolerates being slow.
    expect(registry.getLane('fulfillment.work.route')).toBe('realtime');
    expect(registry.getJobTypesByLane('bulk')).not.toContain('fulfillment.work.route');
  });

  it('should lane the auto-dispatch trigger realtime, never bulk (#3340, closing #2729)', () => {
    // A packer is waiting on this exactly as they wait on the handshake
    // itself — a late label is a late shipment, the same argument that lanes
    // its `fulfillment.work.dispatch` producer.
    expect(registry.getLane('fulfillment.work.autoDispatch')).toBe('realtime');
    expect(registry.getJobTypesByLane('bulk')).not.toContain('fulfillment.work.autoDispatch');
  });

  it('should lane the master children by TRIGGER, webhook realtime and sweep bulk (#2594)', () => {
    // One handler, two job types. The webhook child keeps the lane it has
    // always had; the sweep child must not compete for realtime slots, or a
    // catalogue cycle sits ahead of a buyer's order.
    expect(registry.getLane('master.product.syncByExternalId')).toBe('realtime');
    expect(registry.getLane('master.inventory.syncByExternalId')).toBe('realtime');
    expect(registry.getLane('master.product.syncFromSweep')).toBe('bulk');
    expect(registry.getLane('master.inventory.syncFromSweep')).toBe('bulk');
    expect(registry.getHandler('master.product.syncFromSweep')).toBe(
      registry.getHandler('master.product.syncByExternalId')
    );
    expect(registry.getHandler('master.inventory.syncFromSweep')).toBe(
      registry.getHandler('master.inventory.syncByExternalId')
    );
  });

  it('should keep the lane vocabulary at four entries (ADR-050 reversal gate)', () => {
    // A per-trigger starvation profile is expressed as a second job type, not
    // as a fifth lane. A fifth entry here is the ADR's own reversal gate.
    expect(SyncJobLaneValues).toHaveLength(4);
  });

  it('should pin the consequential dual-profile assignments', () => {
    // Operator-wave children are bulk even though they are single-unit work.
    expect(registry.getLane('marketplace.offer.create')).toBe('bulk');
    expect(registry.getLane('shop.product.publish')).toBe('bulk');
    // Invoicing sweeps are fiscal by cost-of-starvation, not by paged shape.
    expect(registry.getLane('invoicing.pendingRecovery.sweep')).toBe('fiscal');
    // The batched catalogue child does the same work as the per-product job it
    // replaces, so it carries the same starvation cost and the same lane (#2593).
    expect(registry.getLane('master.product.syncBatch')).toBe('bulk');
    expect(registry.getLane('master.product.syncByExternalId')).toBe('realtime');
    // An operator-triggered batch repair must never delay a queued realtime
    // order sync or a fiscal document (#2468).
    expect(registry.getLane('analytics.currency.recalculate')).toBe('bulk');
    // Post-ADR registration joins fiscal (#2156).
    expect(registry.getLane('fiscalization.register')).toBe('fiscal');
    expect(registry.getLane('fiscalization.registration.reconcile')).toBe('bulk');
    // The buyer-facing path stays realtime.
    expect(registry.getLane('marketplace.order.sync')).toBe('realtime');
    expect(registry.getLane('marketplace.offerQuantity.update')).toBe('realtime');
    // Both fulfilment read-backs are paced scans, source side as destination side.
    expect(registry.getLane('marketplace.fulfillment.statusSync')).toBe('bulk');
    expect(registry.getLane('marketplace.sourceFulfillment.statusSync')).toBe('bulk');
    // Enumerators are fan-out.
    expect(registry.getLane('marketplace.orders.poll')).toBe('fan-out');
    expect(registry.getLane('marketplace.notifications.drain')).toBe('fan-out');
    // #2330 returns: the lanes mirror the order path they were modelled on.
    // Discovery fans out; the per-return child is what a buyer waits on; the
    // lifecycle re-read is a paced sweep whose lateness costs nobody a request.
    expect(registry.getLane('marketplace.returns.poll')).toBe('fan-out');
    expect(registry.getLane('marketplace.refunds.poll')).toBe('fan-out');
    expect(registry.getLane('marketplace.return.sync')).toBe('realtime');
    expect(registry.getLane('marketplace.returns.statusSync')).toBe('bulk');
    // The #2317 backfill is bulk, NOT fan-out: it enqueues no children at
    // all - it does the work itself in one bounded local UPDATE - and
    // fan-out's whole subject is a job whose cost is the wave it emits.
    expect(registry.getLane('inventory.provenance.backfill')).toBe('bulk');
    // #2609 fixed the propagation scope and the lane cap, not the lane: the
    // job enqueues realtime children and never calls a marketplace itself.
    expect(registry.getLane('inventory.propagateToMarketplaces')).toBe('fan-out');
  });
});
