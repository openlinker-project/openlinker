/**
 * Courier Pickup Service (#831)
 *
 * The intent is persisted (`draft`) before the carrier is called, and the
 * pickup id is the reference the adapter sends. A booking that got no answer
 * (`failed`, or a `draft` cut off around the call) may exist at the carrier,
 * so it is sent again only where the adapter declares `bookingIsIdempotent`
 * (the carrier dedupes on an id derived from the reference). Elsewhere a
 * resend could book a second courier: `retry` refuses, and the operator
 * checks the carrier's panel before abandoning the booking.
 *
 * Outcome of a carrier call, by the rejection code's shape:
 * - transient (5xx, timeout) -> `failed`: in doubt, never shown as a refusal;
 * - auth -> `failed`, and the error is rethrown (the connection needs fixing);
 * - anything else -> `refused`, with the carrier's message.
 *
 * A `requested` answer is followed by `shipping.courierPickup.statusPoll`
 * on a short ladder; the operator can also ask again.
 *
 * @module libs/core/src/shipping/application/services
 * @implements {ICourierPickupService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import { formatInternalId } from '@openlinker/core/identifier-mapping';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import { SYNC_JOB_QUEUE_TOKEN, type SyncJobQueuePort } from '@openlinker/core/sync';

import type {
  BookCourierPickupInput,
  ICourierPickupService,
  PickupBatchInput,
  PickupCapabilities,
} from '../interfaces/courier-pickup.service.interface';
import type { CourierPickup } from '../../domain/entities/courier-pickup.entity';
import type { Shipment } from '../../domain/entities/shipment.entity';
import {
  CourierPickupNotFoundException,
  InvalidPickupBatchException,
  PickupCancellationNotSupportedException,
  PickupRetryNotSafeException,
  PickupSchedulingNotSupportedException,
} from '../../domain/exceptions/courier-pickup.exceptions';
import {
  rejectedProviderShipmentIdsOf,
  ShippingProviderRejectionException,
} from '../../domain/exceptions/shipping-provider-rejection.exception';
import { dropOffShippingMethodsOf } from '../../domain/ports/capabilities/drop-off-methods.capability';
import { expectsDispatchProtocol } from '../../domain/ports/capabilities/dispatch-protocol-reader.capability';
import { cancelsConfirmedPickup, isPickupCanceller } from '../../domain/ports/capabilities/pickup-canceller.capability';
import {
  isBookingIdempotent,
  isPickupScheduler,
  pickupAddressOf,
  pickupContactFieldsOf,
  type PickupScheduler,
} from '../../domain/ports/capabilities/pickup-scheduler.capability';
import {
  acceptsDayOnlyPickup,
  isPickupWindowProposer,
} from '../../domain/ports/capabilities/pickup-window-proposer.capability';
import { CourierPickupRepositoryPort } from '../../domain/ports/courier-pickup-repository.port';
import { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type { ShippingProviderManagerPort } from '../../domain/ports/shipping-provider-manager.port';
import { deriveRetryabilityClass } from '../../domain/provider-code-retryability';
import {
  COURIER_PICKUP_POLL_DELAYS_SECONDS,
  MAX_PICKUP_PARCELS,
  type CourierPickupStatus,
  type BookPickupInput,
  type PickupBookingSnapshot,
  type PickupParcelSummary,
  type PickupWindow,
  type PickupWindowsAnswer,
} from '../../domain/types/courier-pickup.types';
import { SHIPMENT_STATUS } from '../../domain/types/shipment-status.types';
import { COURIER_PICKUP_REPOSITORY_TOKEN, SHIPMENT_REPOSITORY_TOKEN } from '../../shipping.tokens';

const SHIPPING_PROVIDER_MANAGER_CAPABILITY = 'ShippingProviderManager';
/**
 * A booking still `draft` this long after its last write was cut off around the
 * carrier call (a restart): whether the carrier got it is unknown, as for `failed`.
 */
const STUCK_DRAFT_MS = 2 * 60 * 1000;

function isStuckDraft(pickup: CourierPickup, now = Date.now()): boolean {
  return pickup.status === 'draft' && now - pickup.updatedAt.getTime() > STUCK_DRAFT_MS;
}
const PICKABLE_STATUSES: ReadonlySet<string> = new Set([
  SHIPMENT_STATUS.Generated,
  SHIPMENT_STATUS.Dispatched,
]);

interface PickupBatch {
  shipments: Shipment[];
  carrier: string | null;
  parcels: PickupParcelSummary;
}

@Injectable()
export class CourierPickupService implements ICourierPickupService {
  private readonly logger = new Logger(CourierPickupService.name);

  constructor(
    @Inject(COURIER_PICKUP_REPOSITORY_TOKEN)
    private readonly pickups: CourierPickupRepositoryPort,
    @Inject(SHIPMENT_REPOSITORY_TOKEN)
    private readonly shipments: ShipmentRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(SYNC_JOB_QUEUE_TOKEN)
    private readonly jobQueue: SyncJobQueuePort,
  ) {}

  async describeCapabilities(connectionId: string, carrier: string | null = null): Promise<PickupCapabilities> {
    const adapter = await this.adapterFor(connectionId);
    return {
      canBook: isPickupScheduler(adapter),
      proposesWindows: isPickupWindowProposer(adapter),
      canCancel: isPickupCanceller(adapter),
      canCancelConfirmed: cancelsConfirmedPickup(adapter),
      issuesProtocol: expectsDispatchProtocol(adapter, carrier),
      dropOffMethods: [...dropOffShippingMethodsOf(adapter)],
      pickupAddress: pickupAddressOf(adapter),
      acceptsPhone: pickupContactFieldsOf(adapter).phone,
      acceptsNote: pickupContactFieldsOf(adapter).note,
      canRetryBooking: isBookingIdempotent(adapter),
    };
  }

  async listWindows(input: PickupBatchInput): Promise<PickupWindowsAnswer> {
    const batch = await this.loadBatch(input.connectionId, input.shipmentIds);
    const adapter = await this.adapterFor(input.connectionId);
    refuseDropOff(adapter, batch.shipments);
    if (!isPickupWindowProposer(adapter)) return { windows: [], dayOnly: true };
    const windows = await adapter.listPickupWindows({
      providerShipmentIds: batch.shipments.map((s) => s.providerShipmentId as string),
      parcels: batch.parcels,
      readyDate: input.readyDate,
    });
    return { windows: [...windows], dayOnly: windows.length === 0 && acceptsDayOnlyPickup(adapter, batch.carrier) };
  }

  async book(input: BookCourierPickupInput): Promise<CourierPickup> {
    const batch = await this.loadBatch(input.connectionId, input.shipmentIds);
    const adapter = await this.adapterFor(input.connectionId);
    if (!isPickupScheduler(adapter)) {
      throw new PickupSchedulingNotSupportedException(input.connectionId);
    }
    refuseDropOff(adapter, batch.shipments);
    // A carrier that proposes windows may still take a day alone when it gave
    // none for it (InPost on Allegro); with neither there is nothing to ask for.
    if (
      isPickupWindowProposer(adapter) &&
      input.window === null &&
      (input.readyDate === null || !acceptsDayOnlyPickup(adapter, batch.carrier))
    ) {
      throw new InvalidPickupBatchException('this carrier needs a pickup window to be chosen');
    }

    const pickup = await this.pickups.create({
      id: formatInternalId('CourierPickup'),
      connectionId: input.connectionId,
      carrier: batch.carrier,
      shipmentIds: batch.shipments.map((s) => s.id),
      window: input.window,
      readyDate: input.window ? null : input.readyDate,
      createdByUserId: input.actorUserId,
      createdAt: new Date(),
    });
    // shortcut: the phone and note are not stored, so a retry of this booking goes
    // without them; store them on the pickup if a carrier ever needs them to accept.
    const accepts = pickupContactFieldsOf(adapter);
    const phone = accepts.phone ? input.contactPhone?.trim() || null : null;
    const note = accepts.note ? input.note?.trim() || null : null;
    return this.callCarrier(adapter, pickup, batch, input.window, input.readyDate, ['draft'], {
      ...(phone || note ? { contact: { phone, note } } : {}),
    });
  }

  async retry(pickupId: string): Promise<CourierPickup> {
    const pickup = await this.require(pickupId);
    if (pickup.status !== 'failed' && !isStuckDraft(pickup)) return pickup;
    const batch = await this.loadBatch(pickup.connectionId, [...pickup.shipmentIds], pickupId);
    const adapter = await this.adapterFor(pickup.connectionId);
    if (!isPickupScheduler(adapter)) {
      throw new PickupSchedulingNotSupportedException(pickup.connectionId);
    }
    // The first call may have reached the carrier; only a carrier that dedupes the reference is asked twice.
    if (!isBookingIdempotent(adapter)) {
      throw new PickupRetryNotSafeException(pickup.id, pickup.connectionId);
    }
    return this.callCarrier(adapter, pickup, batch, pickup.window, pickup.readyDate, [pickup.status]);
  }

  async refreshStatus(pickupId: string): Promise<CourierPickup> {
    const pickup = await this.require(pickupId);
    if (pickup.status !== 'requested') return pickup;
    const adapter = await this.adapterFor(pickup.connectionId);
    if (!isPickupScheduler(adapter)) return pickup;
    const snapshot = await adapter.getPickupStatus({
      ref: { commandId: pickup.providerCommandId, pickupId: pickup.providerPickupId },
    });
    await this.applySnapshot(pickup.id, ['requested'], snapshot, pickup.shipmentIds);
    return this.require(pickupId);
  }

  async cancel(pickupId: string): Promise<CourierPickup> {
    const pickup = await this.require(pickupId);
    if (pickup.status === 'failed' || pickup.status === 'draft') {
      await this.pickups.transition(pickupId, ['failed', 'draft'], { status: 'cancelled' });
      return this.require(pickupId);
    }
    if (pickup.status !== 'requested' && pickup.status !== 'confirmed') return pickup;
    const adapter = await this.adapterFor(pickup.connectionId);
    if (!isPickupCanceller(adapter)) {
      throw new PickupCancellationNotSupportedException(pickup.connectionId);
    }
    // Asking anyway only returns the carrier's own "no such operation" (Furgonetka, 2026-12-15).
    if (pickup.status === 'confirmed' && !cancelsConfirmedPickup(adapter)) {
      throw new PickupCancellationNotSupportedException(pickup.connectionId);
    }
    await adapter.cancelPickup({
      ref: { commandId: pickup.providerCommandId, pickupId: pickup.providerPickupId },
    });
    await this.pickups.transition(pickupId, ['requested', 'confirmed'], { status: 'cancelled' });
    return this.require(pickupId);
  }

  /**
   * The courier never came. OpenLinker records it and frees the parcels for a
   * new booking; the carrier is not told (no carrier has an operation for it).
   * A `requested` booking the carrier never answered can be missed too, so it
   * does not hold its parcels past its time on a carrier that cannot cancel.
   */
  async markMissed(pickupId: string): Promise<CourierPickup> {
    const pickup = await this.require(pickupId);
    if (pickup.status !== 'confirmed' && pickup.status !== 'requested') return pickup;
    await this.pickups.transition(pickupId, ['confirmed', 'requested'], { status: 'missed' });
    return this.require(pickupId);
  }

  listPickups(connectionId: string, since: Date): Promise<CourierPickup[]> {
    return this.pickups.listByConnection(connectionId, since);
  }

  async pollStatus(pickupId: string, attempt: number): Promise<CourierPickup> {
    const pickup = await this.refreshStatus(pickupId);
    // Past the last rung the pickup stays `requested` and visible; "Check again" still works.
    if (pickup.status === 'requested') await this.enqueuePoll(pickup, attempt + 1);
    return pickup;
  }

  private async callCarrier(
    adapter: ShippingProviderManagerPort & PickupScheduler,
    pickup: CourierPickup,
    batch: PickupBatch,
    window: PickupWindow | null,
    readyDate: string | null,
    from: CourierPickupStatus[],
    extra: Pick<BookPickupInput, 'contact'> = {},
  ): Promise<CourierPickup> {
    let snapshot: PickupBookingSnapshot;
    try {
      snapshot = await adapter.bookPickup({
        providerShipmentIds: batch.shipments.map((s) => s.providerShipmentId as string),
        parcels: batch.parcels,
        readyDate,
        window,
        reference: pickup.id,
        ...extra,
      });
    } catch (error) {
      await this.recordFailure(pickup.id, from, error, batch.shipments);
      return this.require(pickup.id);
    }
    await this.applySnapshot(pickup.id, from, snapshot, batch.shipments);
    const result = await this.require(pickup.id);
    if (result.status === 'requested') await this.enqueuePoll(result, 1);
    return result;
  }

  private async recordFailure(
    id: string,
    from: CourierPickupStatus[],
    error: unknown,
    shipments: readonly Shipment[],
  ): Promise<void> {
    if (error instanceof ShippingProviderRejectionException) {
      const kind = deriveRetryabilityClass(error.providerCode);
      const status = kind === 'transient' || kind === 'auth' ? 'failed' : 'refused';
      // The carrier's own ids back to OpenLinker's, so the screen can mark those parcels.
      const named = new Set(rejectedProviderShipmentIdsOf(error));
      await this.pickups.transition(id, from, {
        status,
        providerCode: error.providerCode,
        errorMessage: error.message,
        rejectedShipmentIds: shipments.filter((s) => named.has(s.providerShipmentId ?? '')).map((s) => s.id),
      });
      if (kind === 'auth') throw error;
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    this.logger.warn(`courier_pickup_call_failed pickupId=${id}: ${message}`);
    await this.pickups.transition(id, from, { status: 'failed', errorMessage: message });
    throw error;
  }

  private async applySnapshot(
    id: string,
    from: CourierPickupStatus[],
    snapshot: PickupBookingSnapshot,
    parcels: readonly Shipment[] | readonly string[],
  ): Promise<void> {
    const left = await this.leftOut(snapshot, parcels);
    await this.pickups.transition(id, from, {
      ...(left.length > 0 ? { rejectedShipmentIds: left, providerCode: snapshot.rejectionCode ?? null } : {}),
      status: snapshot.status,
      providerCommandId: snapshot.ref.commandId,
      providerPickupId: snapshot.ref.pickupId,
      carrierPickupReference: snapshot.carrierPickupReference,
      ...(snapshot.window ? { window: snapshot.window } : {}),
      errorMessage: snapshot.refusalReason,
    });
  }

  /** The OpenLinker ids of the parcels a partly booked snapshot left out; none otherwise. */
  private async leftOut(
    snapshot: PickupBookingSnapshot,
    parcels: readonly Shipment[] | readonly string[],
  ): Promise<string[]> {
    if (snapshot.status !== 'confirmed' || !snapshot.bookedProviderShipmentIds) return [];
    const shipments =
      parcels.length > 0 && typeof parcels[0] === 'string'
        ? await this.shipments.findByIds(parcels as readonly string[])
        : (parcels as readonly Shipment[]);
    const booked = new Set(snapshot.bookedProviderShipmentIds);
    return shipments.filter((s) => !booked.has(s.providerShipmentId ?? '')).map((s) => s.id);
  }

  private async enqueuePoll(pickup: CourierPickup, attempt: number): Promise<void> {
    const delaySeconds = COURIER_PICKUP_POLL_DELAYS_SECONDS[attempt - 1];
    if (delaySeconds === undefined) return;
    try {
      await this.jobQueue.enqueue({
        type: 'shipping.courierPickup.statusPoll',
        connectionId: pickup.connectionId,
        payload: { schemaVersion: 1, courierPickupId: pickup.id, attempt },
        options: {
          dedupeKey: `shipping:courierPickup:${pickup.id}:poll:${attempt}`,
          delayMs: delaySeconds * 1000,
        },
      });
    } catch (error) {
      this.logger.warn(
        `courier_pickup_poll_enqueue_failed pickupId=${pickup.id}: ` +
          `${error instanceof Error ? error.message : String(error)}. "Check again" is the remaining route.`,
      );
    }
  }

  private async loadBatch(connectionId: string, ids: string[], ownPickupId?: string): Promise<PickupBatch> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) throw new InvalidPickupBatchException('no shipments provided');
    if (unique.length > MAX_PICKUP_PARCELS) {
      throw new InvalidPickupBatchException(`at most ${MAX_PICKUP_PARCELS} parcels per pickup`);
    }
    const shipments: Shipment[] = [];
    for (const id of unique) {
      const shipment = await this.shipments.findById(id);
      if (!shipment || shipment.connectionId !== connectionId) {
        throw new InvalidPickupBatchException(`shipment ${id} is not a parcel of this carrier account`);
      }
      // A retry re-reads its own parcels, which may have moved on since.
      if (
        ownPickupId === undefined &&
        (shipment.direction !== 'outbound' ||
          shipment.providerShipmentId === null ||
          !PICKABLE_STATUSES.has(shipment.status))
      ) {
        throw new InvalidPickupBatchException(`shipment ${id} has no label waiting for a courier`);
      }
      shipments.push(shipment);
    }
    const carriers = new Set(shipments.map((s) => s.carrier).filter((c): c is string => c !== null));
    if (carriers.size > 1) {
      throw new InvalidPickupBatchException('one courier visit serves one carrier; split the parcels by carrier');
    }
    const weights = shipments.map((s) => s.parcel?.weightGrams ?? null);
    return {
      shipments,
      carrier: carriers.size === 1 ? [...carriers][0] ?? null : null,
      parcels: {
        parcelCount: shipments.length,
        totalWeightGrams: weights.every((w): w is number => w !== null)
          ? weights.reduce((sum, w) => sum + w, 0)
          : null,
        maxParcelWeightGrams: weights.every((w): w is number => w !== null) ? Math.max(0, ...weights) : null,
      },
    };
  }

  private adapterFor(connectionId: string): Promise<ShippingProviderManagerPort> {
    return this.integrations.getCapabilityAdapter<ShippingProviderManagerPort>(
      connectionId,
      SHIPPING_PROVIDER_MANAGER_CAPABILITY,
    );
  }

  private async require(pickupId: string): Promise<CourierPickup> {
    const pickup = await this.pickups.findById(pickupId);
    if (!pickup) throw new CourierPickupNotFoundException(pickupId);
    return pickup;
  }
}

/** No courier collects a parcel the seller drops off at a locker; InPost refuses the order after the fact. */
function refuseDropOff(adapter: unknown, shipments: readonly Shipment[]): void {
  const dropOff = new Set<string>(dropOffShippingMethodsOf(adapter));
  const dropped = shipments.filter((s) => dropOff.has(s.shippingMethod));
  if (dropped.length > 0) {
    throw new InvalidPickupBatchException(
      `${dropped.map((s) => s.id).join(', ')}: the seller drops these parcels off at a locker or point; no courier collects them`,
    );
  }
}
