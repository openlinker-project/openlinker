/**
 * Bench Label Service (#3654)
 *
 * Replaces the label on a packer's box: cancel the old shipment, buy a new one
 * with the packer's parcel data. Implements {@link IBenchLabelService}.
 *
 * ## Why this is safe to hand to `packer`
 *
 * - Input is parcel data only. The recipient is derived from the order by the
 *   same pure rule the auto-dispatch worker uses (`resolveOrderDispatchTarget`).
 * - It is reached THROUGH the work (scoped by `getWorkForDocuments`, the rule
 *   the parcel itself is opened by) and resolves the shipment from the work's
 *   own link; no shipment id is accepted, so another order's shipment is
 *   unreachable.
 * - Every refusal is decided BEFORE the old label is cancelled.
 *
 * ## A cancel that throws is in doubt, not a failure
 *
 * `cancel()` crosses the carrier boundary, so a throw from it leaves OpenLinker
 * not knowing whether the old label is void. That is answered as
 * `cancelled-not-replaced` with `voidState: 'in-doubt'` - never a 500 the
 * caller could read either way, and never followed by a re-buy (two possibly
 * live labels for one box).
 *
 * ## Serialisation
 *
 * A per-work lock wraps cancel + re-buy so two clicks cannot buy two labels -
 * for as long as the lock lives, which is its TTL
 * ({@link BENCH_LABEL_REPLACE_LOCK_TTL_MS}), not the operation. It is NOT a
 * durable at-most-once guarantee: a cancel plus purchase slow enough to outlast
 * the TTL lets a second click re-enter, find the NEW label live, void it and
 * buy a third. The real fix is a persisted claim on the shipment (the
 * conditional-claim idiom `Shipment.waybillRelayedAt` uses, #1947), not a
 * longer TTL.
 *
 * It cannot be the per-order dispatch lock itself: `dispatch()` acquires that
 * lock internally and it is not re-entrant, so holding it here would make the
 * re-buy refuse. The inner dispatch still takes the per-order lock, so this
 * path also serialises against auto-dispatch and the operator routes.
 *
 * ## Bench never issues
 *
 * Buying a label is not an invoicing or fiscal act; nothing here reaches a
 * sales-document seam (`bench-never-issues.spec.ts`).
 *
 * @module apps/api/src/bench/application/services
 * @implements {IBenchLabelService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  readAutoDispatchConfig,
  readAutoDispatchParcelDefaults,
} from '@openlinker/core/identifier-mapping';
import type { FulfillmentWorkView } from '@openlinker/core/fulfillment';
import {
  CapabilityNotSupportedException,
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
  FulfillmentWorkDispatchConflictException,
  OrderNotDispatchableHeldException,
  OrderNotDispatchablePaymentStatusException,
  SHIPMENT_CANCELLATION_SERVICE_TOKEN,
  SHIPMENT_DISPATCH_SERVICE_TOKEN,
  SHIPMENT_QUERY_SERVICE_TOKEN,
  SHIPMENT_STATUS,
  ShipmentDispatchContendedException,
  ShippingProviderRejectionException,
  UndispatchableResolutionException,
  deriveRetryabilityClass,
  isShipmentCanceller,
  planAutoDispatch,
  resolveOrderDispatchTarget,
  type IShipmentCancellationService,
  type IShipmentDispatchService,
  type IShipmentQueryService,
  type Shipment,
  type ShipmentCancellationResult,
  type ShippingProviderManagerPort,
  type ShipmentDispatchInput,
  type ShipmentParcel,
  isWriteOutcomeUnknown,
} from '@openlinker/core/shipping';
import { SYNC_LOCK_TOKEN, type SyncLockPort } from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

import {
  AUTO_DISPATCH_PLAN_CONTEXT_LOADER_TOKEN,
  type IAutoDispatchPlanContextLoader,
} from '../../../fulfillment/application/interfaces/auto-dispatch-plan-context.loader.interface';
import {
  BENCH_PARCEL_SERVICE_TOKEN,
  type IBenchParcelService,
} from '../interfaces/bench-parcel.service.interface';
import type { IBenchLabelService } from '../interfaces/bench-label.service.interface';
import type {
  BenchGenerateLabelInput,
  BenchGenerateLabelRefusalReason,
  BenchGenerateLabelResult,
  BenchReplaceLabelInput,
  BenchReplaceLabelParcel,
  BenchReplaceLabelRefusalReason,
  BenchReplaceLabelResult,
} from '../types/bench-label.types';

/** The work has no outbound shipment at all: nothing to replace (controller: 404). */
export class BenchLabelShipmentNotFoundError extends Error {
  constructor(public readonly workId: string) {
    super(`Work ${workId} has no shipment`);
    this.name = 'BenchLabelShipmentNotFoundError';
  }
}

/** The shipment named on the shipment-scoped route does not exist (controller: 404). */
export class LabelShipmentNotFoundError extends Error {
  constructor(public readonly shipmentId: string) {
    super(`Shipment ${shipmentId} not found`);
    this.name = 'LabelShipmentNotFoundError';
  }
}

/**
 * What a replacement needs to know about WHERE it runs, whichever door it came through. The work-scoped route builds
 * it from the work, the shipment-scoped route from the shipment; everything after that is the same code, so the two
 * cannot validate, refuse, lock or report differently.
 */
interface ReplaceContext {
  readonly orderId: string;
  /** The fulfilment work the new shipment is linked to; `null` for a shipment bought outside any work. */
  readonly workId: string | null;
  /** The connection whose configured parcel template "keep the size" resolves against. */
  readonly executorConnectionId: string | null;
  /** Written into every log line; the work id or the shipment id. */
  readonly label: string;
  /** Re-read under the lock: the shipments the replacement may void, newest-first handling is the service's. */
  readonly loadShipments: () => Promise<readonly Shipment[]>;
  /** Re-checked under the lock; throws a `Refusal` when the box is already closed. */
  readonly assertOpen: () => Promise<void>;
}

/**
 * Long enough for cancel + a multi-second label purchase; released in `finally`.
 * The bound of the lock's protection, not of the operation - see the module
 * docblock's "Serialisation".
 */
export const BENCH_LABEL_REPLACE_LOCK_TTL_MS = 180_000;

export function benchLabelReplaceLockKey(workId: string): string {
  return `bench:label-replace:work:${workId}`;
}

/** Its own key: generating (no label yet) and replacing (a label exists) are exclusive states. */
export function benchLabelGenerateLockKey(workId: string): string {
  return `bench:label-generate:work:${workId}`;
}

const CAPABILITY = 'ShippingProviderManager';
const LIVE_STATUSES: readonly string[] = [
  SHIPMENT_STATUS.Draft,
  SHIPMENT_STATUS.Generated,
  SHIPMENT_STATUS.Dispatched,
];

class Refusal extends Error {
  constructor(public readonly reason: BenchReplaceLabelRefusalReason) {
    super(reason);
  }
}

@Injectable()
export class BenchLabelService implements IBenchLabelService {
  private readonly logger = new Logger(BenchLabelService.name);

  constructor(
    @Inject(BENCH_PARCEL_SERVICE_TOKEN) private readonly parcels: IBenchParcelService,
    @Inject(SHIPMENT_QUERY_SERVICE_TOKEN) private readonly shipments: IShipmentQueryService,
    @Inject(SHIPMENT_CANCELLATION_SERVICE_TOKEN)
    private readonly cancellation: IShipmentCancellationService,
    @Inject(SHIPMENT_DISPATCH_SERVICE_TOKEN) private readonly dispatch: IShipmentDispatchService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN) private readonly orderRecords: IOrderRecordService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN) private readonly integrations: IIntegrationsService,
    @Inject(SYNC_LOCK_TOKEN) private readonly lock: SyncLockPort,
    @Inject(AUTO_DISPATCH_PLAN_CONTEXT_LOADER_TOKEN)
    private readonly planContext: IAutoDispatchPlanContextLoader
  ) {}

  async generateLabel(input: BenchGenerateLabelInput): Promise<BenchGenerateLabelResult> {
    // Scoping first: a work outside this bench answers 404 before anything else.
    const work = await this.parcels.getWorkForDocuments(input.workId);

    const lockKey = benchLabelGenerateLockKey(work.id);
    const token = await this.lock.acquire(lockKey, BENCH_LABEL_REPLACE_LOCK_TTL_MS);
    if (!token) {
      return { outcome: 'refused', reason: 'generate-in-progress' };
    }
    try {
      return await this.generateLocked(work, input);
    } finally {
      try {
        await this.lock.release(lockKey, token);
      } catch (releaseError) {
        this.logger.warn(
          `Failed to release ${lockKey}: ` +
            `${releaseError instanceof Error ? releaseError.message : String(releaseError)}`
        );
      }
    }
  }

  private async generateLocked(
    work: FulfillmentWorkView,
    input: BenchGenerateLabelInput
  ): Promise<BenchGenerateLabelResult> {
    const refuse = (reason: BenchGenerateLabelRefusalReason): BenchGenerateLabelResult => ({
      outcome: 'refused',
      reason,
    });

    // The holder's own settings: the same connection the automatic path reads.
    if (!work.assignedConnectionId) return refuse('holder-unresolved');
    let holderConfig;
    try {
      holderConfig = (await this.integrations.getAdapter(work.assignedConnectionId)).connection
        .config;
    } catch (error) {
      this.logger.warn(
        `bench_label_generate_holder_unresolved workId=${work.id}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      return refuse('holder-unresolved');
    }

    // With auto-dispatch on, the label is bought for this work by the job; a
    // manual buy here would race it. The bench route exists for the OFF case.
    if (readAutoDispatchConfig(holderConfig).enabled) return refuse('auto-dispatch-on');

    // "Buy at most once", the handler's own guard: a shipment that reached the
    // provider. A row that never got a provider id is not a label.
    const byWork = await this.shipments.findByFulfillmentWorkIds([work.id], 'outbound');
    if ((byWork.get(work.id) ?? []).some((shipment) => shipment.providerShipmentId !== null)) {
      return refuse('already-has-label');
    }

    const context = await this.planContext.load(work);
    if (context === null || context.order === null) return refuse('order-unreadable');

    // The decision, once: the same function the worker handler and the settings
    // preview use. The parcel defaults are read regardless of `enabled`.
    const plan = planAutoDispatch({
      lines: work.lines,
      variantWeightGrams: context.variantWeightGrams,
      parcelProfile: context.parcelProfile,
      config: readAutoDispatchParcelDefaults(holderConfig),
      order: context.order,
      requirementsFor: context.requirementsFor,
    });
    if (plan.kind === 'refused') return refuse(plan.reason);

    const dispatchInput: ShipmentDispatchInput = {
      sourceConnectionId: context.record.sourceConnectionId,
      sourceDeliveryMethodId: context.record.sourceDeliveryMethodId,
      deliveryIntent: plan.deliveryIntent,
      paczkomatId: plan.paczkomatId,
      orderId: work.orderId,
      recipient: plan.recipient,
      parcel: plan.parcel,
      fulfillmentWorkId: work.id,
    };

    try {
      const result = await this.dispatch.dispatch(dispatchInput);
      if (result.kind !== 'dispatched') return refuse('no-label-processor');
      this.logger.log(
        `bench_label_generated workId=${work.id} shipmentId=${result.shipment.id} ` +
          `actor=${input.actorUserId}`
      );
      return { outcome: 'generated', shipmentId: result.shipment.id };
    } catch (error) {
      if (
        error instanceof OrderNotDispatchablePaymentStatusException ||
        error instanceof OrderNotDispatchableHeldException
      ) {
        return refuse('work-not-eligible');
      }
      if (error instanceof UndispatchableResolutionException) return refuse('no-delivery-method');
      if (error instanceof FulfillmentWorkDispatchConflictException) {
        return refuse('shipment-claimed-by-sibling-work');
      }
      // Another purchase for this order is running (an operator's, or the job's).
      if (error instanceof ShipmentDispatchContendedException) {
        return refuse('generate-in-progress');
      }
      // `dispatch()` persists a `failed` shipment row for a label-generation
      // error; that row is the trace the office reads. Never silent.
      this.logger.error(
        `bench_label_generate_failed workId=${work.id} actor=${input.actorUserId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      if (isWriteOutcomeUnknown(error)) return refuse('outcome-unknown');
      // The worker handler's line between "no" and "not now".
      if (error instanceof ShippingProviderRejectionException) {
        return refuse(
          deriveRetryabilityClass(error.providerCode) === 'transient'
            ? 'carrier-unavailable'
            : 'carrier-refused'
        );
      }
      // Anything else is not an answer from the carrier, so it must not read as one.
      throw error;
    }
  }

  async replaceLabel(input: BenchReplaceLabelInput): Promise<BenchReplaceLabelResult> {
    // Scoping first: a work outside this bench answers 404 before anything else.
    const work = await this.parcels.getWorkForDocuments(input.workId);
    return this.runReplace(
      {
        orderId: work.orderId,
        workId: work.id,
        executorConnectionId: work.assignedConnectionId ?? null,
        label: `workId=${work.id}`,
        loadShipments: async () => {
          const byWork = await this.shipments.findByFulfillmentWorkIds([work.id], 'outbound');
          return byWork.get(work.id) ?? [];
        },
        assertOpen: async () => {
          // Re-read under the lock: the state that matters may have moved while we waited.
          const fresh = await this.parcels.getWorkForDocuments(work.id);
          if (fresh.completedAt !== null) throw new Refusal('parcel-completed');
        },
      },
      work.id,
      input.parcel,
      input.actorUserId
    );
  }

  /**
   * The same replacement, reached from the order page by SHIPMENT id (admin and operator only, never the bench).
   * There is no bench to scope it to, so the shipment is the scope: its own order supplies the recipient, its own
   * connection the configured size. The lock is the work's when the shipment belongs to one, so this door and the
   * bench's exclude each other.
   */
  async replaceLabelForShipment(input: {
    readonly shipmentId: string;
    readonly parcel: BenchReplaceLabelParcel;
    readonly actorUserId: string;
  }): Promise<BenchReplaceLabelResult> {
    const shipment = await this.shipments.getById(input.shipmentId);
    if (shipment === null) throw new LabelShipmentNotFoundError(input.shipmentId);
    return this.runReplace(
      {
        orderId: shipment.orderId,
        workId: shipment.fulfillmentWorkId ?? null,
        executorConnectionId: shipment.connectionId,
        label: `via=shipment`,
        loadShipments: async () => this.shipments.getOutboundByOrderId(shipment.orderId),
        assertOpen: () => Promise.resolve(),
      },
      shipment.fulfillmentWorkId ?? `shipment:${shipment.id}`,
      input.parcel,
      input.actorUserId
    );
  }

  private async runReplace(
    ctx: ReplaceContext,
    lockId: string,
    parcel: BenchReplaceLabelParcel,
    actorUserId: string
  ): Promise<BenchReplaceLabelResult> {
    const lockKey = benchLabelReplaceLockKey(lockId);
    const token = await this.lock.acquire(lockKey, BENCH_LABEL_REPLACE_LOCK_TTL_MS);
    if (!token) {
      return { outcome: 'refused', reason: 'replace-in-progress' };
    }
    try {
      return await this.replaceLocked(ctx, parcel, actorUserId);
    } catch (error) {
      if (error instanceof Refusal) {
        return { outcome: 'refused', reason: error.reason };
      }
      throw error;
    } finally {
      try {
        await this.lock.release(lockKey, token);
      } catch (releaseError) {
        this.logger.warn(
          `Failed to release ${lockKey}: ` +
            `${releaseError instanceof Error ? releaseError.message : String(releaseError)}`
        );
      }
    }
  }

  private async replaceLocked(
    ctx: ReplaceContext,
    parcelBody: BenchReplaceLabelParcel,
    actorUserId: string
  ): Promise<BenchReplaceLabelResult> {
    await ctx.assertOpen();

    const all = await ctx.loadShipments();
    if (all.length === 0) {
      throw ctx.workId !== null
        ? new BenchLabelShipmentNotFoundError(ctx.workId)
        : new LabelShipmentNotFoundError(ctx.label);
    }

    const current = this.pickCurrent(all);

    // Everything below that can refuse runs BEFORE the cancel.
    await this.assertCancellable(current);
    const dispatchInput = await this.buildDispatchInput(ctx, parcelBody);

    // Only "keep the current size" resolves a template the packer did not name.
    const keptTemplate =
      parcelBody.kind === 'weight' ? dispatchInput.parcel.template ?? null : null;

    let cancelled: ShipmentCancellationResult;
    try {
      cancelled = await this.cancellation.cancel(current.id);
    } catch (error) {
      // In doubt: the carrier may or may not have voided it. No re-buy.
      this.logger.error(
        `bench_label_void_in_doubt ${ctx.label} shipmentId=${current.id} ` +
          `actor=${actorUserId}: ${error instanceof Error ? error.message : String(error)}`
      );
      return {
        outcome: 'cancelled-not-replaced',
        cancelledShipmentId: current.id,
        // The state the cancel was attempted from, as the cancellation itself would report it.
        cancelledAfterDispatch: current.status === SHIPMENT_STATUS.Dispatched,
        voidState: 'in-doubt',
        keptTemplate,
      };
    }
    this.logger.log(
      `bench_label_cancelled ${ctx.label} shipmentId=${current.id} actor=${actorUserId}`
    );

    try {
      const result = await this.dispatch.dispatch(dispatchInput);
      if (result.kind !== 'dispatched') {
        // The re-route resolved to a processor that buys no label: the old one is void.
        this.logger.error(
          `bench_label_cancelled_not_replaced ${ctx.label} cancelled=${current.id} ` +
            `actor=${actorUserId} reason=no-label-processor`
        );
        return this.notReplaced(cancelled, keptTemplate);
      }
      this.logger.log(
        `bench_label_replaced ${ctx.label} old=${current.id} new=${result.shipment.id} ` +
          `actor=${actorUserId} parcel=${JSON.stringify(dispatchInput.parcel)}`
      );
      return {
        outcome: 'replaced',
        cancelledShipmentId: cancelled.shipment.id,
        newShipmentId: result.shipment.id,
        cancelledAfterDispatch: cancelled.cancelledAfterDispatch,
        keptTemplate,
      };
    } catch (error) {
      // dispatch() persists a `failed` shipment row for a label-generation
      // error; that row is the trace the office reads. Never silent.
      this.logger.error(
        `bench_label_cancelled_not_replaced ${ctx.label} cancelled=${current.id} ` +
          `actor=${actorUserId}: ${error instanceof Error ? error.message : String(error)}`
      );
      return this.notReplaced(cancelled, keptTemplate);
    }
  }

  private notReplaced(
    cancelled: ShipmentCancellationResult,
    keptTemplate: string | null
  ): BenchReplaceLabelResult {
    return {
      outcome: 'cancelled-not-replaced',
      cancelledShipmentId: cancelled.shipment.id,
      cancelledAfterDispatch: cancelled.cancelledAfterDispatch,
      voidState: 'confirmed',
      keptTemplate,
    };
  }

  /** Newest labelled, still-live shipment; refuses when there is none. */
  private pickCurrent(all: readonly Shipment[]): Shipment {
    const labelled = all
      .filter((s) => s.providerShipmentId !== null)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const live = labelled.find((s) => LIVE_STATUSES.includes(s.status));
    if (live) return live;
    if (
      labelled.some(
        (s) => s.status === SHIPMENT_STATUS.InTransit || s.status === SHIPMENT_STATUS.Delivered
      )
    ) {
      throw new Refusal('already-handed-over');
    }
    throw new Refusal('no-label');
  }

  private async assertCancellable(shipment: Shipment): Promise<void> {
    let adapter: ShippingProviderManagerPort;
    try {
      adapter = await this.integrations.getCapabilityAdapter<ShippingProviderManagerPort>(
        shipment.connectionId,
        CAPABILITY
      );
    } catch (error) {
      // Structural (no such capability on this connection) vs transient (the
      // connection is disabled or its credentials do not resolve right now).
      // `CapabilityNotEnabledException` extends the not-supported one.
      if (error instanceof CapabilityNotSupportedException) throw new Refusal('cannot-cancel');
      this.logger.warn(
        `bench_label_adapter_unresolved shipmentId=${shipment.id} connection=${shipment.connectionId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      throw new Refusal('adapter-unresolved');
    }
    if (!isShipmentCanceller(adapter)) throw new Refusal('cannot-cancel');
  }

  private async buildDispatchInput(
    ctx: ReplaceContext,
    body: BenchReplaceLabelParcel
  ): Promise<ShipmentDispatchInput> {
    const parcel = await this.resolveParcel(ctx, body);

    const record = await this.orderRecords.getOrderRecord(ctx.orderId);
    if (record === null) throw new Refusal('recipient-unavailable');
    let order;
    try {
      order = orderFromReadySnapshot(record, { requireBuyer: false });
    } catch (error) {
      if (error instanceof OrderSnapshotUnavailableError) throw new Refusal('recipient-unavailable');
      throw error;
    }
    const { deliveryIntent, recipient, paczkomatId } = resolveOrderDispatchTarget(order);
    if (recipient === null) throw new Refusal('recipient-unavailable');

    return {
      sourceConnectionId: record.sourceConnectionId,
      sourceDeliveryMethodId: record.sourceDeliveryMethodId,
      deliveryIntent,
      paczkomatId,
      orderId: ctx.orderId,
      recipient,
      parcel,
      ...(ctx.workId !== null ? { fulfillmentWorkId: ctx.workId } : {}),
    };
  }

  private async resolveParcel(
    ctx: ReplaceContext,
    body: BenchReplaceLabelParcel
  ): Promise<ShipmentParcel> {
    switch (body.kind) {
      case 'template':
        return { template: body.template };
      case 'box':
        return {
          dimensions: { length: body.lengthMm, width: body.widthMm, height: body.heightMm },
          weightGrams: body.weightGrams,
        };
      case 'weight': {
        // "Keep the current size": a shipment does not persist its parcel, so the
        // size is the executor connection's configured template. Without one there
        // is no size to keep and cancelling would only strand the order.
        const template = await this.configuredTemplate(ctx);
        if (!template) throw new Refusal('parcel-size-unknown');
        return { template, weightGrams: body.weightGrams };
      }
    }
  }

  private async configuredTemplate(ctx: ReplaceContext): Promise<string | undefined> {
    if (!ctx.executorConnectionId) return undefined;
    try {
      const { connection } = await this.integrations.getAdapter(ctx.executorConnectionId);
      return readAutoDispatchConfig(connection.config).parcelTemplate;
    } catch {
      return undefined;
    }
  }
}
