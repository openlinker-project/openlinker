/**
 * Shipment Status Sync Service
 *
 * Cursor-based poll over OL's own `Shipment`s for one shipping-provider
 * connection (#838). For each non-terminal shipment it (1) reads the carrier's
 * `TrackingSnapshot` via `ShippingProviderManagerPort.getTracking`, (2) builds
 * a patch reflecting carrier reality (status into terminal states +
 * trackingNumber backfill), and (3) relays a newly-arrived waybill to **every**
 * participant of the order — the source marketplace included — through the
 * single role-agnostic `OrderStatusWriteback` lifecycle relay (#1168 / ADR-027).
 * The same relay fires a `delivered` event on the delivered transition
 * (#3526), and since #3506 (G02-7) a `delivered` relay that did not land is
 * RE-DRIVEN on later ticks — see `relayDeliveredToParticipants` and
 * `redriveOwedDeliveredRelays`.
 *
 * Mirrors `OfferStatusSyncService` (#816): the service returns scan stats; the
 * caller (worker handler) advances the persisted `connection_cursors` offset.
 *
 * **Why the relay, not a destination push (#1947).** Until this change step (3)
 * resolved `record.syncStatus` + `OrderProcessorManager`/`OrderFulfillmentUpdater`
 * — destinations only. A source adapter (Allegro, Erli) implements neither, so a
 * waybill minted *after* the operator dispatched could never reach the
 * marketplace: it showed the order as shipped while still asking the seller to
 * add tracking numbers, permanently. This was the last pre-#1168 destination-only
 * writer. Destinations lose nothing by the swap — both shop adapters'
 * `write({type:'dispatched'})` delegates verbatim to
 * `updateFulfillment({status:'shipped', trackingNumber})`.
 *
 * **The two roles of `trackingNumber` are now split.** It used to be both the
 * data and the retry marker for every participant, which forced a choice between
 * re-driving the source's non-idempotent waybill POST on every tick and
 * permanently losing the number. So:
 *
 * - `Shipment.trackingNumber` is DATA — persisted whenever the source relay did
 *   not fail. Destination failures stay best-effort and never withhold it.
 * - `Shipment.waybillRelayedAt` is the source-relay CLAIM — taken conditionally,
 *   released on failure. At-most-once is a database fact, and the conditional
 *   claim is also what serializes the poll against the carrier webhook (both
 *   observe the same null→value transition with no lock between them).
 *
 * Generalised per-destination notify state remains #861; this single marker is
 * the first row of that model.
 *
 * **The dispatched-gate stays, and the carrier can now open it (#4465)**: while
 * a shipment is `generated`, only the data field is backfilled here -
 * `ShipmentDispatchNotificationService` owns the `generated -> dispatched`
 * transition and its own at-most-once notify. What changed is that a carrier
 * reporting the pickup (`dispatched` or `in-transit` in the snapshot) now CALLS
 * that service as the handover moment, so a channel waiting for the courier is
 * told without anyone clicking "Mark dispatched".
 *
 * @module libs/core/src/shipping/application/services
 * @implements {IShipmentStatusSyncService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import {
  type IIntegrationsService,
  INTEGRATIONS_SERVICE_TOKEN,
} from '@openlinker/core/integrations';
import {
  type IOrderLifecycleRelayService,
  ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN,
} from '@openlinker/core/orders';
import { type ISyncCursorsService, SYNC_CURSORS_SERVICE_TOKEN } from '@openlinker/core/sync';

import type { IShipmentStatusSyncService } from '../interfaces/shipment-status-sync.service.interface';
import { IShipmentDispatchNotificationService } from '../interfaces/shipment-dispatch-notification.service.interface';
import { IOrderFulfillmentProjectionService } from '../interfaces/order-fulfillment-projection.service.interface';
import { ICourierHandoverService } from '../interfaces/courier-handover.service.interface';
import { resolveCarrierHint } from './resolve-carrier-hint';
import { relaysToParticipants } from '../../domain/types/shipment-label-reason.types';
import { relayWaybillUnderClaim, type WaybillRelayOutcome } from './waybill-relay';
import {
  DELIVERED_RELAY_MAX_AGE_MS,
  DELIVERED_RELAY_MAX_FAILURES,
  DELIVERED_RELAY_REDRIVE_LIMIT,
  DELIVERED_RELAY_RETRY_AFTER_MS,
  type ShipmentStatusSyncOptions,
  type ShipmentStatusSyncResult,
} from '../types/shipment-status-sync.types';
import type { Shipment } from '../../domain/entities/shipment.entity';
import { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type { ShippingProviderManagerPort } from '../../domain/ports/shipping-provider-manager.port';
import type { TrackingSnapshot } from '../../domain/types/tracking-snapshot.types';
import {
  TRACKING_EXCEPTION_CODE_PREFIX,
  trackingExceptionProviderCode,
} from '../../domain/types/tracking-snapshot.types';
import type {
  ShipmentStatus} from '../../domain/types/shipment-status.types';
import {
  SHIPMENT_STATUS,
  TerminalShipmentStatusValues,
} from '../../domain/types/shipment-status.types';
import type { UpdateShipmentInput } from '../../domain/types/shipment.types';
import { isTrackingWaitOver } from '../../domain/shipped-announcement';
import {
  COURIER_HANDOVER_SERVICE_TOKEN,
  ORDER_FULFILLMENT_PROJECTION_SERVICE_TOKEN,
  SHIPMENT_DISPATCH_NOTIFICATION_SERVICE_TOKEN,
  SHIPMENT_REPOSITORY_TOKEN,
} from '../../shipping.tokens';

const SHIPPING_PROVIDER_MANAGER_CAPABILITY = 'ShippingProviderManager';

/**
 * Per-carrier cursor holding the instant the carrier-pickup notice was switched
 * on (#4465), written by migration 1966800000000. A `generated` shipment created
 * before it is never told on a pickup: on the first poll after the deploy, every
 * in-flight parcel the staff had marked shipped in the shop itself would
 * otherwise send its buyer a fresh "shipped" notice. No cursor (a carrier added
 * later) means no cutoff. The migration copies this string; keep them equal.
 */
export const CARRIER_HANDOVER_NOTICE_SINCE_CURSOR_KEY = 'shipping.carrierHandoverNotice.since';

/**
 * Statuses the scan visits — non-terminal, in the order the lifecycle
 * progresses. Excludes `draft` (no provider id yet) and the three terminals
 * (no further changes expected).
 */
const SCAN_STATUSES: readonly ShipmentStatus[] = [
  SHIPMENT_STATUS.Generated,
  SHIPMENT_STATUS.Dispatched,
  SHIPMENT_STATUS.InTransit,
];

/**
 * What a carrier reports once it physically has the parcel (#831). InPost,
 * DPD, DHL and Furgonetka map only a collection or drop-off scan to
 * `dispatched`; Allegro, whose shipment resource carries no scan, says so with
 * `scanned: false`.
 */
const CARRIER_HAS_PARCEL: ReadonlySet<ShipmentStatus> = new Set<ShipmentStatus>([
  SHIPMENT_STATUS.Dispatched,
  SHIPMENT_STATUS.InTransit,
  SHIPMENT_STATUS.Delivered,
]);

/**
 * Statuses from which the waybill relay is allowed. At `generated` we still
 * backfill `Shipment.trackingNumber` but defer notifying anyone to #837's
 * `notifyDispatched`, which owns that transition and its own at-most-once gate
 * (and which this service calls itself on a carrier-reported pickup, #4465).
 */
const PUSH_GATE_OPEN_FROM: readonly ShipmentStatus[] = [
  SHIPMENT_STATUS.Dispatched,
  SHIPMENT_STATUS.InTransit,
];

/**
 * What one `delivered` relay attempt achieved (#3506, G02-7).
 *
 * - `relayed` — every participant applied it or STRUCTURALLY declined it
 *   (no capability, a platform with no delivered state): nothing to retry.
 * - `failed` — a participant rejected it, could not be constructed
 *   (`adapter-unresolved`, transient by #1947's classification), or the relay
 *   threw before reaching anyone. Retried on a later tick.
 */
type DeliveredRelayOutcome = 'relayed' | 'failed';

@Injectable()
export class ShipmentStatusSyncService implements IShipmentStatusSyncService {
  private readonly logger = new Logger(ShipmentStatusSyncService.name);

  constructor(
    @Inject(SHIPMENT_REPOSITORY_TOKEN)
    private readonly shipments: ShipmentRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    // #1947: the waybill goes to every participant through the single
    // role-agnostic relay (ADR-027), which resolves targets from the Order
    // identifier mappings — so `IOrderRecordService` is no longer needed here.
    @Inject(ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN)
    private readonly orderLifecycleRelay: IOrderLifecycleRelayService,
    @Inject(ORDER_FULFILLMENT_PROJECTION_SERVICE_TOKEN)
    private readonly fulfillmentProjection: IOrderFulfillmentProjectionService,
    // #4465: a carrier-reported pickup is the handover moment.
    @Inject(SHIPMENT_DISPATCH_NOTIFICATION_SERVICE_TOKEN)
    private readonly dispatchNotification: IShipmentDispatchNotificationService,
    // #4465: the deploy-time cutoff for the carrier-pickup notice.
    @Inject(SYNC_CURSORS_SERVICE_TOKEN)
    private readonly cursors: ISyncCursorsService,
    // #831: a carrier-reported pickup takes the parcel off the handover desk.
    @Inject(COURIER_HANDOVER_SERVICE_TOKEN)
    private readonly courierHandovers: ICourierHandoverService,
  ) {}

  async sync(
    connectionId: string,
    options: ShipmentStatusSyncOptions,
  ): Promise<ShipmentStatusSyncResult> {
    const offset = options.offset ?? 0;
    const { limit } = options;

    const page = await this.shipments.findMany(
      // `direction` is passed EXPLICITLY rather than inherited (#2373):
      // `ShipmentFilters.direction` is optional so the operator-facing
      // `/shipments` list can show every cohort, which means this scan has to
      // state the one it polls.
      { connectionId, statuses: SCAN_STATUSES, direction: 'outbound' },
      { offset, limit },
    );

    let updated = 0;
    let propagated = 0;
    let failed = 0;

    let carrierAdapter: ShippingProviderManagerPort | null = null;

    for (const shipment of page.items) {
      if (!shipment.providerShipmentId) {
        // Edge case: a generated shipment without a provider id is a dispatch
        // hole upstream; nothing to poll. Don't touch.
        continue;
      }
      try {
        if (!carrierAdapter) {
          carrierAdapter = await this.integrations.getCapabilityAdapter<ShippingProviderManagerPort>(
            connectionId,
            SHIPPING_PROVIDER_MANAGER_CAPABILITY,
          );
        }
        const snapshot = await carrierAdapter.getTracking({
          providerShipmentId: shipment.providerShipmentId,
        });

        const { didPush, patch } = await this.buildPatchAndMaybePush(shipment, snapshot);

        if (Object.keys(patch).length > 0) {
          await this.shipments.update(shipment.id, patch);
          updated += 1;
          // A terminal-status change moves the order rollup (#1108) — reproject.
          // So does a tracking number arriving: a shipped order waits for it
          // before announcing `order.shipped` (#3554).
          if (patch.status || patch.trackingNumber) {
            await this.fulfillmentProjection.recompute(shipment.orderId);
          }
        } else if (isTrackingWaitOver(shipment, new Date())) {
          // The number never came; announce without it rather than never. A
          // cheap no-op once the order has announced.
          await this.fulfillmentProjection.announceShippedWithoutTracking(shipment.orderId);
        }
        await this.recordCarrierPickup(shipment, snapshot);
        const handedOver = await this.notifyCarrierHandover(shipment, snapshot);
        if (didPush || handedOver) {
          propagated += 1;
        }
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `Shipment-status sync failed for shipment ${shipment.id} (connection ${connectionId}): ${this.message(error)}`,
        );
      }
    }

    const consumed = offset + page.items.length;
    const nextOffset = consumed >= page.total ? 0 : consumed;

    const redrive = await this.redriveOwedDeliveredRelays(connectionId);

    return {
      scanned: page.items.length,
      updated,
      propagated,
      failed,
      total: page.total,
      nextOffset,
      deliveredRelaysRetried: redrive.retried,
      deliveredRelaysRecovered: redrive.recovered,
    };
  }

  /**
   * Re-drive the `delivered` relay for this connection's delivered shipments
   * that still owe it (#3506, G02-7) — the bounded second pass after the scan.
   *
   * The scan cannot do this itself: `SCAN_STATUSES` excludes `delivered`, so a
   * shipment whose relay failed on the tick that discovered the transition is
   * never visited again. This pass reads them back by predicate instead
   * (frontier-as-query: a stamped row leaves the set, so there is no cursor),
   * oldest first, bounded three ways:
   *
   * - `DELIVERED_RELAY_REDRIVE_LIMIT` rows per call;
   * - `DELIVERED_RELAY_RETRY_AFTER_MS` since the last failure, which also stops
   *   this pass re-driving a row the scan above failed on a moment ago;
   * - `DELIVERED_RELAY_MAX_FAILURES` attempts, and deliveries older than
   *   `DELIVERED_RELAY_MAX_AGE_MS`, after which the row is given up on and
   *   says so once in the log.
   *
   * A repeat is safe because a `delivered` status write is idempotent on every
   * shipped `OrderStatusWriteback` adapter (see `relayDeliveredToParticipants`).
   *
   * Never throws: this pass is bookkeeping on top of a scan that has already
   * persisted its own results, and a failed read must not fail that scan.
   */
  private async redriveOwedDeliveredRelays(
    connectionId: string,
  ): Promise<{ retried: number; recovered: number }> {
    let owed: readonly Shipment[];
    const now = Date.now();
    try {
      owed = await this.shipments.findDeliveredRelayPending(connectionId, {
        limit: DELIVERED_RELAY_REDRIVE_LIMIT,
        maxFailures: DELIVERED_RELAY_MAX_FAILURES,
        deliveredSince: new Date(now - DELIVERED_RELAY_MAX_AGE_MS),
        lastFailureBefore: new Date(now - DELIVERED_RELAY_RETRY_AFTER_MS),
      });
    } catch (error) {
      this.logger.warn(
        `Could not read the delivered shipments still owed a delivered relay (connection ${connectionId}): ${this.message(error)}`,
      );
      return { retried: 0, recovered: 0 };
    }

    let recovered = 0;
    // Sequential, like the scan: each attempt fans out to every participant.
    for (const shipment of owed) {
      const outcome = await this.relayDeliveredToParticipants(
        shipment,
        shipment.deliveredAt ?? undefined,
      );
      if (outcome === 'relayed') {
        recovered += 1;
      }
    }
    return { retried: owed.length, recovered };
  }

  async syncOneByProviderShipmentId(
    connectionId: string,
    providerShipmentId: string,
  ): Promise<void> {
    const shipment = await this.shipments.findByProviderShipmentId(providerShipmentId);
    if (!shipment) {
      this.logger.warn(
        `Webhook-triggered shipment refresh: no shipment for providerShipmentId=${providerShipmentId} (connection ${connectionId}) — ignoring.`,
      );
      return;
    }
    // Cross-connection guard (ADR-021): a webhook delivered for connection A
    // must never refresh a shipment owned by connection B, even if provider
    // shipment ids collide across multi-account connections (#727 v2).
    if (shipment.connectionId !== connectionId) {
      this.logger.warn(
        `Webhook-triggered shipment refresh: providerShipmentId=${providerShipmentId} resolved to shipment ${shipment.id} on connection ${shipment.connectionId}, not the webhook's connection ${connectionId} — skipping.`,
      );
      return;
    }

    const carrierAdapter =
      await this.integrations.getCapabilityAdapter<ShippingProviderManagerPort>(
        connectionId,
        SHIPPING_PROVIDER_MANAGER_CAPABILITY,
      );
    const snapshot = await carrierAdapter.getTracking({ providerShipmentId });

    const { patch } = await this.buildPatchAndMaybePush(shipment, snapshot);
    if (Object.keys(patch).length > 0) {
      await this.shipments.update(shipment.id, patch);
      // A new tracking number reprojects too (#3554): see `sync`.
      if (patch.status || patch.trackingNumber) {
        await this.fulfillmentProjection.recompute(shipment.orderId);
      }
    }
    await this.recordCarrierPickup(shipment, snapshot);
    await this.notifyCarrierHandover(shipment, snapshot);
  }

  /**
   * #831: when the carrier reports it has the parcel, record the handover for
   * the operator, so a parcel dropped in a locker or scanned by the courier
   * leaves the "Courier pickup" desk without a click. Reads the shipment as it
   * stood before this sync, because an earlier label-time notice can already
   * have made it `dispatched` while it still sat on the desk.
   *
   * Never throws: the carrier's status is already persisted, and a failed
   * record only leaves the parcel on the desk for the operator.
   */
  private async recordCarrierPickup(shipment: Shipment, snapshot: TrackingSnapshot): Promise<void> {
    if (!CARRIER_HAS_PARCEL.has(snapshot.status) || snapshot.scanned === false) {
      return;
    }
    try {
      await this.courierHandovers.recordCarrierPickup(shipment, snapshot.dispatchedAt ?? new Date());
    } catch (error) {
      this.logger.warn(
        `Could not record the carrier pickup of shipment ${shipment.id} (connection ${shipment.connectionId}): ${this.message(error)}`,
      );
    }
  }

  /**
   * Tell the order's channels the parcel was handed over when the carrier
   * reports the pickup of a shipment still at `generated` (#4465).
   *
   * Runs after the patch is persisted, so `notifyDispatched` re-reads a row that
   * already carries a tracking number backfilled on this same tick. That service
   * owns the `generated -> dispatched` move and its at-most-once gate, so a
   * repeat call on a later tick is a no-op once it has advanced the row.
   *
   * Never throws: the sync has already persisted carrier reality, and a channel
   * that could not be told must not fail that work.
   *
   * Skips a shipment created before the carrier's
   * {@link CARRIER_HANDOVER_NOTICE_SINCE_CURSOR_KEY} cutoff: those predate the
   * pickup notice, and the operator's "Mark dispatched" still tells them.
   *
   * A channel that could not be told is owed the notice; the next polls repeat it
   * up to the waybill relay's give-up bound.
   *
   * @returns whether the notice ran
   */
  private async notifyCarrierHandover(
    shipment: Shipment,
    snapshot: TrackingSnapshot,
  ): Promise<boolean> {
    if (
      shipment.status !== SHIPMENT_STATUS.Generated ||
      (snapshot.status !== SHIPMENT_STATUS.Dispatched &&
        snapshot.status !== SHIPMENT_STATUS.InTransit)
    ) {
      return false;
    }
    try {
      const since = await this.cursors.getCursor(
        shipment.connectionId,
        CARRIER_HANDOVER_NOTICE_SINCE_CURSOR_KEY,
      );
      if (since !== null && shipment.createdAt.getTime() < new Date(since).getTime()) {
        return false;
      }
      const result = await this.dispatchNotification.notifyDispatched({
        shipmentId: shipment.id,
        moment: 'on-handover',
      });
      return result.outcome === 'notified';
    } catch (error) {
      this.logger.warn(
        `Carrier-reported pickup of shipment ${shipment.id} (order ${shipment.orderId}) could ` +
          `not be relayed to the order's channels; the next poll retries: ${this.message(error)}`,
      );
      return false;
    }
  }

  /**
   * Diff the snapshot against the shipment, attempt the OMP push under the
   * dispatched-gate (workaround #2), and return the patch. On push failure
   * (any destination), `trackingNumber` is excluded from the patch so the
   * next poll retries (workaround #1).
   */
  private async buildPatchAndMaybePush(
    shipment: Shipment,
    snapshot: TrackingSnapshot,
  ): Promise<{ didPush: boolean; patch: UpdateShipmentInput }> {
    const patch: UpdateShipmentInput = {};

    // 1. Status — advance only into TERMINAL states. Forward transitions out
    //    of `generated → dispatched` are #837's job (it pairs source + dest
    //    notify with the transition); #838 must not race that pairing.
    const isNewTransitionIntoDelivered =
      snapshot.status !== shipment.status && snapshot.status === SHIPMENT_STATUS.Delivered;
    if (
      snapshot.status !== shipment.status &&
      TerminalShipmentStatusValues.includes(
        snapshot.status as (typeof TerminalShipmentStatusValues)[number],
      )
    ) {
      patch.status = snapshot.status;
      if (snapshot.status === SHIPMENT_STATUS.Delivered && snapshot.deliveredAt) {
        patch.deliveredAt = snapshot.deliveredAt;
      }
      if (snapshot.status === SHIPMENT_STATUS.Cancelled) {
        patch.cancelledAt = new Date();
      }
      if (snapshot.status === SHIPMENT_STATUS.Failed) {
        patch.failedAt = new Date();
      }
    }

    // 1b. Forward progress short of terminal (#4517): `dispatched -> in-transit`
    //     only. `generated -> dispatched` stays with #837, which pairs it with
    //     the source notice, so a `generated` row is never advanced here - the
    //     caller hands a carrier-reported pickup to #837 instead (#4465).
    if (shipment.status === SHIPMENT_STATUS.Dispatched && snapshot.status === SHIPMENT_STATUS.InTransit) {
      patch.status = SHIPMENT_STATUS.InTransit;
    }

    // 1c. Tracking exception (#4517) - set while the carrier reports it, cleared
    //     when it stops. A label refusal's own code (no prefix) is never touched.
    const currentCode = shipment.providerCode;
    if (currentCode === null || currentCode.startsWith(TRACKING_EXCEPTION_CODE_PREFIX)) {
      const nextCode = snapshot.exception ? trackingExceptionProviderCode(snapshot.exception) : null;
      if (nextCode !== currentCode) {
        patch.providerCode = nextCode;
      }
    }

    // #3526 — relay `delivered` to every participant the moment THIS call
    // discovers the transition, independent of whatever the waybill logic
    // below decides (a shipment can be delivered with its waybill already
    // known, so it must not wait on a null→value tracking backfill that will
    // never come). See `relayDeliveredToParticipants` for why this needs no
    // dedicated claim column the way the waybill relay's `waybillRelayedAt`
    // does.
    if (isNewTransitionIntoDelivered) {
      // The SNAPSHOT's instant, never `shipment.deliveredAt` — `shipment` is
      // the pre-patch row this tick loaded, so that field is still `null`
      // here; the carrier's own instant is what `patch.deliveredAt` above was
      // just set from. The outcome is recorded on the row inside the call, so
      // a failure here is re-driven by `redriveOwedDeliveredRelays` later.
      await this.relayDeliveredToParticipants(shipment, snapshot.deliveredAt);
    }

    // 2a. Carrier-of-record — backfill on null → value transition (#769).
    //    Same null→value discipline as `trackingNumber`. Once written, never
    //    overwritten — cancel + re-issue is the operator workflow if a
    //    mid-flight carrier swap is ever needed. Independent of the
    //    push-first workaround on trackingNumber: the carrier field is
    //    passive (no OMP projection depends on it directly) and lands
    //    whenever the snapshot surfaces it.
    if (shipment.carrier === null && typeof snapshot.carrier === 'string' && snapshot.carrier.length > 0) {
      patch.carrier = snapshot.carrier;
    }

    // 2b. Tracking number — backfill on null → value transition. Carriers that
    //    deliver waybills asynchronously populate this on a later poll: InPost
    //    ShipX mints it at confirmation (#1947), Allegro Delivery brokers it
    //    (#833). Same `length > 0` normalization as 2a above — empty string is
    //    semantically equivalent to "no waybill yet", so don't take the
    //    irreversible null→empty step.
    const newTrackingNumber =
      shipment.trackingNumber === null &&
      typeof snapshot.trackingNumber === 'string' &&
      snapshot.trackingNumber.length > 0
        ? snapshot.trackingNumber
        : null;

    if (newTrackingNumber === null) {
      // #4661: the parcel left while a channel could not be told. The number is
      // stored already, so no null-to-value step will ever relay it: repeat it here,
      // under the same claim and the same give-up bound.
      const owed =
        shipment.waybillRelayFailure !== null &&
        shipment.waybillRelayedAt === null &&
        shipment.trackingNumber !== null &&
        PUSH_GATE_OPEN_FROM.includes(shipment.status) &&
        patch.status !== SHIPMENT_STATUS.Cancelled &&
        patch.status !== SHIPMENT_STATUS.Failed;
      if (!owed) return { didPush: false, patch };
      const repeated = await this.relayWaybillToParticipants(
        shipment,
        shipment.trackingNumber,
        patch.carrier ?? shipment.carrier,
      );
      return { didPush: repeated === 'relayed', patch };
    }

    // 3. Terminal-status guard (#1947). Step 1 above may have patched `status`
    //    from the snapshot, while the gate below reads the PRE-patch status. A
    //    shipment whose snapshot arrives as `cancelled`/`failed` carrying its
    //    first waybill must NOT be announced as dispatched — that would mark the
    //    marketplace order sent and attach a waybill for a parcel that will never
    //    move, plus notify the buyer.
    //
    //    `delivered` is deliberately NOT in this guard even though it is also
    //    terminal: one snapshot can legitimately carry `delivered` together with
    //    the first waybill (30-minute poll, tracking minted at confirmation), and
    //    a delivered parcel unambiguously shipped. Skipping it would consume the
    //    null→value transition and lose the waybill forever on the FASTEST
    //    orders. `FulfillmentStatusSyncService.isInitialDispatch` treats
    //    dispatched-or-delivered as relayable for the same reason — match it.
    if (patch.status === SHIPMENT_STATUS.Cancelled || patch.status === SHIPMENT_STATUS.Failed) {
      patch.trackingNumber = newTrackingNumber;
      return { didPush: false, patch };
    }

    // 4. Gate deferring to the dispatch-notification path. For a `generated`
    //    shipment we still backfill the data field so #837's `notifyDispatched`
    //    reads it; that service owns the `generated → dispatched` transition and
    //    its own at-most-once notify, whether the operator, the label purchase or
    //    a carrier-reported pickup (#4465, `notifyCarrierHandover`) calls it.
    if (!PUSH_GATE_OPEN_FROM.includes(shipment.status)) {
      patch.trackingNumber = newTrackingNumber;
      return { didPush: false, patch };
    }

    // 5. Relay the waybill to EVERY order participant — the source marketplace
    //    included (#1947). Replaces the pre-#1168 destination-only push that
    //    resolved `record.syncStatus` + `OrderFulfillmentUpdater`: a source
    //    adapter implements neither, so the waybill could never reach it, which
    //    is the whole defect. Destinations lose nothing — both shop adapters'
    //    `write({type:'dispatched'})` delegates verbatim to
    //    `updateFulfillment({status:'shipped', trackingNumber})`. The carrier
    //    this same tick backfilled (2a) counts: the row was loaded before it,
    //    and a broker's waybill should name the real carrier (#4496).
    const relayedToSource = await this.relayWaybillToParticipants(
      shipment,
      newTrackingNumber,
      patch.carrier ?? shipment.carrier,
    );

    // 6. `trackingNumber` is pure DATA and is persisted whenever the source
    //    relay did not fail — at-most-once for the source lives on
    //    `waybillRelayedAt`, not on this field. Destination outcomes stay
    //    best-effort (logged, never blocking), exactly as before.
    if (relayedToSource !== 'failed') {
      patch.trackingNumber = newTrackingNumber;
    }

    return { didPush: relayedToSource === 'relayed', patch };
  }

  /**
   * Relay a newly-known waybill to every participant of the order, source
   * included (#1947), under the at-most-once claim on `waybillRelayedAt`.
   *
   * The claim, the failure accounting (#2073) and the give-up bound (#3506)
   * live in `relayWaybillUnderClaim`, shared with the source-side fulfilment
   * read-back so both producers of a waybill honour one rule. The carrier hint
   * is this shipment's own provider connection plus its carrier-of-record.
   *
   * @returns `'relayed'` on success, `'failed'` when the source could not be
   *          told (claim released, `trackingNumber` withheld so the next tick
   *          retries), `'skipped'` when another caller already holds the claim,
   *          or `'given-up'` when the failure reached WAYBILL_RELAY_MAX_FAILURES
   *          (claim kept, `trackingNumber` saved, never re-driven).
   */
  private relayWaybillToParticipants(
    shipment: Shipment,
    trackingNumber: string,
    carrier: string | null,
  ): Promise<WaybillRelayOutcome> {
    // #4467: a second parcel's number stays in OpenLinker; the channel keeps
    // the first one.
    if (!relaysToParticipants(shipment)) {
      return Promise.resolve('skipped');
    }
    return relayWaybillUnderClaim(
      {
        shipments: this.shipments,
        orderLifecycleRelay: this.orderLifecycleRelay,
        logger: this.logger,
      },
      shipment,
      trackingNumber,
      () => resolveCarrierHint(this.integrations, shipment.connectionId, this.logger, carrier),
    );
  }

  /**
   * Relay `delivered` to every participant of the order (#3526), and record
   * whether it landed (#3506, G02-7).
   *
   * No claim/release cycle the way the waybill relay has one: that relay's
   * far-side call is a NON-IDEMPOTENT create (`POST /shipments`), whereas
   * setting a platform's own delivered-equivalent status is idempotent on every
   * shipped `OrderStatusWriteback` adapter (writing a status a participant
   * already holds is a no-op there). So two callers racing on one shipment (a
   * poll tick and a carrier webhook both reading the pre-patch row) cost at
   * most a duplicate no-op write, never a duplicate physical action — and the
   * same property is what makes re-driving a failed relay safe.
   *
   * What it does carry is BOOKKEEPING: `deliveredRelayedAt` is stamped once the
   * relay reached every participant that could take it, and a failure bumps
   * `deliveredRelayFailureCount`. Until #3506 a rejection was only logged, and
   * since `SCAN_STATUSES` excludes `delivered` the row was never visited again —
   * a PrestaShop destination that rejected the write (G02-7: no resolvable
   * "delivered" state) stayed "Shipped" until somebody reset the database.
   *
   * On the transition path this runs BEFORE the status patch is written, so the
   * stamp lands first and a relay that succeeds first time never becomes a
   * re-drive candidate.
   *
   * Never throws: neither a relay failure nor a bookkeeping failure may abort
   * `buildPatchAndMaybePush`, which would discard the whole patch — terminal
   * status, deliveredAt, carrier backfill included.
   */
  private async relayDeliveredToParticipants(
    shipment: Shipment,
    deliveredAt: Date | undefined,
  ): Promise<DeliveredRelayOutcome> {
    // #4467: nothing is owed for a second parcel. Recorded as relayed so the
    // re-drive pass does not keep selecting it.
    if (!relaysToParticipants(shipment)) {
      await this.recordDeliveredRelayOutcome(shipment.id, 'relayed');
      return 'relayed';
    }
    let outcome: DeliveredRelayOutcome;
    try {
      const result = await this.orderLifecycleRelay.relay({
        internalOrderId: shipment.orderId,
        originConnectionId: shipment.connectionId,
        event: { type: 'delivered', deliveredAt },
      });
      // The same transient/structural split as the waybill relay (#1947): a
      // participant we could not even construct an adapter for is a failure to
      // retry, a participant with no delivered state is a decline to accept.
      const transientlyUnreached = result.targets.filter(
        (t) =>
          t.outcome === 'rejected' ||
          (t.outcome === 'unsupported' && t.unsupportedReason === 'adapter-unresolved'),
      );
      for (const target of transientlyUnreached) {
        this.logger.warn(
          `Delivered relay to ${target.connectionId} failed for shipment ${shipment.id} ` +
            `(${target.outcome}${target.unsupportedReason ? `/${target.unsupportedReason}` : ''})` +
            `${target.detail ? `: ${target.detail}` : ''}`,
        );
      }
      outcome = transientlyUnreached.length > 0 ? 'failed' : 'relayed';
    } catch (error) {
      // The relay reports per-target outcomes rather than throwing, but it CAN
      // throw before its per-target loop (identifier resolution) — the same
      // shape `relayWaybillToParticipants` catches.
      this.logger.warn(
        `Delivered relay threw for shipment ${shipment.id} (order ${shipment.orderId}): ${this.message(error)}`,
      );
      outcome = 'failed';
    }

    await this.recordDeliveredRelayOutcome(shipment.id, outcome);
    return outcome;
  }

  /**
   * Persist a delivered-relay outcome. BEST-EFFORT: a stamp that fails to
   * write leaves the row owed, which costs one idempotent re-drive; a failure
   * count that fails to write costs one retry beyond the bound. Neither is
   * worth failing the poll over.
   */
  private async recordDeliveredRelayOutcome(
    shipmentId: string,
    outcome: DeliveredRelayOutcome,
  ): Promise<void> {
    const at = new Date();
    try {
      if (outcome === 'relayed') {
        await this.shipments.markDeliveredRelayed(shipmentId, at);
        return;
      }
      const failures = await this.shipments.recordDeliveredRelayFailure(shipmentId, at);
      if (failures >= DELIVERED_RELAY_MAX_FAILURES) {
        // Logged once: the row leaves the re-drive frontier at this count.
        this.logger.error(
          `delivered_relay_given_up: shipment ${shipmentId} failed its delivered relay ` +
            `${String(failures)} times and will not be retried; the order's participants may ` +
            'still show it as shipped',
        );
      }
    } catch (error) {
      this.logger.warn(
        `Could not record the delivered-relay outcome (${outcome}) for shipment ${shipmentId}: ${this.message(error)}`,
      );
    }
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
