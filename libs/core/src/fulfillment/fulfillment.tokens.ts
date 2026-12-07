/**
 * Fulfillment — DI tokens (#2391, first binding #2392)
 *
 * #2391 created this file holding only `export {};`, and reserved the first
 * Symbol below by name: *"#2392 (`W3a-3`) lands `FULFILLMENT_WORK_REPOSITORY_TOKEN`
 * with the `fulfillment_works` schema"*. That binding is now here, which ends
 * the `engineering-standards.md § Symbol DI Token Re-export Convention`
 * vocabulary-only exemption for this context — exactly as #2391 predicted, and
 * for the reason it declined to take the exemption in the first place: the
 * first binding was already nameable, so claiming an exemption in order to
 * delete it one PR later would have been the ceremony.
 *
 * The `export {};` placeholder is gone; a real `export const` keeps the file a
 * module, so the barrel's `export * from './fulfillment.tokens'` still compiles
 * (the `TS2306` that placeholder existed to prevent).
 *
 * Rule 6 still applies, and applies harder now that the file is non-empty: this
 * file may contain **only** `export const <NAME>_TOKEN = Symbol(...)`
 * declarations. Types, helpers and constants belong in
 * `domain/types/*.types.ts` — the sub-barrel `export *`s this file, so anything
 * else here silently widens the public surface.
 *
 * @module libs/core/src/fulfillment
 * @see docs/engineering-standards.md § Symbol DI Token Re-export Convention
 * @see docs/architecture/adrs/054-fulfillment-work-unit-of-assignment.md
 */

export const FULFILLMENT_WORK_REPOSITORY_TOKEN = Symbol('FulfillmentWorkRepositoryPort');

/** Executor handshake (#2399). `FulfillmentHandshakeService` binds here. */
export const FULFILLMENT_HANDSHAKE_SERVICE_TOKEN = Symbol('IFulfillmentHandshakeService');

/** Progress ingress (#2400). `FulfillmentProgressService` binds here. */
export const FULFILLMENT_PROGRESS_SERVICE_TOKEN = Symbol('IFulfillmentProgressService');

/** Packing-step ticks (#4371). Repository port is intra-context; the service is the seam. */
export const FULFILLMENT_STEP_TICK_REPOSITORY_TOKEN = Symbol('FulfillmentStepTickRepositoryPort');
export const FULFILLMENT_STEP_TICK_SERVICE_TOKEN = Symbol('IFulfillmentStepTickService');

/** At-most-once progress claim (#2400). Intra-context; not on the barrel's port surface. */
export const FULFILLMENT_PROGRESS_CLAIM_REPOSITORY_TOKEN = Symbol(
  'FulfillmentProgressClaimRepositoryPort'
);

/**
 * Cross-context work lookup (#2402). `FulfillmentWorkQueryService` binds here.
 *
 * Name checked against `shipping.tokens.ts` before adding it. Both barrels
 * `export *` over their token files, so a Symbol declared under the same name
 * in each would be ambiguous for any consumer importing both — and `shipping`
 * does own a `FULFILLMENT_*` family of its own, for the older shipping-local
 * sense of "fulfillment". The check is the point; this particular pair never
 * collided.
 */
export const FULFILLMENT_WORK_QUERY_SERVICE_TOKEN = Symbol('IFulfillmentWorkQueryService');

/** Routing intent row (#2394). Intra-context; the PORT is not on the barrel. */
export const ROUTING_DECISION_REPOSITORY_TOKEN = Symbol('RoutingDecisionRepositoryPort');

/** Dispatch-relay at-most-once gate (#2401). `FulfillmentRelayGateService` binds here. */
export const FULFILLMENT_RELAY_GATE_SERVICE_TOKEN = Symbol('IFulfillmentRelayGateService');

/** Routing commit (#2395). `RoutingCommitService` binds here. */
export const ROUTING_COMMIT_SERVICE_TOKEN = Symbol('IRoutingCommitService');

/**
 * Operator worklist read model (#2406). `FulfillmentWorklistService` binds here.
 *
 * Distinct from `FULFILLMENT_WORK_QUERY_SERVICE_TOKEN` above, which is the
 * cross-context "what work covers this order" seam (#2402). Same aggregate,
 * different question — see the interface docblock.
 */
export const FULFILLMENT_WORKLIST_SERVICE_TOKEN = Symbol('IFulfillmentWorklistService');

/** Parcel verification at the pack bench (#2418). `FulfillmentVerificationService` binds here. */
export const FULFILLMENT_VERIFICATION_SERVICE_TOKEN = Symbol('IFulfillmentVerificationService');

/**
 * {@link FulfillmentRouterResolverPort} — the ONE seam answering "is there a
 * fulfilment router for this connection?" (#2408).
 *
 * Bound host-side, because the implementation lives in `@openlinker/oms` and
 * `libs/core` may not import it. The injection is REQUIRED at both call sites,
 * so a host that forgets the binding fails at boot rather than silently running
 * router-less — see the port's header.
 */
export const FULFILLMENT_ROUTER_RESOLVER_TOKEN = Symbol('FulfillmentRouterResolverPort');

/**
 * ADR-054's timeout-as-rejection sweep (#2712).
 * `FulfillmentDispatchTimeoutService` binds here.
 */
export const FULFILLMENT_DISPATCH_TIMEOUT_SERVICE_TOKEN = Symbol(
  'IFulfillmentDispatchTimeoutService'
);

/**
 * The #3629 sale-decrement reconcile read. Its consumer is the WORKER's
 * `inventory.saleDecrement.reconcileSweep` handler, which performs the enqueue
 * this context may not.
 */
export const FULFILLMENT_SALE_DECREMENT_RECONCILE_SERVICE_TOKEN = Symbol(
  'IFulfillmentSaleDecrementReconcileService'
);

/**
 * The #2728 dispatch-relay reconcile read. Its consumer is the WORKER's
 * `fulfillment.work.relaySweep` handler, which composes it with the `orders`
 * relay this context may not inject.
 */
export const FULFILLMENT_RELAY_RECONCILE_SERVICE_TOKEN = Symbol(
  'IFulfillmentRelayReconcileService'
);

/**
 * The status poll for a POLLING holder (Amazon Multi-Channel Fulfillment).
 * Consumed by the WORKER's `fulfillment.work.statusPoll` handler, which
 * resolves the holder's adapter and composes the dispatch relay.
 */
export const FULFILLMENT_STATUS_POLL_SERVICE_TOKEN = Symbol('IFulfillmentStatusPollService');

/**
 * The #2731 stranded-routing-decision reaper. Consumed by the WORKER's
 * `fulfillment.routing.reapSweep` handler and by the read-only routing-decision
 * endpoint in `apps/api`; neither reaches the decision repository port.
 */
export const ROUTING_DECISION_REAPER_SERVICE_TOKEN = Symbol('IRoutingDecisionReaperService');

/** Operator order cancel (#3540). `FulfillmentOrderCancellationService` binds here. */
export const FULFILLMENT_ORDER_CANCELLATION_SERVICE_TOKEN = Symbol(
  'IFulfillmentOrderCancellationService'
);

/** Operator order edit (#3542). `FulfillmentOrderEditService` binds here. */
export const FULFILLMENT_ORDER_EDIT_SERVICE_TOKEN = Symbol('IFulfillmentOrderEditService');
