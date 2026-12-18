/**
 * Fulfillment — public barrel (#2391)
 *
 * The `FulfillmentWork` vocabulary: the unit of fulfilment assignment, and the
 * two orthogonal state axes it carries.
 *
 * **Leaf posture.** This context follows ADR-053's types-and-pure-functions
 * shape, the same as `sales-documents` (#2100), `fulfillment-authority` (#2304)
 * and `order-lifecycle` (#2305). It ships a `fulfillment.tokens.ts` from day
 * one — unlike the other two — because its first DI binding is already named
 * (#2392); see that file.
 *
 * **The load-bearing property is ZERO SIBLING-CONTEXT VALUE EDGES, not
 * framework-freedom.** Framework-freedom ends the day this context gains a
 * module (#2392, ADR-053 says so explicitly). What must not lapse is that
 * nothing here creates a runtime edge to a sibling core context, which is what
 * keeps a consumer's value-import CJS-cycle-safe;
 * `libs/core/src/__tests__/barrel-purity.spec.ts` enforces it per leaf.
 *
 * **The one authorized cross-context import** is `FulfillmentCancellationReason`
 * from `@openlinker/core/fulfillment-authority`, **type-only** and therefore
 * erased at build time. See `fulfillment-work.types.ts` for the two conditions
 * that make it safe.
 *
 * **ADR-053's no-injection invariant, binding on everything under this
 * directory**: the `fulfillment` context injects **no** `orders` / `inventory`
 * service. Order data enters as ARGUMENTS (which is why `FulfillmentWork.orderId`
 * is a plain string); a type need goes through `@openlinker/core/orders/types`, which that guard permits by exact-specifier match. Note it is deliberately NOT in this leaf's `ZERO_SIBLING_EDGE_LEAVES` allow-set, so taking that route additionally requires a one-line registration there — per-leaf and deliberate, never a free ride.
 * Enforced as a prohibition by `scripts/check-no-injection-contracts.mjs`, whose
 * source-text scan cannot see `ModuleRef.get(TOKEN, { strict: false })` — the
 * complement is `apps/worker/test/integration/fulfillment-no-injection-boot.int-spec.ts`.
 *
 * | Published | What it answers |
 * |---|---|
 * | `FulfillmentWorkStatus` | how far the physical work has got (execution axis) |
 * | `FulfillmentRequestStatus` | what has been asked of a holder, and their answer (negotiation axis) |
 * | `FulfillmentWorkAction` | the closed set of things that can be done to a work object |
 * | `FulfillmentWork` / `FulfillmentWorkLine` / `FulfillmentWorkRef` | the aggregate, its counter-bearing lines, and the ref an executor is handed |
 * | `FulfillmentRouterPort` | how a router is asked where an order is sourced from |
 * | `RoutingInput` / `RoutingShipTo` | what a router is told — an explicit PII allowlist projection (ADR-062) |
 * | `RoutingPlan` / `RoutingEvaluation` | the committing answer, and the non-committing one |
 * | `FulfillmentExecutorPort` | how a holder is offered work, and asked to give it back |
 * | `FulfillmentRequest` / `FulfillmentCancellationRequest` | what an executor is told — the same ADR-062 allowlist discipline, reusing `RoutingShipTo` |
 * | `FulfillmentRequestResult` | `accepted` or `rejected{reason, blocking}` — `blocking` is what stops re-sourcing looping |
 * | `FulfillmentStatusSource` | the optional pull a POLLING holder is served by (guard-narrowed, never dispatched) |
 *
 * ## What consumes this
 *
 * Nothing yet — the vocabulary ships first so the contexts that adopt it adopt
 * one spelling (the #2304 posture). #2392 persists it, #2395 creates it in one
 * transaction with the routing decision, #2398/#2399 carry it across the
 * executor port, #2406 projects it with `supportedActions`.
 *
 * @module libs/core/src/fulfillment
 * @see docs/architecture/adrs/053-fulfillment-authority-vocabulary-leaf.md
 * @see docs/architecture/adrs/054-fulfillment-work-unit-of-assignment.md
 * @see docs/plans/analysis/DESIGN-oms-authority-model.md §5.2
 */
export * from './domain/types/fulfillment-work-status.types';
export * from './domain/types/fulfillment-request-status.types';
export * from './domain/types/fulfillment-work-action.types';
export * from './domain/types/fulfillment-work.types';
export * from './domain/types/routing-ship-to.types';
export * from './domain/types/routing.types';

export * from './domain/types/fulfillment-execution.types';

export * from './domain/ports/fulfillment-router.port';
export * from './domain/ports/fulfillment-router-resolver.port';
export * from './domain/ports/fulfillment-executor.port';
export * from './domain/ports/capabilities/fulfillment-status-source.capability';

export * from './domain/exceptions/pending-routing-plan-not-supported.error';
export * from './domain/exceptions/unrecognised-fulfillment-request-result.error';

export * from './domain/types/fulfillment-hold.types';
export * from './domain/types/fulfillment-work-rejection.types';

export type { IFulfillmentHandshakeService } from './application/services/fulfillment-handshake.service.interface';
export * from './application/types/fulfillment-handshake.types';

// The INPUT shapes are exported; `FulfillmentWorkRepositoryPort` itself is
// deliberately NOT — a `*RepositoryPort` is an intra-context persistence
// contract, and `check-cross-context-imports` rejects it by deny pattern (the
// `ReservationRepositoryPort` / `OrderHoldRepositoryPort` precedent). A sibling
// context reaches this aggregate through an `I*Service`; a host-side test
// resolves the token against a local structural type (the
// `diagnostic-holds-are-inert.int-spec.ts` shape).
export type {
  CancelFulfillmentWorkInput,
  ClaimFulfillmentDispatchInput,
  CreateFulfillmentWorkInput,
  CreateFulfillmentWorkLineInput,
  FulfillmentWorkTransaction,
  ListStalledUnsubmittedWorksInput,
  ListTimedOutDispatchesInput,
  PlaceFulfillmentHoldInput,
  RecordFulfillmentAcceptanceInput,
  RecordFulfillmentLineProgressInput,
  RecordFulfillmentRejectionInput,
  ReleaseFulfillmentHoldInput,
  StalledUnsubmittedFulfillmentWork,
  TimedOutFulfillmentDispatch,
  TransitionFulfillmentRequestStatusInput,
  TransitionFulfillmentWorkStatusInput,
} from './domain/ports/fulfillment-work-repository.port';

export { DuplicateFulfillmentWorkLineError } from './domain/exceptions/duplicate-fulfillment-work-line.error';
export { FulfillmentHoldAlreadyReleasedError } from './domain/exceptions/fulfillment-hold-already-released.error';
export { FulfillmentHoldLimitExceededError } from './domain/exceptions/fulfillment-hold-limit-exceeded.error';
export { FulfillmentHoldNotFoundError } from './domain/exceptions/fulfillment-hold-not-found.error';
export { FulfillmentPersistenceError } from './domain/exceptions/fulfillment-persistence.error';
export { FulfillmentWorkNotFoundError } from './domain/exceptions/fulfillment-work-not-found.error';
export { FulfillmentWorkUnassignedError } from './domain/exceptions/fulfillment-work-unassigned.error';

export * from './domain/types/fulfillment-progress-event.types';
export * from './domain/types/routing-decision.types';
export * from './domain/types/fulfillment-dispatch-enqueue.types';
// #3453 — the producer of `inventory.saleDecrement`, derived here and enqueued by
// the two routing hosts.
export * from './domain/types/fulfillment-sale-decrement-enqueue.types';

// #2869 R7 / M3 — the live-decision refusal. Ships with NO caller: the manual
// route producer is #2869's and does not exist yet. Exported anyway because it
// is permanent and guards a physical, unrecoverable event (two parcels, two
// carriers, no compensating write). See the file header for the full argument,
// including the fact that the obligation on #2869's producer to call it is
// enforced socially rather than by a guard.
export * from './domain/types/manual-route-admissibility.types';

// #2396's held-order reason. Narrower than the issue text on purpose — see the
// file header for the #2352 `sourcing-ambiguous` double-count it avoids.
export * from './domain/types/fulfillment-block-reason.types';

// `IFulfillmentProgressService` (#2400) — the single core-side progress ingress
// seam. Its `FulfillmentProgressClaimRepositoryPort` is deliberately NOT here,
// for the same reason `FulfillmentWorkRepositoryPort` is not: a
// `*RepositoryPort` is an intra-context persistence contract that
// `check-cross-context-imports` rejects by deny pattern.
export type { IFulfillmentProgressService } from './application/interfaces/fulfillment-progress.service.interface';

// `IFulfillmentRelayGateService` (#2401) — the at-most-once dispatch-relay gate.
// Exported for the same reason as the progress service: a sibling context reaches
// this aggregate through an `I*Service`, never through
// `FulfillmentWorkRepositoryPort`, which stays off this barrel by deny pattern.
// Its result type `FulfillmentDispatchRelayClaim` rides on the
// `fulfillment-progress-event.types` star export above, which the `orders`
// consumer needs in order to name it.
export type { IFulfillmentRelayGateService } from './application/interfaces/fulfillment-relay-gate.service.interface';

// `IFulfillmentWorkQueryService` (#2402) — the read seam a sibling context uses
// to ask what work covers an order. The repository port stays off the barrel;
// `check-cross-context-imports.mjs` denies a cross-context `*RepositoryPort`.
export * from './domain/types/fulfillment-work-link.types';
export * from './domain/types/order-work-summary.types';
export type { IFulfillmentWorkQueryService } from './application/interfaces/fulfillment-work-query.service.interface';

export type {
  IFulfillmentOrderCancellationService,
  OrderCancellationWorkSummary,
  OrderWorkCancellationResult,
} from './application/interfaces/fulfillment-order-cancellation.service.interface';

export type {
  IFulfillmentOrderEditService,
  LineComponentRef,
  LineComponentsByLine,
  HoldForSourceChangeInput,
  HoldForSourceChangeResult,
  ReleaseSourceChangeHoldsResult,
  OrderWorkEditAssessment,
  LowerLineQuantityInput,
  LowerLineQuantityResult,
  ClosedParcelReport,
  LowerLineOutcome,
  AddLineToWorkInput,
  AddLineToWorkResult,
  AddLineToWorkOutcome,
} from './application/interfaces/fulfillment-order-edit.service.interface';

export { RoutingDecision } from './domain/entities/routing-decision.entity';
export { RoutingDecisionAlreadyLiveError } from './domain/exceptions/routing-decision-already-live.error';
export { RoutingDecisionNoLongerLiveError } from './domain/exceptions/routing-decision-no-longer-live.error';
// Same rule one table over: the INPUT shapes are exported, while
// `RoutingDecisionRepositoryPort` itself is not. #2395 injects it by token from
// inside this context.
export type {
  ClaimRoutingIntentInput,
  TerminaliseRoutingDecisionInput,
} from './domain/ports/routing-decision-repository.port';

// Routing commit (#2395). The SERVICE INTERFACE and its I/O cross the barrel;
// `RoutingDecisionRepositoryPort` still does not, for the deny-pattern reason
// stated above.
export type { IRoutingCommitService } from './application/interfaces/routing-commit.service.interface';
export type {
  RouteOrderInput,
  RoutingCommitOutcome,
} from './application/types/routing-commit.types';
// #3485 — the ONE mapping from a routing outcome to the order's hold state,
// shared by the ingestion intercept and the `fulfillment.work.route` handler.
export {
  deriveRoutingHoldOutcome,
  type RoutingHoldOutcome,
} from './application/types/routing-hold-outcome.types';
export type { RoutingLockPort } from './domain/ports/routing-lock.port';
export {
  FULFILLMENT_ROUTE_LOCK_TTL_MS,
  FULFILLMENT_ROUTE_TIMEOUT_MS,
  fulfillmentRouteLockKey,
} from './application/services/routing-commit-lock';

// Operator worklist read model (#2406). The SERVICE INTERFACE, its view types
// and the paging vocabulary cross the barrel; `FulfillmentWorkRepositoryPort`
// still does not, per the deny pattern.
export type { IFulfillmentWorklistService } from './application/interfaces/fulfillment-worklist.service.interface';
export * from './application/types/fulfillment-work-view.types';
export * from './domain/types/fulfillment-worklist-page.types';
export * from './domain/types/fulfillment-supported-actions.types';
export { FulfillmentWorkActionNotLegalError } from './domain/exceptions/fulfillment-work-action-not-legal.error';
export { MissingFulfillmentWorkActionFieldError } from './domain/exceptions/missing-fulfillment-work-action-field.error';
export { FulfillmentWorkVersionConflictError } from './domain/exceptions/fulfillment-work-version-conflict.error';
export { FulfillmentWorkVersionMismatchError } from './domain/exceptions/fulfillment-work-version-mismatch.error';
export { UnsupportedFulfillmentWorkActionError } from './domain/exceptions/unsupported-fulfillment-work-action.error';
export { EmptyFulfillmentWorkAssignmentUpdateError } from './domain/exceptions/empty-fulfillment-work-assignment-update.error';
export { ExclusiveAssignmentRequiresPackerError } from './domain/exceptions/exclusive-assignment-requires-packer.error';

// Parcel verification at the pack bench (#2418). The SERVICE INTERFACE and its
// vocabulary cross the barrel; `FulfillmentWorkRepositoryPort` still does not,
// per the deny pattern. Note there is no `closeParcel` anywhere in what is
// published, and that absence is decision D18 rather than an omission.
export * from './domain/types/fulfillment-verification.types';
export type { IFulfillmentVerificationService } from './application/interfaces/fulfillment-verification.service.interface';
export type { IFulfillmentStepTickService } from './application/services/fulfillment-step-tick.service.interface';

// ADR-054's timeout-as-rejection sweep (#2712). The SERVICE INTERFACE, its I/O
// and the pure rules cross the barrel; `FulfillmentWorkRepositoryPort` still
// does not, per the deny pattern. `TimedOutFulfillmentDispatch` and
// `ListTimedOutDispatchesInput` are the read's INPUT/projection shapes and ride
// on the same rule as the other exported repository input shapes above.
export * from './domain/types/fulfillment-dispatch-timeout.types';
export type { IFulfillmentDispatchTimeoutService } from './application/interfaces/fulfillment-dispatch-timeout.service.interface';
export * from './application/types/fulfillment-dispatch-timeout-sweep.types';

// The stranded-routing-decision reaper (#2731). The SERVICE INTERFACE, its I/O
// and the pure TTL rules cross the barrel; the decision repository port's
// reads stay behind the service.
export * from './domain/types/routing-decision-ttl.types';
export type { IRoutingDecisionReaperService } from './application/interfaces/routing-decision-reaper.service.interface';
export * from './application/types/routing-decision-reaper.types';

// The dispatch-relay reconcile pass (#2728). The pure rules, the read seam and
// its I/O shapes; the re-drive itself is `orders`' `relayDispatch` and is
// deliberately not reachable from here.
export * from './domain/types/fulfillment-relay-reconcile.types';
export type { IFulfillmentRelayReconcileService } from './application/interfaces/fulfillment-relay-reconcile.service.interface';
export * from './application/types/fulfillment-relay-reconcile-sweep.types';

// The status poll of a POLLING holder: the pure snapshot-to-events rule and
// the page seam the worker drives.
export * from './domain/types/fulfillment-status-poll.types';
export type { IFulfillmentStatusPollService } from './application/interfaces/fulfillment-status-poll.service.interface';
export * from './application/types/fulfillment-status-poll.types';

// The sale-decrement reconcile read (#3629). The enqueue is the worker's:
// `fulfillment` may not import `@openlinker/core/sync`.
export * from './domain/types/fulfillment-sale-decrement-reconcile.types';
export type { IFulfillmentSaleDecrementReconcileService } from './application/interfaces/fulfillment-sale-decrement-reconcile.service.interface';
export * from './application/types/fulfillment-sale-decrement-reconcile-sweep.types';

export { FulfillmentModule } from './fulfillment.module';

export * from './fulfillment.tokens';
