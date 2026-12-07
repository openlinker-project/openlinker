/**
 * Fulfillment Module (#2392)
 *
 * Registers the three `fulfillment_*` ORM entities and the work repository
 * behind its port token.
 *
 * **This is the module #2391's barrel warned about**: *"Framework-freedom ends
 * the day this context gains a module (#2392, ADR-053 says so explicitly)."*
 * What must NOT lapse — and does not — is the property that actually carries
 * weight: **zero sibling-context VALUE edges**. This module imports no sibling
 * context at all; its only `imports` entry is its own
 * `TypeOrmModule.forFeature`. `sales-documents` is the precedent that gained a
 * module, repositories and ORM entities and remained a valid registered leaf.
 *
 * Registering the entities here is also what puts the three tables into the
 * INTEGRATION-TEST schema: `libs/shared/src/database/database.module.ts` uses
 * `autoLoadEntities: true` + `synchronize`, and there is no entity list
 * anywhere, so a table reaches the test database only by being on a
 * `forFeature` of a module the host app transitively imports.
 *
 * @module libs/core/src/fulfillment
 * @see docs/architecture/adrs/053-fulfillment-authority-vocabulary-leaf.md
 */
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { FulfillmentDispatchTimeoutService } from './application/services/fulfillment-dispatch-timeout.service';
import { FulfillmentHandshakeService } from './application/services/fulfillment-handshake.service';
import { FulfillmentProgressService } from './application/services/fulfillment-progress.service';
import { FulfillmentRelayGateService } from './application/services/fulfillment-relay-gate.service';
import { FulfillmentRelayReconcileService } from './application/services/fulfillment-relay-reconcile.service';
import { FulfillmentStatusPollService } from './application/services/fulfillment-status-poll.service';
import { FulfillmentSaleDecrementReconcileService } from './application/services/fulfillment-sale-decrement-reconcile.service';
import { FulfillmentVerificationService } from './application/services/fulfillment-verification.service';
import { RoutingCommitService } from './application/services/routing-commit.service';
import { RoutingDecisionReaperService } from './application/services/routing-decision-reaper.service';
import {
  FULFILLMENT_DISPATCH_TIMEOUT_SERVICE_TOKEN,
  FULFILLMENT_HANDSHAKE_SERVICE_TOKEN,
  FULFILLMENT_PROGRESS_CLAIM_REPOSITORY_TOKEN,
  FULFILLMENT_STEP_TICK_REPOSITORY_TOKEN,
  FULFILLMENT_STEP_TICK_SERVICE_TOKEN,
  FULFILLMENT_PROGRESS_SERVICE_TOKEN,
  FULFILLMENT_RELAY_GATE_SERVICE_TOKEN,
  FULFILLMENT_RELAY_RECONCILE_SERVICE_TOKEN,
  FULFILLMENT_STATUS_POLL_SERVICE_TOKEN,
  FULFILLMENT_SALE_DECREMENT_RECONCILE_SERVICE_TOKEN,
  FULFILLMENT_WORK_REPOSITORY_TOKEN,
  ROUTING_COMMIT_SERVICE_TOKEN,
  ROUTING_DECISION_REAPER_SERVICE_TOKEN,
  ROUTING_DECISION_REPOSITORY_TOKEN,
  FULFILLMENT_WORK_QUERY_SERVICE_TOKEN,
  FULFILLMENT_ORDER_CANCELLATION_SERVICE_TOKEN,
  FULFILLMENT_ORDER_EDIT_SERVICE_TOKEN,
  FULFILLMENT_WORKLIST_SERVICE_TOKEN,
  FULFILLMENT_VERIFICATION_SERVICE_TOKEN,
} from './fulfillment.tokens';
import { FulfillmentStepTickOrmEntity } from './infrastructure/persistence/entities/fulfillment-step-tick.orm-entity';
import { FulfillmentStepTickRepository } from './infrastructure/persistence/repositories/fulfillment-step-tick.repository';
import { FulfillmentStepTickService } from './application/services/fulfillment-step-tick.service';
import { FulfillmentProgressClaimOrmEntity } from './infrastructure/persistence/entities/fulfillment-progress-claim.orm-entity';
import { FulfillmentProgressClaimRepository } from './infrastructure/persistence/repositories/fulfillment-progress-claim.repository';
import { FulfillmentHoldOrmEntity } from './infrastructure/persistence/entities/fulfillment-hold.orm-entity';
import { FulfillmentWorkLineOrmEntity } from './infrastructure/persistence/entities/fulfillment-work-line.orm-entity';
import { FulfillmentWorkRejectionOrmEntity } from './infrastructure/persistence/entities/fulfillment-work-rejection.orm-entity';
import { FulfillmentWorkOrmEntity } from './infrastructure/persistence/entities/fulfillment-work.orm-entity';
import { FulfillmentWorkVerificationOrmEntity } from './infrastructure/persistence/entities/fulfillment-work-verification.orm-entity';
import { RoutingDecisionOrmEntity } from './infrastructure/persistence/entities/routing-decision.orm-entity';
import { FulfillmentWorkRepository } from './infrastructure/persistence/repositories/fulfillment-work.repository';
import { FulfillmentOrderCancellationService } from './application/services/fulfillment-order-cancellation.service';
import { FulfillmentOrderEditService } from './application/services/fulfillment-order-edit.service';
import { FulfillmentWorkQueryService } from './application/services/fulfillment-work-query.service';
import { FulfillmentWorklistService } from './application/services/fulfillment-worklist.service';
import { RoutingDecisionRepository } from './infrastructure/persistence/repositories/routing-decision.repository';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      FulfillmentWorkOrmEntity,
      FulfillmentWorkLineOrmEntity,
      FulfillmentHoldOrmEntity,
      FulfillmentWorkRejectionOrmEntity,
      FulfillmentProgressClaimOrmEntity,
      FulfillmentStepTickOrmEntity,
      FulfillmentWorkVerificationOrmEntity,
      RoutingDecisionOrmEntity,
    ]),
  ],
  providers: [
    FulfillmentWorkRepository,
    { provide: FULFILLMENT_WORK_REPOSITORY_TOKEN, useExisting: FulfillmentWorkRepository },
    FulfillmentHandshakeService,
    { provide: FULFILLMENT_HANDSHAKE_SERVICE_TOKEN, useExisting: FulfillmentHandshakeService },
    FulfillmentDispatchTimeoutService,
    {
      provide: FULFILLMENT_DISPATCH_TIMEOUT_SERVICE_TOKEN,
      useExisting: FulfillmentDispatchTimeoutService,
    },
    FulfillmentStepTickRepository,
    { provide: FULFILLMENT_STEP_TICK_REPOSITORY_TOKEN, useExisting: FulfillmentStepTickRepository },
    FulfillmentStepTickService,
    { provide: FULFILLMENT_STEP_TICK_SERVICE_TOKEN, useExisting: FulfillmentStepTickService },
    FulfillmentProgressClaimRepository,
    {
      provide: FULFILLMENT_PROGRESS_CLAIM_REPOSITORY_TOKEN,
      useExisting: FulfillmentProgressClaimRepository,
    },
    FulfillmentProgressService,
    { provide: FULFILLMENT_PROGRESS_SERVICE_TOKEN, useExisting: FulfillmentProgressService },
    RoutingDecisionRepository,
    { provide: ROUTING_DECISION_REPOSITORY_TOKEN, useExisting: RoutingDecisionRepository },
    FulfillmentRelayGateService,
    { provide: FULFILLMENT_RELAY_GATE_SERVICE_TOKEN, useExisting: FulfillmentRelayGateService },
    FulfillmentRelayReconcileService,
    {
      provide: FULFILLMENT_RELAY_RECONCILE_SERVICE_TOKEN,
      useExisting: FulfillmentRelayReconcileService,
    },
    FulfillmentStatusPollService,
    { provide: FULFILLMENT_STATUS_POLL_SERVICE_TOKEN, useExisting: FulfillmentStatusPollService },
    FulfillmentSaleDecrementReconcileService,
    {
      provide: FULFILLMENT_SALE_DECREMENT_RECONCILE_SERVICE_TOKEN,
      useExisting: FulfillmentSaleDecrementReconcileService,
    },
    FulfillmentWorkQueryService,
    {
      provide: FULFILLMENT_WORK_QUERY_SERVICE_TOKEN,
      useExisting: FulfillmentWorkQueryService,
    },
    FulfillmentOrderCancellationService,
    {
      provide: FULFILLMENT_ORDER_CANCELLATION_SERVICE_TOKEN,
      useExisting: FulfillmentOrderCancellationService,
    },
    FulfillmentOrderEditService,
    {
      provide: FULFILLMENT_ORDER_EDIT_SERVICE_TOKEN,
      useExisting: FulfillmentOrderEditService,
    },
    RoutingCommitService,
    { provide: ROUTING_COMMIT_SERVICE_TOKEN, useExisting: RoutingCommitService },
    RoutingDecisionReaperService,
    {
      provide: ROUTING_DECISION_REAPER_SERVICE_TOKEN,
      useExisting: RoutingDecisionReaperService,
    },
    FulfillmentWorklistService,
    { provide: FULFILLMENT_WORKLIST_SERVICE_TOKEN, useExisting: FulfillmentWorklistService },
    FulfillmentVerificationService,
    {
      provide: FULFILLMENT_VERIFICATION_SERVICE_TOKEN,
      useExisting: FulfillmentVerificationService,
    },
  ],
  exports: [
    FULFILLMENT_WORK_REPOSITORY_TOKEN,
    FULFILLMENT_HANDSHAKE_SERVICE_TOKEN,
    // Exported for the worker's timeout sweep (#2712), which reaches the
    // aggregate through this interface and never through the repository port.
    FULFILLMENT_DISPATCH_TIMEOUT_SERVICE_TOKEN,
    FULFILLMENT_PROGRESS_SERVICE_TOKEN,
    // Exported for the bench's packing-step ticks (#4371).
    FULFILLMENT_STEP_TICK_SERVICE_TOKEN,
    FULFILLMENT_RELAY_GATE_SERVICE_TOKEN,
    // Exported for the worker's dispatch-relay reconcile sweep (#2728).
    FULFILLMENT_RELAY_RECONCILE_SERVICE_TOKEN,
    // Exported for the worker's status poll of a polling holder (MCF).
    FULFILLMENT_STATUS_POLL_SERVICE_TOKEN,
    // Exported for the worker's sale-decrement reconcile sweep (#3629).
    FULFILLMENT_SALE_DECREMENT_RECONCILE_SERVICE_TOKEN,
    ROUTING_DECISION_REPOSITORY_TOKEN,
    // Exported for `ShippingModule` (#2402): the shipment bridge resolves an
    // order's work through this interface, never through the repository port.
    FULFILLMENT_WORK_QUERY_SERVICE_TOKEN,
    // Exported for the operator order cancel (#3540), composed in `apps/api`.
    FULFILLMENT_ORDER_CANCELLATION_SERVICE_TOKEN,
    // Exported for the operator order edit (#3542), composed in `apps/api`.
    FULFILLMENT_ORDER_EDIT_SERVICE_TOKEN,
    ROUTING_COMMIT_SERVICE_TOKEN,
    // Exported for the worker's stranded-decision reaper and the read-only
    // routing-decision endpoint (#2731); neither reaches the repository port.
    ROUTING_DECISION_REAPER_SERVICE_TOKEN,
    // Exported for `FulfillmentApiModule` (#2406): the operator worklist read
    // model. `apps/api` reaches the aggregate through this interface and never
    // through `FulfillmentWorkRepositoryPort`, which stays off the barrel.
    FULFILLMENT_WORKLIST_SERVICE_TOKEN,
    // Exported for `BenchApiModule` (#2418): the pack bench verifies a parcel
    // through this interface. The repository port stays off the barrel.
    // `ShippingApiModule` (pack-bench completion) imports this module for the same token, to
    // best-effort stamp a shipment's linked work object's `labelPrintedAt`.
    FULFILLMENT_VERIFICATION_SERVICE_TOKEN,
  ],
})
export class FulfillmentModule {}
