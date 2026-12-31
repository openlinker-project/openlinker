/**
 * Fulfillment Work Auto-Dispatch Handler (#3340, closing #2729)
 *
 * Handles `fulfillment.work.autoDispatch` — buy a shipping label the moment a
 * routed `FulfillmentWork` was ACCEPTED, on a connection that opted in
 * (`Connection.config.autoDispatch.enabled`). A packer should only print and
 * pack; before this, `ShipmentDispatchService.dispatch()` was reachable only
 * from two operator-gated HTTP routes, so every parcel reached the pack bench
 * unlabelled until somebody clicked Generate label.
 *
 * ## The composition lives HERE, not in `libs/core/src/fulfillment`
 *
 * That context is a registered zero-sibling-edge leaf (ADR-053): it may
 * import no `@openlinker/core/<sibling>` and inject no `orders` / `products`
 * service. Reading the order, reading the variants' weights and calling the
 * shipping seam are all cross-context reads, so — exactly like this job's
 * producer, `FulfillmentWorkDispatchHandler` — they are composed HERE, in the
 * host that already wires every one of them.
 *
 * ## Outcome contract (ADR-007)
 *
 * | Refusal reason | Outcome |
 * |---|---|
 * | `not-enabled` | `business_failure` — the config decided against this, retrying changes nothing |
 * | `already-has-label` | `ok` — a no-op, not a failure: the "buy at most once" guard |
 * | `no-weight` | `business_failure` — a variant carries no weight and no fallback is configured; deterministic until an operator acts |
 * | `no-dimensions` (#3651) | `business_failure` — the routed carrier declares it needs explicit L/W/H and the routing rule supplies none; deterministic until an operator sets a box on the rule |
 * | `no-template` | `business_failure` — the same for a carrier that needs a size template (a locker) and none is configured |
 * | `no-address` | `business_failure` — the recipient projection could not produce a deliverable address |
 * | `no-delivery-method` (`UndispatchableResolutionException`) | `business_failure` — the resolved processor cannot fulfil this delivery shape; a routing/config fact, not a timing one |
 * | `shipment-claimed-by-sibling-work` (`FulfillmentWorkDispatchConflictException`, #3340 follow-up) | `business_failure` — a split order's ALREADY-active shipment cannot be attributed to this work; a persisted-state fact, not a timing one |
 * | `work-not-eligible`, SETTLED state (order held / payment not cleared) | `business_failure` — the order's current state refuses dispatch; the state is durable, and blindly retrying re-crosses no boundary that would answer differently |
 * | `work-not-eligible`, TIMING state (work/order not found yet, snapshot not readable yet) | **throws** (retryable) — this is exactly the same race `FulfillmentWorkDispatchHandler.resolveShipTo` already tolerates |
 * | `carrier-refused` (`ShippingProviderRejectionException` carrying the carrier's own code, a 4xx incl. 401/403/408, or no code, #3987) | `business_failure` (`auto_dispatch_carrier_refused`) — the carrier answered and said no; the same order, connection and parcel get the same answer, so retrying only burns the ladder |
 * | adapter preflight failure (`ShippingProviderRejectionException` with a `preflight.*` code, #3987) | `business_failure` (`auto_dispatch_preflight_failed`) — parcel or recipient data the adapter needs is missing; deterministic until an operator supplies it |
 * | `outcome-unknown` (the adapter error says the write may have been applied, `isWriteOutcomeUnknown`), carrier WITHOUT a reference lookup | `business_failure` (`auto_dispatch_outcome_unknown`) — the label may exist, so it is not a refusal and is never re-posted |
 * | the same, carrier WITH a reference lookup (`ShipmentReferenceReconciler`) | **throws** (retryable) — the retry only ASKS the carrier for the label and adopts it, see below |
 * | `LabelPurchaseUnsettledException`: the lookup ran and confirmed no label | `business_failure` (`auto_dispatch_outcome_unknown`) — an empty answer is not proof, so nothing is bought |
 * | `LabelPurchaseUnsettledException`: the lookup itself failed | **throws** (retryable) until the last attempt, then `auto_dispatch_outcome_unknown` |
 * | transient carrier error (a rejection whose code core classifies `transient`: 5xx or 429), contended dispatch, any other adapter or infra failure | **throws** (retryable) — a carrier timeout or a transient outage is not something this handler can rule out fixing itself; the per-adapter `RetryClassifierPort` (if any) gets the final say via the ordinary retry ladder |
 *
 * ## A retry after an unknown outcome never buys
 *
 * `dispatch()` runs `unattended`, so an earlier purchase whose outcome is unknown
 * is only adopted through the carrier's reference lookup (#1917), never followed
 * by a new one. The error is rethrown WITHOUT its cause: the carrier's own retry
 * classifier marks an ambiguous write non-retryable, which is right for a retry
 * that would POST again and wrong for one that only looks.
 *
 * ## Telling the channel after the purchase (#4659)
 *
 * With the `on-parcel-closed` trigger the box is already closed when this job
 * runs, and the close told nobody because the label did not exist
 * (`awaiting-label`). So every `ok` answer routes the closed work once more, now
 * through its shipment. Best effort: the label is bought either way, and
 * `fulfillment.work.relaySweep` retries a relay that did not land.
 *
 * PII: nothing here logs the recipient projection or the order snapshot —
 * every log line names ids only, the `FulfillmentWorkDispatchHandler`
 * precedent.
 *
 * @module apps/worker/src/sync/handlers
 */
import { ConnectionsOfDifferentSalesSpacesError } from '@openlinker/core/sales-spaces';
import { Inject, Injectable } from '@nestjs/common';

import {
  FULFILLMENT_WORKLIST_SERVICE_TOKEN,
  FulfillmentWorkNotFoundError,
  type FulfillmentWorkView,
  type IFulfillmentWorklistService,
} from '@openlinker/core/fulfillment';
import {
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  FULFILLMENT_PROCESSOR_KIND,
  type IFulfillmentRoutingService,
} from '@openlinker/core/mappings';
import { readAutoDispatchConfig, type AutoDispatchConfig } from '@openlinker/core/identifier-mapping';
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
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import {
  FULFILLMENT_WORK_DISPATCH_ROUTER_SERVICE_TOKEN,
  FulfillmentWorkDispatchConflictException,
  LabelPurchaseUnsettledException,
  OrderNotDispatchableHeldException,
  OrderNotDispatchablePaymentStatusException,
  ShippingProviderRejectionException,
  SHIPMENT_DISPATCH_SERVICE_TOKEN,
  SHIPMENT_QUERY_SERVICE_TOKEN,
  UndispatchableResolutionException,
  checkAutoDispatchParcelRequirements,
  deriveRetryabilityClass,
  isParcelRequirementsReader,
  isShipmentReferenceReconciler,
  isWriteOutcomeUnknown,
  planAutoDispatchParcel,
  planAutoDispatchTarget,
  resolveCarrierMethod,
  type IFulfillmentWorkDispatchRouterService,
  type IShipmentDispatchService,
  type AutoDispatchParcelProfile,
  type DeliveryIntent,
  type IShipmentQueryService,
  type ShippingProviderManagerPort,
  type ShipmentDispatchInput,
} from '@openlinker/core/shipping';
import type {
  FulfillmentWorkAutoDispatchPayloadV1,
  SyncJob,
  SyncJobHandler,
  SyncJobHandlerResult,
} from '@openlinker/core/sync';
import { SyncJobExecutionError } from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

@Injectable()
export class FulfillmentWorkAutoDispatchHandler implements SyncJobHandler {
  private readonly logger = new Logger(FulfillmentWorkAutoDispatchHandler.name);

  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(FULFILLMENT_WORKLIST_SERVICE_TOKEN)
    private readonly worklist: IFulfillmentWorklistService,
    @Inject(SHIPMENT_QUERY_SERVICE_TOKEN)
    private readonly shipmentQuery: IShipmentQueryService,
    @Inject(SHIPMENT_DISPATCH_SERVICE_TOKEN)
    private readonly shipmentDispatch: IShipmentDispatchService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecords: IOrderRecordService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly products: IProductsService,
    @Inject(FULFILLMENT_ROUTING_SERVICE_TOKEN)
    private readonly routing: IFulfillmentRoutingService,
    @Inject(FULFILLMENT_WORK_DISPATCH_ROUTER_SERVICE_TOKEN)
    private readonly dispatchRouter: IFulfillmentWorkDispatchRouterService
  ) {}

  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    const payload = this.validatePayload(job);
    if (payload === null) {
      return { outcome: 'business_failure', outcomeReason: 'auto_dispatch_payload_invalid' };
    }

    // `not-enabled` — re-checked here even though the producer already gated
    // the enqueue on it, because the connection may have been reconfigured in
    // the window between that enqueue and this job actually running.
    const autoDispatch = await this.resolveAutoDispatchConfig(job);
    if (!autoDispatch.enabled) {
      this.logger.log(
        `fulfillment.work.autoDispatch refused (not-enabled): workId=${payload.workId} ` +
          `connectionId=${job.connectionId}`
      );
      return { outcome: 'business_failure', outcomeReason: 'auto_dispatch_not_enabled' };
    }

    // `already-has-label` — buy at most once. Not a failure: the "buy at most
    // once" guard from #2402's `shipments.fulfillmentWorkId` link, re-read
    // rather than relied on from memory because this job may run long after
    // (or concurrently with) whatever else touched this work.
    if (await this.hasExistingLabel(payload.workId)) {
      this.logger.log(
        `fulfillment.work.autoDispatch: work ${payload.workId} already has a label ` +
          `(already-has-label) - skipping`
      );
      await this.tellChannelOfClosedParcel(payload.workId, autoDispatch);
      return { outcome: 'ok' };
    }

    const work = await this.loadWork(job, payload.workId);

    // Read before the parcel: the routing rule (keyed on the order's source
    // connection + delivery method) can carry a parcel profile (#3651).
    const record = await this.orderRecords.getOrderRecord(payload.orderId);
    if (record === null) {
      // Timing state — the same race `FulfillmentWorkDispatchHandler` tolerates.
      throw this.retryable(job, `order record not found: orderId=${payload.orderId}`);
    }
    const resolution = await this.routing.resolve({
      sourceConnectionId: record.sourceConnectionId,
      sourceDeliveryMethodId: record.sourceDeliveryMethodId,
      deliveryKind: record.deliveryKind,
    });

    // `no-weight` — the weight decides what the carrier charges, so a mixed
    // known/unknown parcel refuses rather than guessing.
    const parcel = await this.resolveParcel(work, autoDispatch, resolution.parcelProfile);
    if (parcel === null) {
      this.logger.warn(
        `fulfillment.work.autoDispatch refused (no-weight): workId=${payload.workId} ` +
          `connectionId=${job.connectionId}`
      );
      return { outcome: 'business_failure', outcomeReason: 'auto_dispatch_no_weight' };
    }

    let order;
    try {
      // `requireBuyer: false` — see the identical note in
      // `FulfillmentWorkDispatchHandler.resolveShipTo`: the buyer-profile gate
      // is invoicing's contract, not a shipping label's. Under
      // `OL_STORE_PII=false` a redacted address is still rehydrated verbatim
      // (redaction placeholders included), and `resolveAutoDispatchRecipient`
      // is what refuses it (`no-address`) rather than a thrown exception here.
      order = orderFromReadySnapshot(record, { requireBuyer: false });
    } catch (error) {
      if (error instanceof OrderSnapshotUnavailableError) {
        throw this.retryable(
          job,
          `order snapshot is not readable yet: orderId=${payload.orderId}`,
          error
        );
      }
      throw error;
    }

    // `no-delivery-method` for a courier order the recipient projection
    // cannot deliver to lives one level down, inside
    // `resolveAutoDispatchRecipient` (reported as `no-address` — a missing
    // street/city/postcode/country is a recipient defect, not a routing
    // one). This resolves only WHICH shape (locker vs courier) to attempt.
    // The decision itself is `planAutoDispatchTarget` (#2729), shared with the
    // bench label route and the settings preview.
    const target = planAutoDispatchTarget(order);

    // `no-address`
    if (target.kind === 'refused') {
      this.logger.warn(
        `fulfillment.work.autoDispatch refused (no-address): workId=${payload.workId} ` +
          `orderId=${payload.orderId}`
      );
      return { outcome: 'business_failure', outcomeReason: 'auto_dispatch_no_address' };
    }
    const { deliveryIntent, recipient, paczkomatId } = target;

    // `no-dimensions` / `no-template` (#3651) - the routed carrier declares it
    // needs an explicit box or a size template and none is configured. Refused
    // before the carrier is called instead of surfacing later as a carrier
    // preflight rejection.
    const carrier = await this.resolveCarrier(job, resolution);
    const missing = this.findMissingRequirement(carrier, deliveryIntent, parcel);
    if (missing !== null) {
      this.logger.warn(
        `fulfillment.work.autoDispatch refused (${missing}): workId=${payload.workId} ` +
          `orderId=${payload.orderId} connectionId=${job.connectionId}`
      );
      return {
        outcome: 'business_failure',
        outcomeReason:
          missing === 'no-template' ? 'auto_dispatch_no_template' : 'auto_dispatch_no_dimensions',
      };
    }

    const input: ShipmentDispatchInput = {
      sourceConnectionId: record.sourceConnectionId,
      sourceDeliveryMethodId: record.sourceDeliveryMethodId,
      deliveryIntent,
      paczkomatId,
      orderId: payload.orderId,
      recipient,
      parcel,
      // #3340 follow-up: this handler is one of TWO jobs a split order can
      // enqueue (one per FulfillmentWork), and `dispatch()` resolves an
      // "already active" shipment by ORDER alone. Naming the work here is
      // what lets the seam tell "this is my own label" apart from "a sibling
      // work already has a label and this is not it" — see
      // `FulfillmentWorkDispatchConflictException`.
      fulfillmentWorkId: payload.workId,
      unattended: true,
    };

    try {
      const result = await this.shipmentDispatch.dispatch(input);
      if (result.kind === 'dispatched') {
        this.logger.log(
          `fulfillment.work.autoDispatch: bought a label for work ${payload.workId} ` +
            `(shipment ${result.shipment.id})`
        );
      } else {
        this.logger.log(
          `fulfillment.work.autoDispatch: work ${payload.workId} resolves to an ` +
            `OMP-fulfilled processor - no label to buy`
        );
      }
    } catch (error) {
      if (
        error instanceof OrderNotDispatchablePaymentStatusException ||
        error instanceof OrderNotDispatchableHeldException
      ) {
        // `work-not-eligible`, a SETTLED state. Terminal: the order's current
        // state refuses dispatch and nothing about it changes on a blind
        // retry — an operator can still dispatch it by hand once the payment
        // clears or the hold is released.
        this.logger.warn(
          `fulfillment.work.autoDispatch refused (work-not-eligible): workId=${payload.workId} ` +
            `orderId=${payload.orderId} reason=${error.message}`
        );
        return { outcome: 'business_failure', outcomeReason: 'auto_dispatch_work_not_eligible' };
      }
      if (
        error instanceof UndispatchableResolutionException ||
        // The rule names a carrier of another sales space (ADR-093); time does not change that.
        error instanceof ConnectionsOfDifferentSalesSpacesError
      ) {
        // `no-delivery-method` — a routing/config fact (the resolved
        // processor cannot fulfil this delivery shape at all), not a timing
        // one, so it is terminal too.
        this.logger.warn(
          `fulfillment.work.autoDispatch refused (no-delivery-method): workId=${payload.workId} ` +
            `orderId=${payload.orderId} reason=${error.message}`
        );
        return { outcome: 'business_failure', outcomeReason: 'auto_dispatch_no_delivery_method' };
      }
      if (error instanceof FulfillmentWorkDispatchConflictException) {
        // #3340 follow-up: the order has more than one live work and the
        // already-active shipment `dispatch()` found cannot be attributed to
        // THIS one. Terminal — the ambiguity is a persisted-state fact about
        // the order (#2727 is the line-grain fix), and a blind retry cannot
        // resolve it; an operator dispatches this work's own label by hand.
        this.logger.warn(
          'fulfillment.work.autoDispatch refused ' +
            `(shipment-claimed-by-sibling-work): workId=${payload.workId} ` +
            `orderId=${payload.orderId} reason=${error.message}`
        );
        return {
          outcome: 'business_failure',
          outcomeReason: 'auto_dispatch_shipment_claimed_by_sibling_work',
        };
      }
      // The retry decision is core's `deriveRetryabilityClass`, the same
      // classifier the shipments UI badge uses, so the Jobs list and the
      // shipment row cannot disagree about one providerCode. Only `transient`
      // (5xx / 429) retries. `unknown` (a null code, `shipx.*`, `api.http-unknown`)
      // is terminal on purpose: adapters already route real 5xx/429 to
      // RetryableHttpError, so a rejection that reaches here without a
      // transient code is a deterministic answer. `auth` (401/403) is terminal
      // too: the connection needs re-auth, retrying cannot fix it. `command.*`
      // codes (success-without-shipment-id, empty-label) are labelled
      // 'carrier refused' although the carrier did not refuse; terminal is
      // right (a re-POST could mint a second label), a separate reason can
      // come later.
      if (
        error instanceof ShippingProviderRejectionException &&
        deriveRetryabilityClass(error.providerCode) !== 'transient'
      ) {
        // #3987: the carrier answered (or the adapter refused before calling
        // it) and nothing about the same input changes the answer. Terminal,
        // with a reason the Jobs surface can show. A transient rejection (an
        // upstream 5xx / 429 wrapped by the adapter) falls through.
        const preflight = error.providerCode?.startsWith('preflight.') === true;
        this.logger.warn(
          `fulfillment.work.autoDispatch refused (${preflight ? 'preflight-failed' : 'carrier-refused'}): ` +
            `workId=${payload.workId} orderId=${payload.orderId} ` +
            `provider=${error.providerName} code=${error.providerCode ?? 'none'}`
        );
        return {
          outcome: 'business_failure',
          outcomeReason: preflight
            ? 'auto_dispatch_preflight_failed'
            : 'auto_dispatch_carrier_refused',
        };
      }
      if (isWriteOutcomeUnknown(error)) {
        this.logger.warn(
          `fulfillment.work.autoDispatch: label outcome unknown (outcome-unknown): ` +
            `workId=${payload.workId} orderId=${payload.orderId}: ` +
            `${error instanceof Error ? error.message : String(error)}`
        );
        const canAskAgain =
          error instanceof LabelPurchaseUnsettledException
            ? error.lookupFailed
            : carrier !== null && isShipmentReferenceReconciler(carrier);
        if (canAskAgain && job.attempts + 1 < job.maxAttempts) {
          throw this.retryable(
            job,
            `label outcome unknown, the next attempt asks the carrier for it: workId=${payload.workId}`,
            error instanceof LabelPurchaseUnsettledException ? error.lookupError : undefined
          );
        }
        return { outcome: 'business_failure', outcomeReason: 'auto_dispatch_outcome_unknown' };
      }
      // Every other adapter/infra failure (a transient rejection, a
      // `ShipmentDispatchContendedException`, a network timeout): none of these
      // is something this handler can rule out fixing on retry, so it
      // re-enters the ordinary retry ladder rather than being swallowed here.
      this.logger.warn(
        `fulfillment.work.autoDispatch (transient failure, retrying): workId=${payload.workId} ` +
          `orderId=${payload.orderId}: ${error instanceof Error ? error.message : String(error)}`
      );
      throw new SyncJobExecutionError(
        `fulfillment.work.autoDispatch: carrier dispatch failed for workId=${payload.workId}`,
        job.id,
        job.jobType,
        job.connectionId,
        error instanceof Error ? error : undefined
      );
    }
    await this.tellChannelOfClosedParcel(payload.workId, autoDispatch);
    return { outcome: 'ok' };
  }

  /** Route a box that closed before this job answered (#4659). Never throws. */
  private async tellChannelOfClosedParcel(
    workId: string,
    autoDispatch: AutoDispatchConfig
  ): Promise<void> {
    if (autoDispatch.trigger !== 'on-parcel-closed') return;
    try {
      // Read after the purchase: a box reopened meanwhile has not shipped, and one
      // that closes later finds the shipment itself.
      const work = await this.worklist.get(workId);
      if (work.parcelClosedAt === null) return;
      const outcome = await this.dispatchRouter.routeDispatch(workId);
      this.logger.log(
        `fulfillment.work.autoDispatch: routed closed work ${workId} to its channel ` +
          `(${outcome.status})`
      );
    } catch (error) {
      this.logger.warn(
        `fulfillment.work.autoDispatch: could not tell the channel that work ${workId} shipped; ` +
          `fulfillment.work.relaySweep will retry it: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  private async resolveAutoDispatchConfig(job: SyncJob): Promise<AutoDispatchConfig> {
    try {
      const { connection } = await this.integrations.getAdapter(job.connectionId);
      return readAutoDispatchConfig(connection.config);
    } catch (error) {
      // A disabled connection or a credential failure — transient, an
      // operator re-enabling it makes the same job succeed unchanged.
      throw new SyncJobExecutionError(
        `fulfillment.work.autoDispatch could not resolve the connection: connectionId=${job.connectionId}`,
        job.id,
        job.jobType,
        job.connectionId,
        error instanceof Error ? error : undefined
      );
    }
  }

  /**
   * `already-has-label` — a shipment already carries this work's link AND a
   * `providerShipmentId`. A row that exists but never got as far as a
   * provider id (e.g. a prior FAILED attempt) is not a label, so it does not
   * count here; `ShipmentDispatchService.dispatch()` reuses/retries such a
   * row on its own.
   */
  private async hasExistingLabel(workId: string): Promise<boolean> {
    const byWork = await this.shipmentQuery.findByFulfillmentWorkIds([workId], 'outbound');
    const shipments = byWork.get(workId) ?? [];
    return shipments.some((shipment) => shipment.providerShipmentId !== null);
  }

  private async loadWork(job: SyncJob, workId: string): Promise<FulfillmentWorkView> {
    try {
      return await this.worklist.get(workId);
    } catch (error) {
      if (error instanceof FulfillmentWorkNotFoundError) {
        // Timing state: the accept that triggered this job is durable, so a
        // work genuinely missing here is a read racing the write, not a
        // permanent condition.
        throw this.retryable(job, `work not found: workId=${workId}`, error);
      }
      throw error;
    }
  }

  /** `null` for an OMP-fulfilled resolution, which buys no label here. */
  private async resolveCarrier(
    job: SyncJob,
    resolution: Awaited<ReturnType<IFulfillmentRoutingService['resolve']>>
  ): Promise<ShippingProviderManagerPort | null> {
    if (
      resolution.processorKind === FULFILLMENT_PROCESSOR_KIND.OmpFulfilled ||
      resolution.processorConnectionId === null
    ) {
      return null;
    }
    try {
      return await this.integrations.getCapabilityAdapter<ShippingProviderManagerPort>(
        resolution.processorConnectionId,
        'ShippingProviderManager'
      );
    } catch (error) {
      // Transient (disabled connection, credential failure), like the config read.
      throw this.retryable(
        job,
        `could not resolve the shipping provider: connectionId=${resolution.processorConnectionId}`,
        error instanceof Error ? error : undefined
      );
    }
  }

  private findMissingRequirement(
    adapter: ShippingProviderManagerPort | null,
    deliveryIntent: DeliveryIntent,
    parcel: NonNullable<ShipmentDispatchInput['parcel']>
  ): 'no-dimensions' | 'no-template' | null {
    if (adapter === null || !isParcelRequirementsReader(adapter)) {
      return null;
    }
    const method = resolveCarrierMethod(deliveryIntent, adapter.getSupportedMethods());
    // No resolvable method is `no-delivery-method`, decided by dispatch().
    if (method === null) {
      return null;
    }
    return checkAutoDispatchParcelRequirements(parcel, adapter.getParcelRequirements(method));
  }

  private async resolveParcel(
    work: FulfillmentWorkView,
    autoDispatch: AutoDispatchConfig,
    parcelProfile: AutoDispatchParcelProfile | null
  ): Promise<ShipmentDispatchInput['parcel'] | null> {
    const variantIds = Array.from(new Set(work.lines.map((line) => line.productVariantId)));
    const variants = variantIds.length === 0 ? [] : await this.products.getVariantsByIds(variantIds);
    const weightByVariantId = new Map(variants.map((variant) => [variant.id, variant.weightGrams]));

    return planAutoDispatchParcel({
      lines: work.lines,
      variantWeightGrams: weightByVariantId,
      parcelProfile,
      config: autoDispatch,
    });
  }

  private retryable(job: SyncJob, message: string, cause?: Error): SyncJobExecutionError {
    return new SyncJobExecutionError(
      `fulfillment.work.autoDispatch: ${message}`,
      job.id,
      job.jobType,
      job.connectionId,
      cause
    );
  }

  private validatePayload(job: SyncJob): FulfillmentWorkAutoDispatchPayloadV1 | null {
    const payload = job.payload as Partial<FulfillmentWorkAutoDispatchPayloadV1> | undefined;
    const workId = payload?.workId;
    const orderId = payload?.orderId;

    if (
      typeof workId !== 'string' ||
      workId.length === 0 ||
      typeof orderId !== 'string' ||
      orderId.length === 0
    ) {
      // Terminal: a malformed payload throws identically on every attempt.
      this.logger.warn(
        `fulfillment.work.autoDispatch received a malformed payload: jobId=${job.id} ` +
          `connectionId=${job.connectionId}`
      );
      return null;
    }

    return { schemaVersion: 1, workId, orderId };
  }
}
