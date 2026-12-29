/**
 * Fulfillment Work Dispatch Handler (#2399, `W3a-10`, ADR-054, DESIGN §5.4)
 *
 * Handles `fulfillment.work.dispatch` — offer a routed `FulfillmentWork` to its
 * assigned holder under a retry-stable idempotency key.
 *
 * ## This handler exists BECAUSE core may not resolve the adapter
 *
 * `fulfillment` is a registered zero-sibling-edge leaf, so
 * `FulfillmentHandshakeService` may not inject `IIntegrationsService` (a VALUE
 * import from a sibling context) nor any `orders` service (ADR-053's
 * no-injection invariant). Both therefore resolve HERE, in the host that already
 * composes them, and cross into core as arguments. That is ADR-053's own rule —
 * "order data enters as arguments" — applied to a second kind of dependency, not
 * a way around it.
 *
 * The consequence is that this handler assembles the dispatch: work → holder →
 * executor → order → ship-to. #2406/#2410's operator actions will need the same
 * chain in `apps/api`; the intended landing spot for the second caller is a
 * shared host-side helper rather than a copy of this method.
 *
 * ## Outcome contract (ADR-007)
 *
 * | Result | Outcome |
 * |---|---|
 * | holder accepted | `ok` |
 * | holder REJECTED | `business_failure` — a deterministic business answer; retrying burns the ladder to no effect and the refusal is already durable |
 * | no-op (already accepted, terminal, or an attempt this job was not enqueued for) | `ok` |
 * | work has no holder | **throws** (retryable) — see below |
 * | executor capability unresolvable | **throws** (retryable) — a disabled connection or a credential failure is transient |
 *
 * **Unassigned work throws rather than terminating**, and that asymmetry is
 * deliberate. `business_failure` is terminal, and this slice does not own the
 * enqueue: if #2395's router enqueues before `assignHolder` commits, or from a
 * different transaction, a terminal answer would dead-end permanently on work
 * that becomes assignable a moment later. The retry ladder absorbs that race.
 *
 * PII: the ship-to projection is `RoutingShipTo`, ADR-062's allowlist — country,
 * postcode, city, or a hash under `OL_STORE_PII=false`. A holder that ships the
 * parcel itself also gets the delivery address (`buildFulfillmentDeliveryAddress`,
 * ADR-062 § Amendment (#4185)), only while buyer data is stored. Failure logs
 * name ids only, never the projection or the address.
 *
 * @module apps/worker/src/sync/handlers
 */
import { Inject, Injectable } from '@nestjs/common';

import {
  FULFILLMENT_DISPATCH_TIMEOUT_SERVICE_TOKEN,
  FULFILLMENT_HANDSHAKE_SERVICE_TOKEN,
  FulfillmentWorkUnassignedError,
  buildAutoDispatchDedupeKey,
  buildFulfillmentDeliveryAddress,
  buildRoutingShipTo,
  type FulfillmentDeliveryAddress,
  resolveFulfillmentDispatchTimeoutMs,
  type FulfillmentExecutorPort,
  type IFulfillmentDispatchTimeoutService,
  type IFulfillmentHandshakeService,
  type RoutingShipTo,
} from '@openlinker/core/fulfillment';
import {
  INTEGRATIONS_SERVICE_TOKEN,
  type IIntegrationsService,
} from '@openlinker/core/integrations';
import {
  ORDER_RECORD_SERVICE_TOKEN,
  OrderSnapshotUnavailableError,
  orderFromReadySnapshot,
  type IOrderRecordService,
} from '@openlinker/core/orders';
import {
  isPresentButInvalidAutoDispatchTrigger,
  readAutoDispatchConfig,
} from '@openlinker/core/identifier-mapping';
import type {
  FulfillmentWorkDispatchPayloadV1,
  SyncJob,
  SyncJobHandler,
  SyncJobHandlerResult,
} from '@openlinker/core/sync';
import { JOB_ENQUEUE_TOKEN, SyncJobExecutionError, type JobEnqueuePort } from '@openlinker/core/sync';
import { getEnv, getEnvBoolean } from '@openlinker/shared/config';
import { Logger } from '@openlinker/shared/logging';

@Injectable()
export class FulfillmentWorkDispatchHandler implements SyncJobHandler {
  private readonly logger = new Logger(FulfillmentWorkDispatchHandler.name);

  constructor(
    @Inject(FULFILLMENT_HANDSHAKE_SERVICE_TOKEN)
    private readonly handshake: IFulfillmentHandshakeService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecords: IOrderRecordService,
    @Inject(FULFILLMENT_DISPATCH_TIMEOUT_SERVICE_TOKEN)
    private readonly timeouts: IFulfillmentDispatchTimeoutService,
    @Inject(JOB_ENQUEUE_TOKEN)
    private readonly jobEnqueue: JobEnqueuePort
  ) {}

  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    const payload = this.validatePayload(job);
    if (payload === null) return { outcome: 'business_failure' };

    const { shipTo, deliveryAddress } = await this.resolveDestination(job, payload);
    const executor = await this.resolveExecutor(job);

    try {
      const result = await this.handshake.dispatch({
        workId: payload.workId,
        expectedAssignmentAttempt: payload.expectedAssignmentAttempt,
        shipTo,
        deliveryAddress,
        executor,
      });

      // #2712: re-answer A3-X for the order from ALL its work objects, whatever
      // the outcome was. An ACCEPTANCE is what CLEARS a state the timeout sweep
      // raised, and a holder's own REJECTION raises the same state — A3-X reads
      // "every candidate rejected or timed out", so both causes are one
      // operator-facing fact. Without this the flag would be sticky, which
      // #2100's level-triggered rule forbids.
      await this.refreshAcceptanceAttention(payload.orderId);

      if (result.outcome === 'rejected') {
        this.logger.warn(
          `fulfillment.work.dispatch rejected: workId=${payload.workId} ` +
            `connectionId=${job.connectionId} reason=${result.rejectionReason ?? 'unknown'} ` +
            `blocking=${String(result.blocking)}`
        );
        // Terminal: the holder gave a deterministic business answer and it is
        // already recorded durably. Re-asking would re-cross the executor
        // boundary to be told the same thing.
        return { outcome: 'business_failure' };
      }

      // #3340, closing #2729. ONLY on a genuine fresh `accepted` — never on
      // `no-op` (a resumed/retried job re-observing an already-accepted work)
      // or a cancellation outcome, both of which would re-enqueue the same
      // label purchase for a work this trigger has already fired for once.
      if (result.outcome === 'accepted') {
        await this.maybeEnqueueAutoDispatch(job, payload);
      }

      return { outcome: 'ok' };
    } catch (error) {
      if (error instanceof FulfillmentWorkUnassignedError) {
        // Retryable by design — see this file's header.
        throw new SyncJobExecutionError(
          `fulfillment.work.dispatch has no holder yet: workId=${payload.workId}`,
          job.id,
          job.jobType,
          job.connectionId,
          error
        );
      }
      throw error;
    }
  }

  /**
   * Enqueue `fulfillment.work.autoDispatch` when — and only when — the
   * accepting holder's own connection opted in (#3340, closing #2729).
   *
   * Gated HERE, before enqueue, rather than inside the auto-dispatch handler
   * itself: the feature is off by default, so gating post-enqueue would put a
   * job on the queue for every ordinary acceptance on every install that has
   * never touched this setting — the `AutoIssueTriggerService` precedent
   * (invoicing's own trigger decides BEFORE enqueue, never after). The
   * auto-dispatch handler still re-checks the same config at execution time
   * (`not-enabled`), because the connection may be reconfigured between this
   * enqueue and the job actually running.
   *
   * BEST-EFFORT and never allowed to fail the handshake: the work is already
   * durably accepted and packable by the time this runs, so a failure to
   * enqueue the label purchase must cost the operator nothing worse than a
   * manual Generate-label click.
   */
  private async maybeEnqueueAutoDispatch(
    job: SyncJob,
    payload: FulfillmentWorkDispatchPayloadV1
  ): Promise<void> {
    try {
      const { connection } = await this.integrations.getAdapter(job.connectionId);
      const autoDispatch = readAutoDispatchConfig(connection.config);
      if (!autoDispatch.enabled) {
        return;
      }
      if (isPresentButInvalidAutoDispatchTrigger(connection.config)) {
        this.logger.warn(
          `autoDispatch.trigger on connection ${job.connectionId} is not a recognised value; ` +
            `reading it as '${autoDispatch.trigger}'`
        );
      }
      // #2729 (D1): the label is bought at acceptance only for `on-accept`. An
      // `on-parcel-closed` connection buys it when the box closes instead
      // (`FulfillmentParcelClosureNotifierService`, or `OrderIngestionService`
      // for a box an imported change closed), so enqueueing here as well would
      // be a second producer for the same work. Every producer uses the same
      // idempotency key, which is the second line of defence.
      if (autoDispatch.trigger !== 'on-accept') {
        return;
      }

      await this.jobEnqueue.enqueueJob({
        jobType: 'fulfillment.work.autoDispatch',
        // The SAME executor connection `fulfillment.work.dispatch` itself
        // runs under — never a synthetic id (#2609).
        connectionId: job.connectionId,
        payload: {
          schemaVersion: 1,
          workId: payload.workId,
          orderId: payload.orderId,
        },
        // Global per-work uniqueness: this trigger fires at most once per
        // work (guarded by the `accepted`-only branch above), and a stable
        // key makes a duplicate enqueue attempt (a retried handshake outcome
        // read, a redelivered event) a safe no-op rather than a second label.
        idempotencyKey: buildAutoDispatchDedupeKey(payload.workId),
      });
    } catch (error) {
      this.logger.warn(
        `Could not enqueue fulfillment.work.autoDispatch for work ${payload.workId} ` +
          `(connectionId=${job.connectionId}): ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Recompute and persist the order's A3-X (`fulfillment-unaccepted`) state.
   *
   * BEST-EFFORT, and never allowed to change the job's outcome: the handshake
   * answer is already durable by the time this runs, so failing the job here
   * would re-cross the executor boundary (or, on the rejected arm, convert a
   * correct terminal `business_failure` into a retry) purely because a display
   * fact could not be written. The next dispatch or the hourly timeout sweep
   * recomputes the same verdict, which is what level-triggering buys.
   *
   * The verdict itself is computed in CORE, from every work object on the
   * order — this handler only writes it, because `libs/core/src/fulfillment` is
   * a zero-sibling-edge leaf that may not reach an `orders` service (ADR-053).
   */
  private async refreshAcceptanceAttention(orderId: string): Promise<void> {
    try {
      // #3476 — the stalled-`unsubmitted` arm must be on here too: this write
      // replaces the order's whole acceptance entry, so leaving it off would let
      // one work's acceptance clear the flag a stuck sibling raised. The cutoff
      // comes from the same resolution path the timeout sweep uses.
      const timeoutMs = resolveFulfillmentDispatchTimeoutMs(
        getEnv('OL_FULFILLMENT_DISPATCH_TIMEOUT_MS', '')
      );
      const outcome = await this.timeouts.recomputeAcceptanceAttention(orderId, {
        stalledUnsubmittedBefore: new Date(Date.now() - timeoutMs),
      });
      await this.orderRecords.markOmsAttention(orderId, 'acceptance', outcome);
    } catch (error) {
      this.logger.error(
        `Could not refresh the acceptance attention state for order ${orderId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  /**
   * The ship-to projection.
   *
   * `payload.orderId` is used ONLY to load the order for this projection — it is
   * never the authority on which order the work belongs to. The request the
   * executor receives carries `work.orderId`, read from the row inside the
   * handshake service, so a stale or wrong payload value cannot mislabel the
   * dispatch; at worst it produces the wrong ship-to, which the guard below
   * turns into a retryable failure rather than a silent mis-ship.
   */
  private async resolveDestination(
    job: SyncJob,
    payload: FulfillmentWorkDispatchPayloadV1
  ): Promise<{ shipTo: RoutingShipTo; deliveryAddress: FulfillmentDeliveryAddress | null }> {
    const record = await this.orderRecords.getOrderRecord(payload.orderId);
    if (record === null) {
      throw this.retryable(job, `order record not found: orderId=${payload.orderId}`);
    }

    let shippingAddress;
    try {
      // `requireBuyer: false` is deliberate and load-bearing. The default
      // (`true`) refuses a snapshot whose BUYER IDENTITY is redacted, which is
      // the invoicing contract — a fiscal document must name a buyer. A ship-to
      // projection names nobody: `RoutingShipTo` carries country, postcode and
      // city, and `ROUTING_SHIP_TO_FORBIDDEN_KEYS` bans every identity field.
      // Leaving the default on would make routing impossible on exactly the
      // hash-only deployments ADR-062's degraded arm exists to serve.
      shippingAddress = orderFromReadySnapshot(record, { requireBuyer: false }).shippingAddress;
    } catch (error) {
      if (error instanceof OrderSnapshotUnavailableError) {
        // An `awaiting_mapping` record is a TIMING state, not a verdict — the
        // snapshot holds a raw incoming order and becomes readable once
        // resolution lands. Retryable for the same reason unassigned work is.
        throw this.retryable(
          job,
          `order snapshot is not readable yet: orderId=${payload.orderId}`,
          error
        );
      }
      throw error;
    }

    if (shippingAddress === undefined) {
      // Refusing to send is the safe direction. An executor handed no
      // destination would either reject the request or — worse — accept it and
      // ship to somewhere decided by its own defaults.
      throw this.retryable(
        job,
        `order carries no shipping address: orderId=${payload.orderId} workId=${payload.workId}`
      );
    }

    // `getEnvBoolean`, NOT `getPiiConfig()`: see the comment on `storePii` below.
    const storePii = getEnvBoolean('OL_STORE_PII', true);
    const shipTo = buildRoutingShipTo(
      {
        countryIso2: shippingAddress.country,
        postalCode: shippingAddress.postalCode,
        city: shippingAddress.city,
        // Honestly `null`, not fabricated. The hash the degraded arm wants is
        // `customer_address_projections.addressHash`, and NO read surface
        // exposes it today — `routing-ship-to.types.ts` says so and names #2395
        // as the slice that must add one. Hashing the snapshot's address here
        // instead would be worse than `null`: under `OL_STORE_PII=false` that
        // address has already been through `redactAddress`, so it yields ONE
        // hash per country shared by every order in the install — a plausible
        // 64-hex string that groups everything and preserves nothing.
        addressHash: null,
      },
      {
        // `getEnvBoolean`, NOT `getPiiConfig()`. The latter throws
        // `PiiConfigurationError` when `OL_PII_HASH_SALT` is unset REGARDLESS of
        // the flag's value, so reading the flag through it would break dispatch
        // on every ordinary deployment that never enabled hash-only mode.
        // `routing-ship-to.types.ts` states this requirement explicitly; the
        // precedent with its own rationale is `order-ingestion.service.ts`.
        storePii,
      }
    );
    return { shipTo, deliveryAddress: buildFulfillmentDeliveryAddress(shippingAddress, { storePii }) };
  }

  /**
   * A retryable failure that names ids only — never the ship-to projection.
   */
  private retryable(job: SyncJob, message: string, cause?: Error): SyncJobExecutionError {
    return new SyncJobExecutionError(
      `fulfillment.work.dispatch: ${message}`,
      job.id,
      job.jobType,
      job.connectionId,
      cause
    );
  }

  private async resolveExecutor(job: SyncJob): Promise<FulfillmentExecutorPort> {
    try {
      return await this.integrations.getCapabilityAdapter<FulfillmentExecutorPort>(
        job.connectionId,
        'FulfillmentExecutor'
      );
    } catch (error) {
      // A disabled connection, a missing capability or a credential failure.
      // Retryable: none of them is a statement about the WORK, and an operator
      // re-enabling the connection makes the same job succeed unchanged.
      throw new SyncJobExecutionError(
        `fulfillment.work.dispatch could not resolve a FulfillmentExecutor: connectionId=${job.connectionId}`,
        job.id,
        job.jobType,
        job.connectionId,
        error instanceof Error ? error : undefined
      );
    }
  }

  private validatePayload(job: SyncJob): FulfillmentWorkDispatchPayloadV1 | null {
    const payload = job.payload as Partial<FulfillmentWorkDispatchPayloadV1> | undefined;
    const workId = payload?.workId;
    const orderId = (payload as { orderId?: unknown } | undefined)?.orderId;
    const attempt = payload?.expectedAssignmentAttempt;

    const attemptValid =
      attempt === null ||
      attempt === undefined ||
      (typeof attempt === 'number' && Number.isInteger(attempt) && attempt >= 0);

    if (
      typeof workId !== 'string' ||
      workId.length === 0 ||
      typeof orderId !== 'string' ||
      orderId.length === 0 ||
      !attemptValid
    ) {
      // Terminal: a malformed payload throws identically on every attempt.
      this.logger.warn(
        `fulfillment.work.dispatch received a malformed payload: jobId=${job.id} connectionId=${job.connectionId}`
      );
      return null;
    }

    return {
      workId,
      orderId,
      expectedAssignmentAttempt: attempt ?? null,
    } as FulfillmentWorkDispatchPayloadV1;
  }
}
