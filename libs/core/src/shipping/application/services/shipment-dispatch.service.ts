/**
 * Shipment Dispatch Service
 *
 * Converges fulfillment dispatch onto the #832 routing model (#835): resolves
 * the processor for an order, and for a label-generating processor kind
 * (`ol_managed_carrier` / `source_brokered`) creates a `Shipment` and calls
 * `generateLabel` on the resolved connection's `ShippingProviderManagerPort`.
 *
 * This is the single dispatch entry point — it owns the `resolve()` call, so
 * there is no parallel routing mechanism by construction. It is unwired in
 * #835 (no trigger); the manual/auto call-site is #769/#771, exactly as #832
 * shipped `resolve()` without a live caller.
 *
 * `ol_managed_carrier` and `source_brokered` share one path: both implement
 * `ShippingProviderManagerPort` and the source-vs-distinct-connection topology
 * is enforced at rule-creation (#832 `assertCompatible`), not here. So #833's
 * Allegro Delivery adapter dispatches through this same code with zero changes
 * the day it declares the capability.
 *
 * @module libs/core/src/shipping/application/services
 * @implements {IShipmentDispatchService}
 */

import { SALES_SPACE_SCOPE_SERVICE_TOKEN, ISalesSpaceScopeService } from '@openlinker/core/sales-spaces';
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import {
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  type IFulfillmentRoutingService,
  FULFILLMENT_PROCESSOR_KIND,
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
} from '@openlinker/core/mappings';
import {
  type IOrderRecordService,
  type PaymentStatus,
  type CodToCollect,
  type OrderRecord,
  PAYMENT_STATUS,
  ORDER_RECORD_SERVICE_TOKEN,
  type IOrderHoldService,
  ORDER_HOLD_SERVICE_TOKEN,
} from '@openlinker/core/orders';
import {
  type SyncJobQueuePort,
  type SyncLockPort,
  SYNC_JOB_QUEUE_TOKEN,
  SYNC_LOCK_TOKEN,
} from '@openlinker/core/sync';

import type { IShipmentDispatchService } from '../interfaces/shipment-dispatch.service.interface';
import { IOrderFulfillmentProjectionService } from '../interfaces/order-fulfillment-projection.service.interface';
import type {
  AdditionalLabelRequest,
  ShipmentDispatchInput,
  ShipmentDispatchResult,
} from '../types/shipment-dispatch.types';
import type { Shipment } from '../../domain/entities/shipment.entity';
import {
  resolveCarrierMethod,
  deriveIntentFromLegacyMethod,
} from '../../domain/delivery-intent-resolution';
import { UndispatchableResolutionException } from '../../domain/exceptions/undispatchable-resolution.exception';
import { OrderNotDispatchablePaymentStatusException } from '../../domain/exceptions/order-not-dispatchable-payment-status.exception';
import { OrderNotDispatchableHeldException } from '../../domain/exceptions/order-not-dispatchable-held.exception';
import { FulfillmentWorkDispatchConflictException } from '../../domain/exceptions/fulfillment-work-dispatch-conflict.exception';
import { LabelPurchaseUnsettledException } from '../../domain/exceptions/label-purchase-unsettled.exception';
import { ShippingProviderRejectionException } from '../../domain/exceptions/shipping-provider-rejection.exception';
import { ShipmentDispatchContendedException } from '../../domain/exceptions/shipment-dispatch-contended.exception';
import { AdditionalLabelRefusedException } from '../../domain/exceptions/additional-label-refused.exception';
import { ReplacementCancelFailedException } from '../../domain/exceptions/replacement-cancel-failed.exception';
import { ShipmentCancellationNotSupportedException } from '../../domain/exceptions/shipment-cancellation-not-supported.exception';
import { isShipmentCanceller } from '../../domain/ports/capabilities/shipment-canceller.capability';
import { IShipmentCancellationService } from '../interfaces/shipment-cancellation.service.interface';
import type { ShipmentStatus } from '../../domain/types/shipment-status.types';
import {
  countsForOrder,
  relaysToParticipants,
  resolveReplacementReason,
  type ShipmentLabelReason,
} from '../../domain/types/shipment-label-reason.types';
import {
  FULFILLMENT_WORK_QUERY_SERVICE_TOKEN,
  type FulfillmentWorkLinkResolution,
  type IFulfillmentWorkQueryService,
} from '@openlinker/core/fulfillment';

import { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type { ShippingProviderManagerPort } from '../../domain/ports/shipping-provider-manager.port';
import { isShipmentReferenceReconciler } from '../../domain/ports/capabilities/shipment-reference-reconciler.capability';
import { shipmentDispatchLockKey, SHIPMENT_DISPATCH_LOCK_TTL_MS } from './shipment-dispatch-lock';
import { SHIPMENT_STATUS } from '../../domain/types/shipment-status.types';
import { resolveParticipantNoticeMoments } from './tracking-notice-moments';
import type { ShippingMethod } from '../../domain/types/shipping-method.types';
import type { DeliveryIntent } from '../../domain/types/delivery-intent.types';
import type { ReconciledShipment } from '../../domain/types/reconciled-shipment.types';
import type { ShipmentInsuredValue } from '../../domain/types/shipment-insured-value.types';
import type { UpdateShipmentInput } from '../../domain/types/shipment.types';
import {
  WRITE_OUTCOME_UNKNOWN_PROVIDER_CODE,
  isWriteOutcomeUnknown,
} from '../../domain/types/write-outcome-unknown.types';
import { DISPATCH_BLOCKING_PAYMENT_STATUSES } from '../types/dispatch-payment-policy.types';
import {
  ORDER_FULFILLMENT_PROJECTION_SERVICE_TOKEN,
  SHIPMENT_CANCELLATION_SERVICE_TOKEN,
  SHIPMENT_REPOSITORY_TOKEN,
} from '../../shipping.tokens';

/** Capability the resolved processor connection must declare to issue a label. */
const SHIPPING_PROVIDER_MANAGER_CAPABILITY = 'ShippingProviderManager';

/** Payment statuses that block dispatch (#938). Built once from the domain policy. */
const DISPATCH_BLOCKING: ReadonlySet<PaymentStatus> = new Set(DISPATCH_BLOCKING_PAYMENT_STATUSES);

/** A label that exists at the carrier and still counts for the order (#4467). */
const LIVE_LABEL_STATUSES: ReadonlySet<ShipmentStatus> = new Set<ShipmentStatus>([
  SHIPMENT_STATUS.Generated,
  SHIPMENT_STATUS.Dispatched,
  SHIPMENT_STATUS.Delivered,
]);

/** A label a replacement may take over from: the carrier can still cancel it. */
const REPLACEABLE_LABEL_STATUSES: ReadonlySet<ShipmentStatus> = new Set<ShipmentStatus>([
  SHIPMENT_STATUS.Generated,
  SHIPMENT_STATUS.Dispatched,
]);

/** What an additional label (#4467) carries into `dispatchViaShippingProvider`. */
interface AdditionalLabelPlan {
  readonly reason: ShipmentLabelReason;
  /** The label to cancel at the carrier before the new one is bought. */
  readonly replaced: Shipment | null;
  /** The carrier of `replaced` can cancel labels at all. */
  readonly replacedCancellable: boolean;
  /** Buy the new label even when the old one is not cancelled. */
  readonly proceedIfNotCancelled: boolean;
}

/**
 * The label a replacement may be RETRIED for (#4467 review): its cancel went
 * through, the new label was not bought, and no other label took its place.
 * The retry then buys onto that failed waybill-less row (`priorBranchOne`), so
 * the reference-lookup adoption still guards against buying it twice.
 */
function findReplacementAwaitingRetry(
  shipments: readonly Shipment[],
  replacesShipmentId: string | undefined,
): Shipment | null {
  if (!replacesShipmentId) return null;
  const target = shipments.find(
    (s) => s.id === replacesShipmentId && s.status === SHIPMENT_STATUS.Cancelled,
  );
  if (!target) return null;
  const attempts = shipments.filter((s) => s.replacesShipmentId === target.id);
  const failed = attempts.filter((s) => s.providerShipmentId === null);
  const bought = attempts.some((s) => s.providerShipmentId !== null);
  if (failed.length === 0 || bought) return null;
  // A label bought later with no link to the target (an ordinary one, often on
  // another carrier) also took its place: it already relays a number, so a
  // retry would send the channel a second one. Mirrored in replacement-retry.ts.
  const lastFailure = Math.max(...failed.map((s) => s.createdAt.getTime()));
  const takenOver = shipments.some(
    (s) =>
      s.status !== SHIPMENT_STATUS.Cancelled &&
      s.providerShipmentId !== null &&
      relaysToParticipants(s) &&
      s.createdAt.getTime() > lastFailure,
  );
  return takenOver ? null : target;
}

@Injectable()
export class ShipmentDispatchService implements IShipmentDispatchService {
  private readonly logger = new Logger(ShipmentDispatchService.name);

  constructor(
    @Inject(SHIPMENT_REPOSITORY_TOKEN)
    private readonly shipments: ShipmentRepositoryPort,
    @Inject(FULFILLMENT_ROUTING_SERVICE_TOKEN)
    private readonly routing: IFulfillmentRoutingService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orders: IOrderRecordService,
    @Inject(ORDER_FULFILLMENT_PROJECTION_SERVICE_TOKEN)
    private readonly fulfillmentProjection: IOrderFulfillmentProjectionService,
    @Inject(SYNC_LOCK_TOKEN)
    private readonly dispatchLock: SyncLockPort,
    @Inject(ORDER_HOLD_SERVICE_TOKEN)
    private readonly orderHolds: IOrderHoldService,
    // #2402: resolve the FulfillmentWork this dispatch satisfies. Resolved HERE
    // rather than accepted as an input, because no caller holds a work id —
    // an optional field would have left the whole `ol_managed_carrier` half of
    // the bridge permanently unreachable, exercised only by its own spec.
    @Inject(FULFILLMENT_WORK_QUERY_SERVICE_TOKEN)
    private readonly fulfillmentWorks: IFulfillmentWorkQueryService,
    // #3365: the parcel's participants are told automatically. Enqueued, not
    // called, so a bulk dispatch does not make N sequential marketplace calls
    // inside one request and a momentarily-down marketplace gets the retry
    // ladder instead of losing the notification.
    @Inject(SYNC_JOB_QUEUE_TOKEN)
    private readonly jobQueue: SyncJobQueuePort,
    // #4465: whether anyone wants the label-time notice is the order
    // participants' own choice, read from their connections.
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    // #4467: a replacement cancels the old label through the one cancellation
    // path, so the in-doubt marker and the projection recompute stay in one place.
    @Inject(SHIPMENT_CANCELLATION_SERVICE_TOKEN)
    private readonly cancellation: IShipmentCancellationService,
    @Inject(SALES_SPACE_SCOPE_SERVICE_TOKEN)
    private readonly salesSpaceScope: ISalesSpaceScopeService,
  ) {}

  /**
   * Serialize dispatch per order (#1917), then run the dispatch itself.
   *
   * The lock closes the race the in-code note at `dispatchViaShippingProvider`
   * deferred to "the live call-site": `findActiveByOrderId` is a plain read, so
   * two concurrent dispatches can both pass it, and the loser then RESETS the
   * winner's just-created draft row (the partial-unique index forbids inserting
   * a second waybill-less row, so it reuses instead). Both then call
   * `generateLabel` with the same shipment id and the carrier mints two paid
   * labels under one reference.
   *
   * Contended behaviour mirrors `OrderSyncService.createOrderIdempotently`:
   * - **Lock held by a peer:** re-read the active shipment. If the peer already
   *   FINISHED, return its shipment - the caller pressed the button twice and
   *   gets the same answer either way. Otherwise the peer is mid-`generateLabel`
   *   with nothing to return yet, so raise the retryable contended exception
   *   rather than proceeding into the race we just prevented.
   * - **Lock acquired:** run the real dispatch; release in `finally`.
   *
   * The whole method is wrapped, including the branch-1 (`omp_fulfilled`) path
   * that generates no label. Two Redis round-trips on a no-op branch is the
   * price of one entry point with one invariant.
   */
  async dispatch(input: ShipmentDispatchInput): Promise<ShipmentDispatchResult> {
    const lockKey = shipmentDispatchLockKey(input.orderId);
    const token = await this.dispatchLock.acquire(lockKey, SHIPMENT_DISPATCH_LOCK_TTL_MS);

    if (!token) {
      // #4467: an additional label asks for a NEW carrier shipment, so the
      // peer's finished label is not an answer to it - handing it back would
      // report a second parcel that was never bought.
      if (input.additionalLabel) {
        throw new ShipmentDispatchContendedException(input.orderId);
      }
      // "Did the peer FINISH", not "does a row exist". The peer persists its
      // draft row BEFORE calling `generateLabel`, so for the whole multi-second
      // carrier round-trip a row exists for a label that does not. Handing that
      // draft back as `dispatched` would advertise a waybill the operator cannot
      // download; the retryable contended exception tells the truth instead.
      // `providerShipmentId` is the completion marker - it is written in the
      // same update that flips the row to `generated`, and a branch-1/omp
      // projection row never carries one, so such a row is never mistaken for a
      // finished label either.
      //
      // The re-read is connection-agnostic - as is the idempotency check in
      // `dispatchViaShippingProvider`, and as is the deliberate per-ORDER lock
      // key - so the caller can get back a shipment dispatched on a DIFFERENT
      // carrier connection than the one it asked for. Intended: at this grain
      // the answer is "this order is already shipping", not "your carrier is".
      const active = await this.shipments.findActiveByOrderId(input.orderId, 'outbound');
      if (active?.providerShipmentId) {
        // #3340 follow-up: the finished shipment a peer just handed back may
        // belong to a SIBLING work on a split order — see
        // `assertNotClaimedBySiblingWork` for the full reasoning, applied
        // identically here so the contended path cannot report the same false
        // success the sequential path used to.
        await this.assertNotClaimedBySiblingWork(input, active);
        this.logger.log(
          `Dispatch for order ${input.orderId} is contended; returning the shipment ` +
            `the concurrent dispatch already generated (${active.id} on connection ` +
            `${active.connectionId})`,
        );
        return { kind: 'dispatched', shipment: active };
      }
      this.logger.warn(
        `Dispatch for order ${input.orderId} is contended and no labelled shipment is ` +
          `persisted yet; refusing to race a concurrent label request`,
      );
      throw new ShipmentDispatchContendedException(input.orderId);
    }

    try {
      return await this.dispatchLocked(input);
    } finally {
      // Best-effort release — never let a release failure mask the dispatch
      // result (a label may already have been paid for at this point).
      try {
        await this.dispatchLock.release(lockKey, token);
      } catch (releaseError) {
        this.logger.warn(
          `Failed to release shipment-dispatch lock ${lockKey}: ` +
            `${releaseError instanceof Error ? releaseError.message : String(releaseError)}`,
        );
      }
    }
  }

  private async dispatchLocked(input: ShipmentDispatchInput): Promise<ShipmentDispatchResult> {
    const order = await this.orders.getOrderRecord(input.orderId);
    const resolution = await this.routing.resolve({
      sourceConnectionId: input.sourceConnectionId,
      sourceDeliveryMethodId: input.sourceDeliveryMethodId,
      // The order's own, never the caller's, so a label bought by hand and an
      // automatic one go to the same carrier.
      deliveryKind: order?.deliveryKind ?? null,
    });

    // Payment-status gate (#938): server-side enforcement of the FE Generate-label
    // gate (#928) — the FE affordance is not authorization (frontend-architecture
    // § App Boundary), so the durable guarantee lives here. Runs after routing
    // resolve (routing errors take precedence) and before any processor branch,
    // mirroring the processor-kind-agnostic FE gate. A read failure here PROPAGATES
    // (fails closed) — it must never silently permit dispatch of an unpaid order.
    // Only an absent/unknown payment status permits (graceful degradation for
    // PrestaShop / legacy orders). NOTE: this precedes the per-order idempotency
    // check, so an order that was dispatched while `paid` and later goes
    // `refunded` is refused (422) on a repeat call rather than returning the
    // existing shipment — intended.
    const paymentStatus = order?.paymentStatus;
    if (paymentStatus !== undefined && DISPATCH_BLOCKING.has(paymentStatus)) {
      // Audit signal: the FE already disables dispatch for blocked payment, so
      // reaching here means a direct API call (or a bug) bypassed that gate.
      this.logger.warn(
        `Blocked dispatch of order ${input.orderId}: payment status '${paymentStatus}'`,
      );
      throw new OrderNotDispatchablePaymentStatusException(input.orderId, paymentStatus);
    }

    // Hold gate (#2339, DESIGN §6.4): an order OL deliberately stopped must not
    // ship. Placed immediately after the payment gate so the two operator-facing
    // refusals sit together, and BEFORE any processor branch — an
    // `omp_fulfilled` order is held too; the difference is only who prints the
    // label.
    //
    // Reads `order_holds` through `IOrderHoldService`, never #2340's
    // denormalised projection column, for the same reason the provisioning gate
    // does: a cache that loses on drift must not be what decides whether a
    // parcel leaves the building.
    //
    // Fails CLOSED like the payment gate — a read failure propagates rather than
    // permitting a possibly-held dispatch. Terminal, never retryable (ADR-007):
    // releasing the hold is the only thing that changes the answer.
    //
    // Like the payment gate, this precedes the per-order idempotency check, so
    // an order held AFTER a successful dispatch is refused (422) on a repeat
    // call rather than handed back its existing shipment — intended, and the
    // same trade the #938 gate above already documents.
    const openHold = await this.orderHolds.getOpenHold(input.orderId);
    if (openHold) {
      this.logger.warn(
        `Blocked dispatch of order ${input.orderId}: on hold (${openHold.id}, ` +
          `reason '${openHold.reason}')`,
      );
      throw new OrderNotDispatchableHeldException(
        input.orderId,
        openHold.id,
        openHold.reason,
      );
    }

    if (input.additionalLabel) {
      return this.dispatchAdditionalLabel(input, input.additionalLabel, resolution, order);
    }

    switch (resolution.processorKind) {
      case FULFILLMENT_PROCESSOR_KIND.OmpFulfilled:
        // Branch-1: the OMP ships via its own carrier setup — OL generates no
        // label. Read-back is #834. Covers both the fan-out default (null
        // connection) and a configured omp_fulfilled rule (non-null connection).
        return { kind: 'omp_fulfilled' };

      case FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier:
      case FULFILLMENT_PROCESSOR_KIND.SourceBrokered: {
        // COD authorization gate (#1435): the FE is not authorization
        // (frontend-architecture § App Boundary), so COD is decided server-side
        // from the order's payment status — mirroring the #938 payment gate
        // above. Resolved only on the label-generating path, so an OMP-fulfilled
        // order never computes (and discards) a COD or logs a spurious strip.
        const cod = this.resolveEffectiveCod(order, input.cod, input.orderId);
        const shipment = await this.dispatchViaShippingProvider(
          input,
          resolution.processorConnectionId,
          cod,
          resolution.providerServiceId,
          toOrderValue(order),
        );
        return { kind: 'dispatched', shipment };
      }

      default: {
        // Exhaustiveness guard — a new processor kind must fail loud, not
        // silently skip dispatch (mirrors #832's assertCompatible).
        const exhaustive: never = resolution.processorKind;
        throw new UndispatchableResolutionException(
          `unknown processor kind: ${String(exhaustive)}`,
        );
      }
    }
  }

  /**
   * One more label for an order that already has one (#4467).
   *
   * Every refusal here happens BEFORE anything is cancelled or bought, so a
   * refused request leaves the order exactly as it was. The carrier is the
   * replaced label's, or the routed one for a second parcel, unless the caller
   * picked another connection. Routing is still resolved (and its payment and
   * hold gates still ran above): it supplies the default connection, and its
   * provider service applies only when the label goes to that same connection.
   */
  private async dispatchAdditionalLabel(
    input: ShipmentDispatchInput,
    request: AdditionalLabelRequest,
    resolution: Awaited<ReturnType<IFulfillmentRoutingService['resolve']>>,
    order: OrderRecord | null,
  ): Promise<ShipmentDispatchResult> {
    if (request.connectionId) {
      await this.assertConnectionIssuesLabels(input.orderId, request.connectionId);
    }
    const shipments = await this.shipments.findByOrderId(input.orderId, 'outbound');
    const labels = shipments.filter(
      (s) =>
        s.providerShipmentId !== null && LIVE_LABEL_STATUSES.has(s.status) && countsForOrder(s),
    );

    let replaced: Shipment | null = null;
    let replacedCancellable = false;
    const proceedIfNotCancelled = request.proceedIfNotCancelled === true;
    if (request.reason === 'replacement') {
      replaced =
        labels.find(
          (s) => s.id === request.replacesShipmentId && REPLACEABLE_LABEL_STATUSES.has(s.status),
        ) ?? findReplacementAwaitingRetry(shipments, request.replacesShipmentId);
      if (!replaced) {
        throw labels.length === 0
          ? this.noExistingLabel(input.orderId)
          : new AdditionalLabelRefusedException(
              input.orderId,
              'replaced-label-not-found',
              `label ${request.replacesShipmentId ?? '(none given)'} is not a live, not-yet-delivered ` +
                'label of this order',
            );
      }
      if (replaced.status === SHIPMENT_STATUS.Cancelled) {
        // A retry after "cancelled, then the new label failed": the cancel is
        // done, so nothing is asked of the old label's carrier again.
        replacedCancellable = true;
      } else {
        // Asked before anything is bought: the old label is cancelled FIRST, so a
        // carrier that cannot cancel at all (DPD today) refuses up front unless
        // the caller already agreed to keep the old label at the carrier.
        const replacedAdapter =
          await this.integrations.getCapabilityAdapter<ShippingProviderManagerPort>(
            replaced.connectionId,
            SHIPPING_PROVIDER_MANAGER_CAPABILITY,
          );
        replacedCancellable = isShipmentCanceller(replacedAdapter);
        if (!replacedCancellable && !proceedIfNotCancelled) {
          throw new AdditionalLabelRefusedException(
            input.orderId,
            'replacement-not-supported',
            `the carrier of label ${replaced.id} does not let OpenLinker cancel labels`,
          );
        }
      }
    } else if (labels.length === 0) {
      throw this.noExistingLabel(input.orderId);
    }

    const connectionId =
      request.connectionId ??
      replaced?.connectionId ??
      resolution.processorConnectionId ??
      labels[0].connectionId;
    const providerServiceId =
      connectionId === resolution.processorConnectionId ? resolution.providerServiceId : null;
    const cod = this.resolveEffectiveCod(order, input.cod, input.orderId);
    const shipment = await this.dispatchViaShippingProvider(
      input,
      connectionId,
      cod,
      providerServiceId,
      toOrderValue(order),
      {
        // #4467 review: a replacement of a second parcel stays a second parcel,
        // so the sales channel never hears of it.
        reason: replaced ? resolveReplacementReason(replaced) : request.reason,
        replaced,
        replacedCancellable,
        proceedIfNotCancelled,
      },
    );
    return { kind: 'dispatched', shipment };
  }

  private noExistingLabel(orderId: string): AdditionalLabelRefusedException {
    return new AdditionalLabelRefusedException(
      orderId,
      'no-existing-label',
      'the order has no label yet - generate its first label instead',
    );
  }

  /**
   * The connection the caller picked must issue labels (#4467). Checked first,
   * from metadata only (no adapter is built), so a wrong pick is a refusal the
   * operator can act on rather than a capability error from deep in the path.
   */
  private async assertConnectionIssuesLabels(orderId: string, connectionId: string): Promise<void> {
    const { connection, metadata } = await this.integrations.getAdapter(connectionId);
    const issuesLabels =
      metadata.supportedCapabilities.includes(SHIPPING_PROVIDER_MANAGER_CAPABILITY) &&
      connection.enabledCapabilities.includes(SHIPPING_PROVIDER_MANAGER_CAPABILITY);
    if (!issuesLabels) {
      throw new AdditionalLabelRefusedException(
        orderId,
        'connection-not-a-carrier',
        `connection ${connectionId} does not issue labels`,
      );
    }
  }

  /**
   * Cancel the label a replacement takes over from (#4467). Answers whether the
   * carrier cancelled it. A failed cancel stops the replacement before anything
   * is bought, unless the caller agreed to keep the old label at the carrier -
   * InPost refuses every cancel once a label exists, so that is the ordinary
   * path there, not an edge.
   */
  private async cancelReplacedLabel(
    orderId: string,
    plan: AdditionalLabelPlan & { readonly replaced: Shipment },
  ): Promise<boolean> {
    const { replaced } = plan;
    // A retry of a replacement whose cancel already went through (#4467 review).
    if (replaced.status === SHIPMENT_STATUS.Cancelled) {
      return true;
    }
    if (!plan.replacedCancellable) {
      // Only reachable with `proceedIfNotCancelled`: the refusal ran up front.
      return false;
    }
    try {
      await this.cancellation.cancel(replaced.id);
      return true;
    } catch (error) {
      if (plan.proceedIfNotCancelled) {
        this.logger.warn(
          `Replacement for order ${orderId}: label ${replaced.id} was not cancelled ` +
            `(${error instanceof Error ? error.message : String(error)}); buying the new one ` +
            'as the operator asked, the old one stays at the carrier',
        );
        return false;
      }
      if (error instanceof ShipmentCancellationNotSupportedException) {
        throw new AdditionalLabelRefusedException(
          orderId,
          'replacement-not-supported',
          `the carrier of label ${replaced.id} does not let OpenLinker cancel labels`,
        );
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Replacement for order ${orderId} stopped: label ${replaced.id} was not cancelled: ${message}`,
      );
      throw new ReplacementCancelFailedException(orderId, replaced.id, message);
    }
  }

  /**
   * The new label exists; if the carrier did not cancel the one it replaces,
   * take that one out of the order (#4467). Only after the purchase: a failed
   * new label must leave the old one counting.
   */
  private async markReplacedSuperseded(
    additional: AdditionalLabelPlan | undefined,
    replacedCancelled: boolean,
  ): Promise<void> {
    if (!additional?.replaced || replacedCancelled) return;
    await this.shipments.update(additional.replaced.id, { supersededAt: new Date() });
  }

  /**
   * Resolve the provider-side delivery-method id the adapter sends, from the
   * source-side method — the **compatibility seam** ADR-012 keeps the OQ-B1
   * namespace question behind. v1 is identity: it assumes the order's
   * `delivery.method.id` is the value the source-brokered provider expects.
   * If a sandbox probe shows the namespaces diverge, only this body changes
   * (e.g. a co-keyed source→service mapping lookup, mirroring `CarrierMapping`)
   * — the adapter and routing model never reshape. Returns `undefined` for the
   * omp-fulfilled default (no source method); source-brokered adapters that
   * require the id throw a readable error when it is absent.
   */
  private resolveProviderDeliveryMethodId(input: ShipmentDispatchInput): string | undefined {
    return input.sourceDeliveryMethodId ?? undefined;
  }

  /**
   * Resolve the COD to actually apply at the carrier (#1435). COD is authorized
   * by the order's payment status, never blindly by the dispatch caller (FE
   * input is not authorization) — but the gate is a block-list on the one status
   * that must never carry COD, not an allow-list, so sources that don't report
   * payment (PrestaShop / WooCommerce / DPD / legacy) keep their operator-typed
   * COD:
   * - `paymentStatus === 'paid'` → strip COD, even if the caller passed one
   *   (prevents double-charging a prepaid order via a crafted API call).
   * - `paymentStatus === 'cod'` → prefer the marketplace-sourced `codToCollect`;
   *   fall back to the caller-supplied amount when the source didn't provide one
   *   (legacy / non-Allegro COD).
   * - otherwise (`undefined` / unrecognised, or no order record) → pass the
   *   caller amount through unchanged. Non-marketplace sources don't express
   *   payment status, so operator-supplied COD (#966) stays authoritative here.
   *   (`awaiting` / `refunded` never reach this point — the #938 gate blocks
   *   dispatch entirely for them.)
   */
  private resolveEffectiveCod(
    order: OrderRecord | null,
    inputCod: CodToCollect | undefined,
    orderId: string,
  ): CodToCollect | undefined {
    const paymentStatus = order?.paymentStatus;
    if (paymentStatus === PAYMENT_STATUS.Paid) {
      if (inputCod !== undefined) {
        this.logger.warn(
          `Stripping COD from dispatch of order ${orderId}: ` +
            `order is prepaid (payment status 'paid')`,
        );
      }
      return undefined;
    }
    if (paymentStatus === PAYMENT_STATUS.Cod) {
      const resolved = order?.codToCollect ?? inputCod;
      if (resolved === undefined) {
        // Likely operator mistake: a COD order is being dispatched with no
        // amount from either the marketplace source or the caller, so it would
        // ship COD with nothing to collect. Surface it; the value is unchanged.
        this.logger.warn(
          `COD order ${orderId} resolved to no COD amount ` +
            `(no marketplace-sourced amount and no caller-supplied amount): ` +
            `it will ship without a collectable amount`,
        );
      }
      return resolved;
    }
    // Unknown / unreported payment (non-marketplace sources) — preserve the
    // caller-supplied COD (the pre-#1435 behavior for PrestaShop / DPD).
    return inputCod;
  }

  private async dispatchViaShippingProvider(
    input: ShipmentDispatchInput,
    processorConnectionId: string | null,
    cod: CodToCollect | undefined,
    providerServiceId: string | null,
    orderValue: ShipmentInsuredValue | undefined,
    additional?: AdditionalLabelPlan,
  ): Promise<Shipment> {
    if (!processorConnectionId) {
      // A label-generating rule always carries a processor connection (it can't
      // pass #832's compatibility gate otherwise). Defensive — unreachable.
      throw new UndispatchableResolutionException(
        'a label-generating processor resolved without a connection id',
      );
    }
    await this.salesSpaceScope.assertMayWorkTogether(input.sourceConnectionId, processorConnectionId);

    // Idempotency: don't issue a second label/fee while a non-terminal shipment
    // for this order is in flight. The cancel + re-issue flow flips the prior
    // row to `cancelled` first, so a genuine re-dispatch is still allowed.
    // This find→create is still not atomic on its own, but `dispatch()` now
    // holds a per-order lock around the whole path (#1917), so the concurrent
    // window it used to leave open is closed by construction.
    // #4467: an additional label skips this short-circuit on purpose - the
    // order HAS an active shipment, and the caller asked for another one.
    const active = additional
      ? null
      : await this.shipments.findActiveByOrderId(input.orderId, 'outbound');
    // A waybill-less `draft` on THIS carrier connection is not a shipment in
    // flight: we hold the per-order lock, so no peer is mid-`generateLabel`.
    // It is an attempt that reset the row and died before settling it (e.g.
    // the `failed` write below lost its database connection). Handing it back
    // would report a label that was never bought, so fall through to the retry
    // path, which reuses this exact row (it is `priorBranchOne`) and first asks
    // the carrier whether that attempt committed after all.
    const abandonedAttempt =
      active?.status === SHIPMENT_STATUS.Draft &&
      active.providerShipmentId === null &&
      active.connectionId === processorConnectionId;
    if (active && !abandonedAttempt) {
      // #3340 follow-up: on a split order this "already active" row may
      // belong to a SIBLING work, not this one — see
      // `assertNotClaimedBySiblingWork`.
      await this.assertNotClaimedBySiblingWork(input, active);
      return active;
    }

    const adapter = await this.integrations.getCapabilityAdapter<ShippingProviderManagerPort>(
      processorConnectionId,
      SHIPPING_PROVIDER_MANAGER_CAPABILITY,
    );

    // Resolve the carrier-neutral delivery intent to this carrier's concrete
    // method (#979, ADR-020). The seam reads the adapter's published
    // `getSupportedMethods()`; the adapter's `generateLabel` branching is
    // unchanged. Legacy callers may still send a concrete `shippingMethod` for
    // one release — derive the intent from it as a fallback.
    const intent =
      input.deliveryIntent ??
      (input.shippingMethod !== undefined
        ? deriveIntentFromLegacyMethod(input.shippingMethod)
        : undefined);
    if (intent === undefined) {
      throw new UndispatchableResolutionException(
        'a deliveryIntent (or a legacy shippingMethod) is required to dispatch a label',
      );
    }
    const shippingMethod = resolveCarrierMethod(intent, adapter.getSupportedMethods());
    if (shippingMethod === null) {
      throw new UndispatchableResolutionException(
        `the resolved carrier cannot fulfil delivery intent '${intent}'`,
      );
    }
    // #4467: everything that can refuse has refused by now, so cancelling the
    // old label is the first irreversible step - and a failed cancel stops here,
    // before anything is bought.
    const replacedCancelled = additional?.replaced
      ? await this.cancelReplacedLabel(input.orderId, { ...additional, replaced: additional.replaced })
      : true;

    if (input.shippingMethod !== undefined && input.shippingMethod !== shippingMethod) {
      this.logger.log(
        `Resolved deliveryIntent '${intent}' to shippingMethod '${shippingMethod}' for connection ${processorConnectionId}`,
      );
    }

    // A prior dispatch that failed BEFORE a waybill was minted leaves a
    // terminal `(orderId, connectionId)` row with `providerShipmentId = NULL`.
    // The partial-unique `UQ_shipments_branch_one_per_order_conn` index forbids
    // inserting a second waybill-less row, so a plain `create()` would throw a
    // duplicate-key error and wedge every retry (the `findActiveByOrderId` guard
    // above is status-based and waves terminal `failed` rows through). Reset and
    // reuse that row instead — the active guard already returned for any
    // still-in-flight attempt, so anything found here is terminal and safe to
    // recycle for this fresh attempt.
    // Outbound only (#2373). Return-label dispatch is a separate cohort and a
    // separate row under the widened branch-1 index; it must never reset or
    // reuse an outbound attempt's row.
    const priorBranchOne = await this.shipments.findBranchOneByOrderAndConnection(
      input.orderId,
      processorConnectionId,
      'outbound',
    );

    // How this attempt's label-shaping parameters compare with the ones the
    // PRIOR attempt was made under. Captured here because the reset below
    // overwrites them with this attempt's values, after which the row can no
    // longer tell you what the lost label was minted for.
    const divergedParameters = priorBranchOne
      ? this.describeParameterDivergence(
          priorBranchOne,
          shippingMethod,
          intent,
          input.paczkomatId ?? null,
          input.sourceDeliveryMethodId ?? null,
        )
      : [];

    // Before anything below can reset the row or reach `generateLabel`.
    if (input.unattended) {
      const unsettled = await this.findUnsettledPurchase(input.orderId);
      if (unsettled) {
        return this.adoptUnsettledPurchase(
          input,
          unsettled,
          adapter,
          unsettled.id === priorBranchOne?.id && divergedParameters.length === 0
        );
      }
    }

    // Resolve the work this dispatch satisfies, before the create/update fork so
    // both branches can use one answer. Best-effort: the link is provenance and
    // the label is the operator-facing act, so a hiccup in the fulfilment
    // context must never fail a dispatch that would otherwise succeed. Only a
    // UNIQUE resolution links — `ambiguous` leaves the column NULL rather than
    // attributing a parcel to a work that may not have shipped it (#2727).
    const workLink = await this.resolveWorkLink(input.orderId);

    // #3340 follow-up: a caller that ALREADY knows which work this dispatch is
    // for (the auto-dispatch job) is authoritative — preferred over the
    // per-order `workLink` guess, which cannot disambiguate a split order at
    // all (every sibling resolves `ambiguous` for as long as more than one
    // work is live). Falling back to `workLink` keeps every caller that does
    // not supply `fulfillmentWorkId` (the manual HTTP dispatch route) byte-
    // identical to its pre-#3340 behaviour.
    const linkedWorkId =
      input.fulfillmentWorkId ?? (workLink.kind === 'unique' ? workLink.workId : undefined);

    // #4467 review: an ordinary label bought onto a failed replacement's row is
    // still that replacement, so it keeps the link to the label it replaces. A
    // failed second parcel's row becomes an ordinary label: it now is one.
    const keepsReplacementLink = !additional && priorBranchOne?.labelReason === 'replacement';
    const shipment = priorBranchOne
      ? await this.shipments.update(priorBranchOne.id, {
          status: SHIPMENT_STATUS.Draft,
          shippingMethod,
          deliveryIntent: intent,
          paczkomatId: input.paczkomatId ?? null,
          sourceDeliveryMethodId: input.sourceDeliveryMethodId ?? null,
          parcel: input.parcel,
          failedAt: null,
          errorMessage: null,
          labelReason: additional?.reason ?? (keepsReplacementLink ? 'replacement' : null),
          replacesShipmentId:
            additional?.replaced?.id ??
            (keepsReplacementLink ? priorBranchOne.replacesShipmentId : null),
          providerCode: null,
          providerFieldErrors: null,
        })
      : await this.shipments.create({
          orderId: input.orderId,
          connectionId: processorConnectionId,
          shippingMethod,
          deliveryIntent: intent,
          paczkomatId: input.paczkomatId,
          sourceDeliveryMethodId: input.sourceDeliveryMethodId ?? undefined,
          parcel: input.parcel,
          // Work linkage (#2402). Stamped at birth on the create branch.
          fulfillmentWorkId: linkedWorkId,
          labelReason: additional?.reason,
          replacesShipmentId: additional?.replaced?.id,
        });

    // The retry branch above REUSED a prior row rather than creating one, so it
    // never passed through `CreateShipmentInput` and carries whatever link it
    // was born with — none, if it was a branch-1 row minted by the status poll
    // before this order was routed. Claim it here, conditionally: the write only
    // lands when the row is still unlinked, so a re-dispatch under a DIFFERENT
    // work can never rewrite the provenance of a parcel that already shipped.
    //
    // Note the returned `shipment` object still carries its pre-claim
    // `fulfillmentWorkId`. Nothing downstream reads that field today, and
    // re-reading the row purely to refresh a column no caller consults would be
    // an extra query for nothing — stated so a future reader of `shipment` here
    // knows it can disagree with the row.
    if (priorBranchOne && linkedWorkId !== undefined) {
      await this.shipments.claimFulfillmentWorkLink(shipment.id, linkedWorkId);
    }

    // Lost-response recovery (#1917). A prior attempt may have committed at the
    // carrier and had its response lost (timeout / socket reset / 5xx after
    // commit) — the catch below persists `failed` with `providerShipmentId`
    // still NULL, so OL holds no id for a label that exists and was paid for.
    // Before creating anything, ask the carrier whether it already holds a
    // shipment under this reference and adopt it if so. Retry path only: on a
    // first dispatch the reference has never been sent, so the lookup is
    // guaranteed-empty and would only add latency.
    //
    // Skipped when this retry asks for DIFFERENT label parameters than the lost
    // attempt used: the operator deliberately wants something else (another
    // locker, another delivery intent), so a fresh label is the correct answer
    // and adopting the old one would make the row lie about what was paid for.
    // The orphan is then a separate reconciliation problem, logged loudly.
    if (priorBranchOne) {
      if (divergedParameters.length > 0) {
        this.logger.warn(
          `Skipping the carrier reference lookup for shipment ${shipment.id} ` +
            `(order ${input.orderId}): this retry changed ${divergedParameters.join('; ')}, so a ` +
            `label already minted under the previous parameters must not be adopted. If the ` +
            `prior attempt did commit at the carrier it is now an orphan needing manual ` +
            `cancellation.`,
        );
      } else {
        const adopted = await this.adoptExistingCarrierShipment(shipment.id, adapter, input.orderId);
        if (adopted) {
          // ADOPTION MUST NOTIFY TOO (#3365 audit). This `return` used to
          // short-circuit past the `enqueueDispatchNotification` below - this
          // file's ONLY call to it - so a label the carrier had already minted
          // was recovered, the parcel shipped, and the marketplace was never
          // told. Permanently: `waybillRelayedAt` stayed null and unwritable,
          // so the failure counter stayed 0 and the "Tracking not sent" badge
          // could never render; and `ShipmentStatusSyncService` could not
          // rescue it either, because its push gate opens only from
          // `dispatched`/`in-transit` and nothing else moves a row off
          // `generated`. The only trace was a `log`-level line that did not
          // mention the skipped notification.
          //
          // The job is idempotent at its own dedupe key, so enqueuing here
          // cannot double-notify a shipment that already was.
          await this.markReplacedSuperseded(additional, replacedCancelled);
          await this.enqueueDispatchNotification(adopted, processorConnectionId);
          return adopted;
        }
      }
    }

    try {
      const result = await adapter.generateLabel({
        shipmentId: shipment.id,
        connectionId: processorConnectionId,
        orderId: input.orderId,
        shippingMethod,
        paczkomatId: input.paczkomatId,
        deliveryMethodId: this.resolveProviderDeliveryMethodId(input),
        // The routed rule's broker service (#4497); own-contract carriers ignore it.
        providerServiceId: providerServiceId ?? undefined,
        recipient: input.recipient,
        parcel: input.parcel,
        // Declared-value / insurance (#1542) — caller-supplied pass-through,
        // not order-sourced (unlike COD below). Insurance-incapable adapters
        // ignore it; insurance-capable ones (InPost ShipX) translate it.
        insuredValue: input.insuredValue,
        // Default insurance = the order value; adapters use it only when no
        // insuredValue was given, and only in a currency they can insure.
        orderValue,
        // Payment-status-authorized COD (#1435): stripped for non-COD orders,
        // sourced from the order when available, caller amount only as fallback.
        // COD-incapable adapters ignore it; COD-capable ones translate it.
        cod,
      });

      const generated = await this.shipments.update(shipment.id, {
        status: SHIPMENT_STATUS.Generated,
        providerShipmentId: result.providerShipmentId,
        // Some providers issue tracking asynchronously; leave null when absent.
        trackingNumber: result.trackingNumber ?? undefined,
        labelPdfRef: result.labelPdfRef,
        // What the label was bought as (#4337): the carrier's own service name, and
        // the COD that actually went to it. A carrier that reports no service
        // leaves the column null rather than guessing one.
        serviceCode: result.serviceCode ?? null,
        cod: cod ?? null,
        // The carrier-of-record when the adapter knows it at label time (#4496):
        // a broker names its subcarrier here, so the tracking link and the
        // marketplace waybill need not wait for a poll. Write-once, like the
        // poll backfill: a carrier already on the row is never overwritten.
        ...(shipment.carrier === null && result.carrier ? { carrier: result.carrier } : {}),
      });
      await this.markReplacedSuperseded(additional, replacedCancelled);
      // Project the order's fulfillment rollup (#1108) — best-effort, never throws.
      await this.fulfillmentProjection.recompute(input.orderId);
      await this.enqueueDispatchNotification(generated, processorConnectionId);
      return generated;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Surface the carrier's structured rejection (code + field errors) in the
      // log — the top-level message alone is often a generic "validation error"
      // that hides which field the provider rejected (#1428).
      const rejectionDetail =
        error instanceof ShippingProviderRejectionException
          ? ` [provider=${error.providerName} code=${error.providerCode ?? 'null'} details=${JSON.stringify(
              error.providerDetails ?? null,
            )}]`
          : '';
      this.logger.warn(
        `generateLabel failed for shipment ${shipment.id} (order ${input.orderId}): ${message}${rejectionDetail}`,
      );
      // Persist the visible failure (surfaces in /shipments + enables retry),
      // then propagate the domain error so the caller can render it. The
      // structured `providerCode` (#1918) is persisted alongside the
      // free-text message so triage grouping can key on it instead of
      // fuzzy-matching prose.
      //
      // An ambiguous write (5xx / network error after the POST may have been
      // applied, e.g. `InpostAmbiguousWriteException`) also lands here as
      // `Failed`, though "failed" and "we do not know" are different facts: a
      // label may already exist and be paid for. Kept deliberately (#3630
      // review): the reference-lookup adoption above (#1917) heals the row on
      // the operator's next retry instead of minting a second label.
      // `providerCode` records the difference, and keeps it through a later
      // failed attempt on the same row: the first label may still exist, and
      // an unattended dispatch must not buy past it.
      const outcomeUnknown =
        isWriteOutcomeUnknown(error) ||
        priorBranchOne?.providerCode === WRITE_OUTCOME_UNKNOWN_PROVIDER_CODE;
      await this.shipments.update(shipment.id, {
        status: SHIPMENT_STATUS.Failed,
        failedAt: new Date(),
        errorMessage: message,
        providerCode: outcomeUnknown
          ? WRITE_OUTCOME_UNKNOWN_PROVIDER_CODE
          : error instanceof ShippingProviderRejectionException
            ? error.providerCode
            : null,
        // Kept so a reload still names the field the carrier refused (#4462).
        providerFieldErrors:
          error instanceof ShippingProviderRejectionException
            ? readProviderFieldErrors(error.providerDetails)
            : null,
      });
      // Reflect the failed shipment in the order rollup (#1108) before surfacing.
      await this.fulfillmentProjection.recompute(input.orderId);
      throw error;
    }
  }

  /**
   * Describe how a retry's label-shaping parameters differ from the ones the
   * prior (possibly carrier-committed) attempt on the same row was made under.
   * Returns `[]` when they agree, so adoption is safe.
   *
   * Only the parameters the row PERSISTS can be compared - the recipient,
   * parcel dimensions, COD and insured value are not on the row, so parameter
   * identity is established best-effort. That is the right side to err on: a
   * false "diverged" only costs the recovery (falling back to today's create
   * path), while a false "identical" would mis-describe a paid label.
   *
   * `deliveryIntent` and `sourceDeliveryMethodId` are nullable columns added
   * after the first shipping release, so a NULL on the prior row means "not
   * recorded", not "different", and is not treated as divergence. Nothing
   * material is lost: an intent change resolves into a different
   * `shippingMethod`, which is compared strictly.
   */
  /** Resolve an order's work link, degrading to `none` on failure. */
  /**
   * Tell the order's participants the parcel shipped (#3365).
   *
   * Enqueued rather than called, and BEST-EFFORT: the label is already bought
   * and the carrier already committed, so a queue that is momentarily
   * unreachable must not turn a successful dispatch into a failed one. The
   * operator's "Mark dispatched" button remains the manual fallback. Once the
   * job has told everyone, the button finds the shipment past `generated` and
   * does nothing; while a channel still waits for the handover (#4465) the
   * shipment stays `generated`, so the handover or the button tells them.
   *
   * The dedupe key is per SHIPMENT, not per attempt. `sync_jobs.idempotencyKey`
   * is globally unique and TTL-less, so a second dispatch of the same shipment
   * row - the retry path reuses it after a `failed` label - enqueues nothing
   * and relies on the first job still being in flight or already done. That is
   * correct while the notification is a function of persisted state rather
   * than of the attempt: the job re-reads the row, so whichever attempt's job
   * runs reports the row as it stands.
   */
  private async enqueueDispatchNotification(
    shipment: Shipment,
    connectionId: string,
  ): Promise<void> {
    const shipmentId = shipment.id;
    // #4467: a second parcel is not announced - the channel keeps the first
    // parcel's number, and the operator marks this one dispatched by hand.
    if (!relaysToParticipants(shipment)) {
      return;
    }
    // #4465: only a sales channel that chose `on-label` is told at label time;
    // the default `on-handover` waits for the carrier's pickup report or the
    // operator's "Mark dispatched". Buying a label and handing the parcel over
    // are two acts, and a "shipped" notice cannot be recalled, so an unreadable
    // participant counts as `on-handover`.
    //
    // shortcut: a label bought before the carrier issued its number, on an order
    // whose channels chose different moments, tells the label-time channels
    // "sent" without a number - the job runs once, and the tracking backfill
    // only relays from `dispatched`, which this shipment reaches at handover.
    // They get the number then. Upgrade if a channel cannot take a second notice.
    if (!(await this.wantsDispatchNotification(shipment.orderId, connectionId))) {
      return;
    }

    try {
      await this.jobQueue.enqueue({
        type: 'shipping.shipment.notifyDispatched',
        connectionId,
        payload: { schemaVersion: 1, shipmentId },
        options: { dedupeKey: `shipment:notifyDispatched:${shipmentId}` },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `shipment_dispatch_notification_enqueue_failed shipmentId=${shipmentId} ` +
          `connectionId=${connectionId}: ${message}. The label is bought and the shipment is ` +
          `generated; the marketplace will not be told automatically, so the operator's ` +
          `"Mark dispatched" action is the remaining route.`,
      );
    }
  }

  /**
   * Does any participant of the order want to be told at label time?
   *
   * Never throws (the helper degrades to "no"): this sits between a
   * successfully bought label and the caller's return value, so a failure here
   * must not turn a completed dispatch into an error the operator reads as
   * "the label did not work".
   */
  private async wantsDispatchNotification(
    orderId: string,
    carrierConnectionId: string,
  ): Promise<boolean> {
    const moments = await resolveParticipantNoticeMoments(
      this.identifierMapping,
      this.integrations,
      orderId,
      carrierConnectionId,
      this.logger,
    );
    return moments.onLabel.length > 0;
  }

  private async resolveWorkLink(orderId: string): Promise<FulfillmentWorkLinkResolution> {
    try {
      return await this.fulfillmentWorks.resolveLinkForOrder(orderId);
    } catch (error) {
      this.logger.warn(
        `Could not resolve a fulfillment work for order ${orderId}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
      return { kind: 'none' };
    }
  }

  /**
   * Refuse to hand back an already-active shipment when it cannot be
   * attributed to the CALLER's work (#3340 follow-up).
   *
   * Only fires when the caller both (a) supplied `fulfillmentWorkId` — a
   * caller with no work in hand (the manual HTTP dispatch route) is
   * untouched — and (b) the order genuinely has more than one live work
   * (`resolveWorkLink` answers `'ambiguous'`). That second condition is what
   * keeps this narrow: an active-but-UNLINKED shipment on a single-work order
   * (a branch-1 row the status poll created before routing existed, or one a
   * prior dispatch left unclaimed) is legitimately this work's own label —
   * refusing it there would be a regression, not a fix, since nothing else
   * disambiguates it.
   *
   * `active.fulfillmentWorkId` is checked rather than trusted blindly, because
   * on a split order EVERY sibling's shipment resolves `ambiguous` at create
   * time (#2727 — the link stays NULL rather than guessing), so a bare
   * `fulfillmentWorkId !== null` test would never fire for the exact case this
   * guards. The real signal is the AMBIGUITY itself plus a caller who knows
   * precisely which work it is: if the active row is not definitely this
   * work's (matching id), it must not be reported as satisfying it.
   */
  private async assertNotClaimedBySiblingWork(
    input: ShipmentDispatchInput,
    active: Shipment,
  ): Promise<void> {
    if (input.fulfillmentWorkId === undefined) return;
    if (active.fulfillmentWorkId === input.fulfillmentWorkId) return;

    const workLink = await this.resolveWorkLink(input.orderId);
    if (workLink.kind !== 'ambiguous') return;

    this.logger.warn(
      `Dispatch for order ${input.orderId} (work ${input.fulfillmentWorkId}) refused: an ` +
        `active shipment (${active.id}) already exists and the order has more than one live ` +
        'fulfillment work, so it cannot be attributed to this one',
    );
    throw new FulfillmentWorkDispatchConflictException(
      input.orderId,
      input.fulfillmentWorkId,
      active.id,
    );
  }

  private describeParameterDivergence(
    prior: Shipment,
    shippingMethod: ShippingMethod,
    intent: DeliveryIntent,
    paczkomatId: string | null,
    sourceDeliveryMethodId: string | null,
  ): string[] {
    const diverged: string[] = [];
    if (prior.shippingMethod !== shippingMethod) {
      diverged.push(`shippingMethod '${prior.shippingMethod}' -> '${shippingMethod}'`);
    }
    if (prior.paczkomatId !== paczkomatId) {
      diverged.push(`paczkomatId '${prior.paczkomatId ?? 'null'}' -> '${paczkomatId ?? 'null'}'`);
    }
    if (prior.deliveryIntent !== null && prior.deliveryIntent !== intent) {
      diverged.push(`deliveryIntent '${prior.deliveryIntent}' -> '${intent}'`);
    }
    if (
      prior.sourceDeliveryMethodId !== null &&
      prior.sourceDeliveryMethodId !== sourceDeliveryMethodId
    ) {
      diverged.push(
        `sourceDeliveryMethodId '${prior.sourceDeliveryMethodId}' -> ` +
          `'${sourceDeliveryMethodId ?? 'null'}'`,
      );
    }
    return diverged;
  }

  /**
   * An earlier purchase for this order that may have gone through: recorded as
   * unknown, or a `draft` whose attempt died before it recorded anything (we hold
   * the per-order lock, so no peer is still working on it). Read by ORDER, not by
   * connection: a routing rule changed in between must not hide it.
   */
  private async findUnsettledPurchase(orderId: string): Promise<Shipment | undefined> {
    const shipments = await this.shipments.findByOrderId(orderId, 'outbound');
    return shipments.find(
      (s) =>
        s.providerShipmentId === null &&
        (s.status === SHIPMENT_STATUS.Draft ||
          (s.status === SHIPMENT_STATUS.Failed &&
            s.providerCode === WRITE_OUTCOME_UNKNOWN_PROVIDER_CODE))
    );
  }

  /**
   * Adopt the label of an unsettled purchase, or throw. Never buys, unlike
   * `adoptExistingCarrierShipment` below, whose failed lookup falls through to a
   * fresh label. An empty lookup is not proof either: a request that timed out
   * may still commit, and an ambiguous match also reads as `null`.
   */
  private async adoptUnsettledPurchase(
    input: ShipmentDispatchInput,
    unsettled: Shipment,
    adapter: ShippingProviderManagerPort,
    sameRequest: boolean
  ): Promise<Shipment> {
    const { orderId, fulfillmentWorkId } = input;
    // Another work's parcel on a split order: its label is not ours to take.
    if (
      fulfillmentWorkId !== undefined &&
      unsettled.fulfillmentWorkId !== null &&
      unsettled.fulfillmentWorkId !== fulfillmentWorkId
    ) {
      throw new FulfillmentWorkDispatchConflictException(orderId, fulfillmentWorkId, unsettled.id);
    }
    if (!sameRequest || !isShipmentReferenceReconciler(adapter)) {
      throw new LabelPurchaseUnsettledException(orderId, unsettled.id, false);
    }

    let existing: ReconciledShipment | null;
    try {
      existing = await adapter.findShipmentByReference({ reference: unsettled.id });
    } catch (error) {
      throw new LabelPurchaseUnsettledException(
        orderId,
        unsettled.id,
        true,
        error instanceof Error ? error : undefined
      );
    }
    if (!existing) {
      throw new LabelPurchaseUnsettledException(orderId, unsettled.id, false);
    }

    if (fulfillmentWorkId !== undefined) {
      await this.shipments.claimFulfillmentWorkLink(unsettled.id, fulfillmentWorkId);
    }
    const adopted = await this.recordAdoption(unsettled.id, existing, orderId, {
      failedAt: null,
      errorMessage: null,
      providerCode: null,
      providerFieldErrors: null,
    });
    await this.enqueueDispatchNotification(adopted, unsettled.connectionId);
    return adopted;
  }

  /**
   * Adopt a carrier shipment that already exists under this shipment's
   * reference, instead of creating a second one (#1917).
   *
   * Returns the healed `Shipment` when a single unambiguous match was adopted,
   * or `null` to tell the caller to proceed with a normal `generateLabel`.
   *
   * Deliberately NON-FATAL: an adapter that cannot answer, a carrier that 404s
   * an endpoint, an auth blip — none of these should block a dispatch the
   * operator explicitly asked for. Every failure degrades to the pre-#1917
   * create path, which is exactly today's behaviour, so this can only improve
   * on the status quo and never regress it.
   */
  private async adoptExistingCarrierShipment(
    shipmentId: string,
    adapter: ShippingProviderManagerPort,
    orderId: string,
  ): Promise<Shipment | null> {
    if (!isShipmentReferenceReconciler(adapter)) {
      return null;
    }

    let existing: ReconciledShipment | null;
    try {
      existing = await adapter.findShipmentByReference({ reference: shipmentId });
    } catch (error) {
      this.logger.warn(
        `Reference lookup failed for shipment ${shipmentId} (order ${orderId}); ` +
          `proceeding with a fresh label request: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }

    if (!existing) {
      return null;
    }
    return this.recordAdoption(shipmentId, existing, orderId);
  }

  private async recordAdoption(
    shipmentId: string,
    existing: ReconciledShipment,
    orderId: string,
    clear: UpdateShipmentInput = {}
  ): Promise<Shipment> {
    this.logger.log(
      `Adopting carrier shipment ${existing.providerShipmentId} for ${shipmentId} ` +
        `(order ${orderId}): a prior attempt committed at the carrier but lost its response, ` +
        `so no second label is created`,
    );

    // `labelPdfRef` stays null — adoption recovers identity and trackability,
    // not the document. The operator re-fetches it through the existing
    // LabelDocumentReader path, which is keyed on `providerShipmentId` and
    // works as soon as that id is known.
    //
    // The carrier fee is likewise not recovered — but nothing under-reports
    // today, because `Shipment` carries no cost column at all (a generated row
    // records no fee either). If one is ever added, the adopted row must read it
    // back from the carrier here; the neutral `ReconciledShipment` shape would
    // need to carry it.
    const adopted = await this.shipments.update(shipmentId, {
      status: SHIPMENT_STATUS.Generated,
      providerShipmentId: existing.providerShipmentId,
      trackingNumber: existing.trackingNumber ?? undefined,
      ...clear,
    });
    await this.fulfillmentProjection.recompute(orderId);
    return adopted;
  }
}

/** The order total as the parcel's default declared value, or nothing when the order carries none. */
function toOrderValue(order: OrderRecord | null): ShipmentInsuredValue | undefined {
  if (order === null) return undefined;
  // The denormalized columns are filled only once the order is `ready`; an
  // `awaiting_mapping` order can still be shipped, so fall back to the snapshot.
  const total =
    order.totalAmount !== null && order.currency !== null
      ? { amount: order.totalAmount, currency: order.currency }
      : order.nativeTotals;
  if (total === undefined || !(total.amount > 0)) return undefined;
  return { amount: total.amount.toFixed(2), currency: total.currency };
}

/**
 * Narrow the open-shape `providerDetails.fieldErrors` to the documented
 * `Record<string, string[]>` (#4462). Anything else, or an empty map, is `null`:
 * a malformed plugin payload must not reach a jsonb column the FE renders.
 */
export function readProviderFieldErrors(
  details: Record<string, unknown> | undefined,
): Record<string, string[]> | null {
  const fieldErrors = details?.fieldErrors;
  if (typeof fieldErrors !== 'object' || fieldErrors === null || Array.isArray(fieldErrors)) {
    return null;
  }
  const out: Record<string, string[]> = {};
  for (const [field, messages] of Object.entries(fieldErrors as Record<string, unknown>)) {
    if (!Array.isArray(messages) || !messages.every((m) => typeof m === 'string')) return null;
    out[field] = messages as string[];
  }
  return Object.keys(out).length > 0 ? out : null;
}
