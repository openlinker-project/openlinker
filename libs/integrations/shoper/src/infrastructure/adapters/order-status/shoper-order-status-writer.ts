/**
 * Shoper Order Status Writer
 *
 * The one `OrderStatusWriteback` implementation for a Shoper order, whatever role
 * the shop plays in it. The lifecycle relay (ADR-027) resolves a participant
 * through its destination capability first and its source capability second, so
 * a Shoper shop that only SOURCES an order is reached through the order source
 * adapter and one that only RECEIVES it through the order processor; both
 * delegate here, so the two roles cannot write the same event differently.
 *
 * - `dispatched` -> a parcel carrying the tracking number (#3643), written under
 *   the order's own shipping method first so it carries the carrier the buyer
 *   chose. Shoper's API refuses a parcel for some methods (the carrier-integrated
 *   ones) with "Nie znaleziono wartości"; on exactly that answer the parcel goes
 *   under the method's hidden plain twin (same name and tracking link, created
 *   once if the shop has none), so the panel and the buyer still see the carrier.
 *   Only when no twin can be used does it fall back to `defaults.parcelShippingId`,
 *   else the shop's first plain method. The refusal is remembered so it costs one
 *   rejected call per method, not one per dispatch. With `defaults.dispatchedStatusId`
 *   set, the order then moves to that status, forward only (#4465).
 * - `cancelled` -> the order moves to a cancelled-type status (`PUT /orders/:id`).
 * - `in-progress` -> the order moves to an in-progress-type status.
 * - `delivered` -> unsupported: Shoper has no delivered status.
 *
 * Never throws: a failure is reported as `rejected` with the reason, since the
 * relay surfaces outcomes to the operator rather than retrying a throw.
 *
 * @module libs/integrations/shoper/src/infrastructure/adapters/order-status
 * @implements {OrderStatusWriteback}
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type {
  OrderLifecycleEvent,
  OrderStatusWriteback,
  OrderWritebackResult,
} from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';

import { ShoperApiError } from '../../../domain/exceptions/shoper-api.error';
import type {
  ShoperOrderShipping,
  ShoperOrderPayment,
  ShoperOrderPaymentUpdate,
  ShoperOrderStatusUpdate,
  ShoperParcel,
  ShoperParcelTrackingUpdate,
  ShoperShippingRow,
} from '../../../domain/types/shoper-api.types';
import { SHOPER_STATUS_TYPE, type ShoperStatusWritebackTarget } from '../../../domain/types/shoper-order-status.types';
import type {
  ShoperParcelPostOutcome,
  ShoperParcelShippingChoice,
} from '../../../domain/types/shoper-parcel.types';
import type { ShoperHttpClient } from '../../http/shoper-http-client';
import { SHOPER_MAX_PAGE_SIZE, fetchAllShoperRows } from '../../http/shoper-pagination';
import { readDefaults, toPositiveInt } from '../../mappers/shoper-order-input.mapper';
import {
  buildShoperParcelCreateRequest,
  buildShoperParcelTwinRequest,
  findShoperParcelTwin,
  normalizeTrackingNumber,
  planShoperParcelWrite,
  selectShoperParcelFallbackShipping,
} from '../../mappers/shoper-parcel.mapper';
import {
  pickShoperWritebackStatus,
  planShoperDispatchedStatus,
  planShoperStatusWriteback,
} from '../../mappers/shoper-status-writeback.mapper';
import type { ShoperOrderReferenceProvider } from '../../shop-context/shoper-order-reference.provider';
import { ShoperParcelShippingRefusalProvider } from '../../shop-context/shoper-parcel-shipping-refusal.provider';

const ORDER_ID = /^\d+$/;

/** Config key named in every "no usable method" refusal, so the operator knows what to set. */
const PARCEL_SHIPPING_KEY = 'defaults.parcelShippingId';

const DISPATCHED_STATUS_KEY = 'defaults.dispatchedStatusId';

const STATUS_KEY: Readonly<Record<ShoperStatusWritebackTarget, string>> = {
  cancelled: 'defaults.cancelledStatusId',
  'in-progress': 'defaults.inProgressStatusId',
};

const STATUS_LABEL: Readonly<Record<ShoperStatusWritebackTarget, string>> = {
  cancelled: 'cancelled',
  'in-progress': 'in progress',
};

export class ShoperOrderStatusWriter implements OrderStatusWriteback {
  private readonly logger = new Logger(ShoperOrderStatusWriter.name);

  constructor(
    private readonly client: ShoperHttpClient,
    private readonly connection: Connection,
    private readonly reference: ShoperOrderReferenceProvider,
    /**
     * Shipping methods Shoper refused a parcel for. The factory passes one backed
     * by the host cache; the default remembers for this instance only, which
     * degrades to "try the order's method, then fall back" on every dispatch.
     */
    private readonly parcelShippingRefusals: ShoperParcelShippingRefusalProvider =
      new ShoperParcelShippingRefusalProvider(),
  ) {}

  async write(event: OrderLifecycleEvent): Promise<OrderWritebackResult> {
    // Path-traversal defence: the id is interpolated into a URL path.
    if (!ORDER_ID.test(event.externalOrderId)) {
      return {
        outcome: 'rejected',
        detail: `Invalid externalOrderId "${event.externalOrderId}" - expected a Shoper order id`,
      };
    }

    try {
      switch (event.type) {
        case 'dispatched':
          return await this.writeDispatched(event.externalOrderId, normalizeTrackingNumber(event.trackingNumber));

        case 'cancelled':
          return await this.writeStatus(event.externalOrderId, 'cancelled');

        case 'in-progress':
          return await this.writeStatus(event.externalOrderId, 'in-progress');

        case 'paid':
          return await this.writePaid(event.externalOrderId);

        case 'delivered':
          // Shoper's status types stop at "completed"; no status says delivered.
          return {
            outcome: 'unsupported',
            detail: 'Shoper has no delivered order status; the order stays in its completed status',
          };

        default: {
          // Compile break when a lifecycle member is added (#2286); returns rather
          // than throws so a widened union degrades to a surfaced no-op (ADR-055).
          const unhandled: never = event;
          return {
            outcome: 'unsupported',
            detail: `unsupported order lifecycle event: ${JSON.stringify(unhandled)}`,
          };
        }
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `OrderStatusWriteback '${event.type}' failed for Shoper order ${event.externalOrderId}: ` +
          `${detail} (connection: ${this.connection.id})`,
        error instanceof Error ? error.stack : undefined,
      );
      return { outcome: 'rejected', detail };
    }
  }

  // ─── dispatched ────────────────────────────────────────────────────────────

  private async writeDispatched(
    externalOrderId: string,
    trackingNumber: string | undefined,
  ): Promise<OrderWritebackResult> {
    const result = await this.writeParcel(externalOrderId, trackingNumber);
    return result.outcome === 'applied' ? this.applyDispatchedStatus(externalOrderId, result) : result;
  }

  /**
   * Move the order to `defaults.dispatchedStatusId` once its parcel exists. Unset
   * leaves the status to Shoper, which sets its own on a sent parcel. Runs after
   * the parcel on purpose: that is when Shoper may already have moved the order,
   * and the forward-only plan must see the status it moved it to.
   *
   * Never turns the dispatch into a rejection: the parcel is already in the shop,
   * so a rejection would keep the shipment unrelayed and re-post the dispatch on
   * every retry. A failure is reported as an `applied` write with a warning,
   * and is deliberately NOT retried (unlike the parcel write): the order page
   * shows `status-not-changed` and the operator sets the status in the shop.
   */
  private async applyDispatchedStatus(
    externalOrderId: string,
    result: OrderWritebackResult,
  ): Promise<OrderWritebackResult> {
    const targetId = readDefaults(this.connection).dispatchedStatusId;
    if (targetId === undefined) {
      return result;
    }
    const notChanged = (reason: string): OrderWritebackResult => {
      this.logger.warn(
        `Shoper order ${externalOrderId} has its parcel but was not moved to status ${targetId}: ${reason} ` +
          `(connection: ${this.connection.id})`,
      );
      return {
        ...result,
        warning: 'status-not-changed',
        detail: `The parcel was posted, but the order was not moved to status ${targetId}: ${reason}`,
      };
    };

    try {
      const targetInfo = await this.reference.getStatus(String(targetId));
      if (targetInfo === null) {
        return notChanged(
          'the shop does not list that status; ' +
            `set connection config "${DISPATCHED_STATUS_KEY}" to an existing one`,
        );
      }
      const order = await this.readOrder(externalOrderId);
      if (order === null) {
        return notChanged('the order was not found');
      }
      const currentId = toPositiveInt(order.status_id);
      const currentInfo = currentId === null ? null : await this.reference.getStatus(String(currentId));
      const plan = planShoperDispatchedStatus(
        currentId === null || currentInfo === null ? null : { ...currentInfo, statusId: String(currentId) },
        { ...targetInfo, statusId: String(targetId) },
      );
      if (plan.kind !== 'write') {
        this.logger.debug(
          `Shoper order ${externalOrderId} stays in status ${String(currentId)} rather than ${targetId}` +
            `${plan.kind === 'refused' ? `: ${plan.reason}` : ''} (connection: ${this.connection.id})`,
        );
        return result;
      }
      const body: ShoperOrderStatusUpdate = { status_id: targetId };
      await this.client.put(`/orders/${externalOrderId}`, body);
      this.logger.log(
        `Moved Shoper order ${externalOrderId} to status ${targetId} (dispatched) ` +
          `(connection: ${this.connection.id})`,
      );
      return result;
    } catch (error) {
      return notChanged(error instanceof Error ? error.message : String(error));
    }
  }

  private async writeParcel(
    externalOrderId: string,
    trackingNumber: string | undefined,
  ): Promise<OrderWritebackResult> {
    const parcels = await this.client.get<{ list?: readonly ShoperParcel[]; pages?: number | string }>(
      '/parcels',
      { 'filters[order_id]': externalOrderId, limit: SHOPER_MAX_PAGE_SIZE },
    );
    const rows = parcels.data.list ?? [];
    // Every guard below is downstream of this read, and an ignored filter would
    // look exactly like "this order has no parcels" - a duplicate shipment record
    // that no retry undoes. A row of ANOTHER order is positive proof the filter
    // was not honoured, so refuse rather than conclude anything from the rest.
    if (rows.some((p) => String(p.order_id) !== externalOrderId)) {
      return {
        outcome: 'rejected',
        detail:
          `Shoper returned parcels of other orders for order ${externalOrderId}, so the ` +
          '`filters[order_id]` filter on /parcels was not honoured; refusing to write a parcel ' +
          'it cannot check for duplicates',
      };
    }
    // The filter works but the answer is incomplete: the parcel we would find or
    // conflict with may be on a page this read never saw.
    if (Number(parcels.data.pages ?? 1) > 1) {
      return {
        outcome: 'rejected',
        detail:
          `Shoper order ${externalOrderId} has more than ${SHOPER_MAX_PAGE_SIZE} parcels, ` +
          'which this read does not page through; refusing to write a parcel it cannot check for duplicates',
      };
    }
    // No lock around read-then-write, deliberately: a conditional claim is already
    // the serialisation point, so two triggers for one dispatch cannot both reach
    // this method. Which claim depends on the route: `Shipment.waybillRelayedAt`
    // (#1947) for a shipment-grain dispatch, `fulfillment_works.dispatchRelayedAt`
    // (#2401) for a router-fulfilled work, which has no Shipment at all.
    const plan = planShoperParcelWrite(rows, trackingNumber);

    if (plan.kind === 'conflict') {
      return {
        outcome: 'rejected',
        detail:
          `Shoper order ${externalOrderId} already has a parcel under a different tracking number; ` +
          'a second shipment cannot be written because partial shipment is not supported',
      };
    }

    if (plan.kind === 'already-applied') {
      this.logger.debug(
        `Shoper order ${externalOrderId} already has a parcel for this dispatch (connection: ${this.connection.id})`,
      );
      return { outcome: 'applied' };
    }

    if (plan.kind === 'attach-tracking' && trackingNumber !== undefined) {
      const body: ShoperParcelTrackingUpdate = plan.alreadySent
        ? { shipping_code: trackingNumber }
        : { shipping_code: trackingNumber, sent: true };
      await this.client.put(`/parcels/${plan.parcelId}`, body);
      this.logger.log(
        `Attached tracking to Shoper parcel ${plan.parcelId} of order ${externalOrderId} ` +
          `(connection: ${this.connection.id})`,
      );
      return { outcome: 'applied' };
    }

    return this.createParcel(externalOrderId, trackingNumber);
  }

  /**
   * Create the order's parcel. The order's own shipping method is tried first,
   * unless Shoper is already known to refuse it; only Shoper's "value not found"
   * answer moves the parcel to a fallback method. That answer is a validation
   * refusal, so Shoper created nothing and the second POST cannot duplicate the
   * first. Any other failure ends the attempt with the reason.
   */
  private async createParcel(
    externalOrderId: string,
    trackingNumber: string | undefined,
  ): Promise<OrderWritebackResult> {
    const order = await this.readOrder(externalOrderId);
    if (order === null) {
      return { outcome: 'rejected', detail: `Shoper order ${externalOrderId} not found` };
    }

    const orderShippingId = toPositiveInt(order.shipping_id);
    let refusedOrderMethod = false;
    if (orderShippingId !== null) {
      refusedOrderMethod = await this.parcelShippingRefusals.isRefused(orderShippingId);
      if (!refusedOrderMethod) {
        const own: ShoperParcelShippingChoice = { shippingId: orderShippingId, source: 'order' };
        const attempt = await this.postParcel(externalOrderId, own, trackingNumber);
        if (attempt.kind === 'created') {
          return { outcome: 'applied' };
        }
        if (attempt.kind === 'rejected') {
          return { outcome: 'rejected', detail: describeParcelFailure(attempt.error, own) };
        }
        refusedOrderMethod = true;
        await this.parcelShippingRefusals.remember(orderShippingId);
        this.logger.log(
          `Shoper refused a parcel under order ${externalOrderId}'s own shipping method ${orderShippingId} ` +
            `(${attempt.error.message}); using the fallback method (connection: ${this.connection.id})`,
        );
      }
    }

    // Read at most once per parcel: the twin lookup and the fallback share it.
    let shippings: readonly ShoperShippingRow[] | null = null;
    const loadShippings = async (): Promise<readonly ShoperShippingRow[]> =>
      (shippings ??= await fetchAllShoperRows<ShoperShippingRow>(this.client, '/shippings', {
        order: 'shipping_id ASC',
      }));

    if (refusedOrderMethod && orderShippingId !== null) {
      const twin = await this.resolveTwinShipping(orderShippingId, loadShippings);
      if (twin !== null) {
        const attempt = await this.postParcel(externalOrderId, twin, trackingNumber);
        if (attempt.kind === 'created') {
          return { outcome: 'applied' };
        }
        if (attempt.kind === 'rejected') {
          return { outcome: 'rejected', detail: describeParcelFailure(attempt.error, twin) };
        }
        this.logger.warn(
          `Shoper refused a parcel under shipping method ${twin.shippingId}, the twin of method ` +
            `${orderShippingId} (${attempt.error.message}); using the fallback method ` +
            `(connection: ${this.connection.id})`
        );
      }
    }

    const fallback = await this.chooseFallbackShipping(
      externalOrderId,
      refusedOrderMethod ? orderShippingId : null,
      loadShippings,
    );
    if ('refusal' in fallback) {
      return { outcome: 'rejected', detail: fallback.refusal };
    }
    const attempt = await this.postParcel(externalOrderId, fallback, trackingNumber);
    if (attempt.kind === 'created') {
      return { outcome: 'applied' };
    }
    return {
      outcome: 'rejected',
      detail:
        `${describeParcelFailure(attempt.error, fallback)}. ` +
        'Shoper accepts a parcel only for a shipping method that is not carrier-integrated; ' +
        `set connection config "${PARCEL_SHIPPING_KEY}" to the id of such a method in the shop`,
    };
  }

  private async postParcel(
    externalOrderId: string,
    choice: ShoperParcelShippingChoice,
    trackingNumber: string | undefined,
  ): Promise<ShoperParcelPostOutcome> {
    try {
      await this.client.post<unknown>(
        '/parcels',
        buildShoperParcelCreateRequest(Number(externalOrderId), choice.shippingId, trackingNumber),
      );
    } catch (error) {
      if (error instanceof ShoperApiError && error.statusCode === 400) {
        return error.isValueNotFound() ? { kind: 'method-refused', error } : { kind: 'rejected', error };
      }
      throw error;
    }
    this.logger.log(
      `Created Shoper parcel for order ${externalOrderId} under shipping method ${choice.shippingId} ` +
        `(${choice.source})${trackingNumber === undefined ? ' without a tracking number' : ''} ` +
        `(connection: ${this.connection.id})`,
    );
    return { kind: 'created' };
  }

  /**
   * The method a parcel falls back to. A configured id needs no read; otherwise
   * the shop's methods are read to find a plain one, skipping the order's own
   * method when that is the one Shoper just refused.
   */
  private async chooseFallbackShipping(
    externalOrderId: string,
    refusedShippingId: number | null,
    loadShippings: () => Promise<readonly ShoperShippingRow[]>,
  ): Promise<ShoperParcelShippingChoice | { readonly refusal: string }> {
    const configured = readDefaults(this.connection).parcelShippingId;
    if (configured !== undefined) {
      return { shippingId: configured, source: 'config' };
    }
    const shippings = await loadShippings();
    const choice = selectShoperParcelFallbackShipping({
      configuredShippingId: undefined,
      shippings,
      excluded: new Set(refusedShippingId === null ? [] : [refusedShippingId]),
    });
    if (choice === null) {
      return {
        refusal:
          `Shoper order ${externalOrderId} uses a shipping method Shoper does not accept a parcel for ` +
          'and the shop has no plain (non-integrated) active shipping method to use instead; ' +
          `set connection config "${PARCEL_SHIPPING_KEY}" to the id of one`,
      };
    }
    return choice;
  }

  /**
   * The hidden plain twin of the order's method: an existing one, else a new one.
   * Null when the twin cannot be had - the source method is gone, lacks what a
   * create needs, or the token may not write shipping methods - so the caller
   * falls back exactly as before twins existed; never a refused dispatch.
   *
   * shortcut: two dispatches racing on a shop with no twin yet can each create
   * one (identical, both hidden); harmless, and later lookups pick the first.
   * Upgrade to a per-shop lock if duplicates show up in practice.
   */
  private async resolveTwinShipping(
    orderShippingId: number,
    loadShippings: () => Promise<readonly ShoperShippingRow[]>
  ): Promise<ShoperParcelShippingChoice | null> {
    try {
      const shippings = await loadShippings();
      const source = shippings.find((row) => toPositiveInt(row.shipping_id) === orderShippingId);
      if (source === undefined) {
        return null;
      }
      const existing = findShoperParcelTwin(source, shippings);
      if (existing !== null) {
        return { shippingId: existing, source: 'twin' };
      }
      const body = buildShoperParcelTwinRequest(source);
      if (body === null) {
        return null;
      }
      const created = toPositiveInt((await this.client.post<unknown>('/shippings', body)).data);
      if (created === null) {
        return null;
      }
      this.logger.log(
        `Created hidden Shoper shipping method ${created} ("${String(source.name)}") as the parcel twin ` +
          `of method ${orderShippingId} (connection: ${this.connection.id})`
      );
      return { shippingId: created, source: 'twin' };
    } catch (error) {
      this.logger.warn(
        `Could not use a parcel twin of Shoper shipping method ${orderShippingId}: ` +
          `${error instanceof Error ? error.message : String(error)}; using the fallback method ` +
          `(connection: ${this.connection.id})`
      );
      return null;
    }
  }

  // ─── cancelled / in-progress ───────────────────────────────────────────────

  private async writeStatus(
    externalOrderId: string,
    target: ShoperStatusWritebackTarget,
  ): Promise<OrderWritebackResult> {
    const order = await this.readOrder(externalOrderId);
    if (order === null) {
      return { outcome: 'rejected', detail: `Shoper order ${externalOrderId} not found` };
    }

    const currentId = toPositiveInt(order.status_id);
    const current = currentId === null ? null : await this.reference.getStatus(String(currentId));
    const plan = planShoperStatusWriteback(current, target);
    if (plan.kind === 'already-applied') {
      this.logger.debug(
        `Shoper order ${externalOrderId} is already ${STATUS_LABEL[target]} (status ${String(currentId)}, ` +
          `connection: ${this.connection.id})`,
      );
      return { outcome: 'applied' };
    }
    if (plan.kind === 'refused') {
      return {
        outcome: 'rejected',
        detail: `Shoper order ${externalOrderId} is not moved to ${STATUS_LABEL[target]}: ${plan.reason}`,
      };
    }

    const statusId = await this.resolveTargetStatus(target);
    if (statusId === null) {
      return {
        outcome: 'rejected',
        detail:
          `The shop lists no active ${STATUS_LABEL[target]} order status to move order ${externalOrderId} to; ` +
          `set connection config "${STATUS_KEY[target]}" to the id of one`,
      };
    }
    if (statusId === currentId) {
      return { outcome: 'applied' };
    }

    const body: ShoperOrderStatusUpdate = { status_id: statusId };
    await this.client.put(`/orders/${externalOrderId}`, body);
    this.logger.log(
      `Moved Shoper order ${externalOrderId} to status ${statusId} (${STATUS_LABEL[target]}) ` +
        `(connection: ${this.connection.id})`,
    );
    return { outcome: 'applied' };
  }

  private async resolveTargetStatus(target: ShoperStatusWritebackTarget): Promise<number | null> {
    const defaults = readDefaults(this.connection);
    const configured = target === 'cancelled' ? defaults.cancelledStatusId : defaults.inProgressStatusId;
    if (configured !== undefined) {
      return configured;
    }
    const picked = pickShoperWritebackStatus(await this.reference.listStatuses(), target);
    return picked === null ? null : toPositiveInt(picked);
  }

  /** The order's shipping method and status, or null when Shoper reports no such order. */
  /**
   * The `paid` arm (#3963): record the full order total as paid, which is what
   * flips Shoper's read-only `is_paid`. An order Shoper already shows as paid
   * is reported as applied; a cancelled, rejected or returned order, or one
   * already completed, is refused so a late payment never reopens it.
   *
   * A throttle (429), a 5xx or a request that never got an answer is
   * reported as `transient`; writing the same total twice is harmless, so the
   * writeback job may retry.
   */
  private async writePaid(externalOrderId: string): Promise<OrderWritebackResult> {
    let order: ShoperOrderPayment;
    try {
      ({ data: order } = await this.client.get<ShoperOrderPayment>(`/orders/${externalOrderId}`));
    } catch (error) {
      if (error instanceof ShoperApiError && error.isResourceNotFound()) {
        return { outcome: 'rejected', detail: `Shoper order ${externalOrderId} not found` };
      }
      return this.paidFailure(externalOrderId, error);
    }
    if (order.is_paid === true) {
      return { outcome: 'applied', detail: 'already paid in the shop' };
    }

    const currentId = toPositiveInt(order.status_id);
    const current = currentId === null ? null : await this.reference.getStatus(String(currentId));
    if (
      current !== null &&
      (current.type === SHOPER_STATUS_TYPE.NotCompleted || current.type === SHOPER_STATUS_TYPE.Completed)
    ) {
      return {
        outcome: 'rejected',
        detail: `Shoper order ${externalOrderId} is already completed or closed in the shop`,
      };
    }

    const total = Number(order.sum);
    if (!Number.isFinite(total) || total <= 0) {
      return { outcome: 'rejected', detail: `Shoper order ${externalOrderId} has no total to mark as paid` };
    }
    try {
      await this.client.put(`/orders/${externalOrderId}`, { paid: total } satisfies ShoperOrderPaymentUpdate);
    } catch (error) {
      return this.paidFailure(externalOrderId, error);
    }
    this.logger.log(`Marked Shoper order ${externalOrderId} paid (connection: ${this.connection.id})`);
    return { outcome: 'applied' };
  }

  private paidFailure(externalOrderId: string, error: unknown): OrderWritebackResult {
    const detail = error instanceof Error ? error.message : String(error);
    const transient =
      !(error instanceof ShoperApiError) || error.statusCode === 429 || error.statusCode >= 500;
    this.logger.warn(
      `OrderStatusWriteback 'paid' failed for Shoper order ${externalOrderId}: ${detail} ` +
        `(connection: ${this.connection.id})`,
    );
    return { outcome: 'rejected', detail, ...(transient ? { transient: true } : {}) };
  }

  private async readOrder(externalOrderId: string): Promise<ShoperOrderShipping | null> {
    try {
      const { data } = await this.client.get<ShoperOrderShipping>(`/orders/${externalOrderId}`);
      return data;
    } catch (error) {
      if (error instanceof ShoperApiError && error.isResourceNotFound()) {
        return null;
      }
      throw error;
    }
  }
}

function describeParcelFailure(error: ShoperApiError, choice: ShoperParcelShippingChoice): string {
  return `${error.message} (shipping method ${choice.shippingId}, chosen from ${choice.source})`;
}
