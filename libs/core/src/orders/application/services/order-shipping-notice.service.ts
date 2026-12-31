/**
 * Order Shipping Notice Service (#4384)
 *
 * Writes the per-connection shipping-notice outcome through the narrow
 * `recordShippingNotice` repository method. Best effort: a failed write is
 * logged and swallowed, because the relay result and the relay claim are the
 * authority and this is only what the order page shows.
 *
 * A relay write never replaces an answer of the parcel link check (#4692). The
 * repository enforces it in SQL, because the two run in different jobs.
 *
 * Mapping from the relay's target result: `applied -> ok`;
 * `unsupported + no-capability -> unsupported`; `rejected` and
 * `unsupported + adapter-unresolved -> rejected` (the detail is kept).
 *
 * @module libs/core/src/orders/application/services
 * @implements {IOrderShippingNoticeService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';

import { OrderRecordRepositoryPort } from '../../domain/ports/order-record-repository.port';
import type {
  ShippingNoticeEntry,
  ShippingNoticeState,
} from '../../domain/types/shipping-notice.types';
import { ORDER_RECORD_REPOSITORY_TOKEN } from '../../orders.tokens';
import type { IOrderShippingNoticeService } from '../interfaces/order-shipping-notice.service.interface';
import type { OrderLifecycleRelayTargetResult } from '../interfaces/order-lifecycle-relay.service.interface';

/** Exported for the relay specs: the one place the relay vocabulary becomes the display vocabulary. */
export function shippingNoticeStateFor(target: OrderLifecycleRelayTargetResult): ShippingNoticeState {
  switch (target.outcome) {
    case 'applied':
      return 'ok';
    case 'unsupported':
      return target.unsupportedReason === 'adapter-unresolved' ? 'rejected' : 'unsupported';
    case 'rejected':
      return 'rejected';
    default:
      // A relay outcome this build does not know is not a success; "rejected" is the cautious reading.
      return 'rejected';
  }
}

@Injectable()
export class OrderShippingNoticeService implements IOrderShippingNoticeService {
  private readonly logger = new Logger(OrderShippingNoticeService.name);

  constructor(
    @Inject(ORDER_RECORD_REPOSITORY_TOKEN)
    private readonly orderRecords: OrderRecordRepositoryPort
  ) {}

  async markPending(internalOrderId: string, connectionIds: readonly string[]): Promise<void> {
    await this.writeAll(
      internalOrderId,
      connectionIds.map((connectionId) => ({ connectionId, entry: this.entry('pending') }))
    );
  }

  async recordResults(
    internalOrderId: string,
    targets: readonly OrderLifecycleRelayTargetResult[],
    options?: { withoutTracking?: boolean }
  ): Promise<void> {
    await this.writeAll(
      internalOrderId,
      targets.map((target) => {
        const state = shippingNoticeStateFor(target);
        return {
          connectionId: target.connectionId,
          entry: {
            ...this.entry(state, state === 'rejected' ? target.detail : undefined),
            ...(state === 'ok' && target.warning ? { warning: target.warning } : {}),
            ...(state === 'ok' && options?.withoutTracking ? { withoutTracking: true as const } : {}),
          },
        };
      })
    );
  }

  async markRetrying(internalOrderId: string, connectionIds: readonly string[]): Promise<void> {
    await this.writeAll(
      internalOrderId,
      connectionIds.map((connectionId) => ({ connectionId, entry: this.entry('retry') }))
    );
  }

  async recordParcelLink(
    internalOrderId: string,
    connectionId: string,
    entry: ShippingNoticeEntry
  ): Promise<void> {
    try {
      await this.orderRecords.recordParcelLink(internalOrderId, connectionId, entry);
    } catch (error) {
      this.warnNotRecorded(internalOrderId, connectionId, entry, error);
    }
  }

  private entry(state: ShippingNoticeState, detail?: string): ShippingNoticeEntry {
    return { state, at: new Date().toISOString(), ...(detail ? { detail } : {}) };
  }

  private async writeAll(
    internalOrderId: string,
    writes: ReadonlyArray<{ connectionId: string; entry: ShippingNoticeEntry }>
  ): Promise<void> {
    for (const { connectionId, entry } of writes) {
      try {
        await this.orderRecords.recordShippingNotice(internalOrderId, connectionId, entry);
      } catch (error) {
        this.warnNotRecorded(internalOrderId, connectionId, entry, error);
      }
    }
  }

  private warnNotRecorded(
    internalOrderId: string,
    connectionId: string,
    entry: ShippingNoticeEntry,
    error: unknown
  ): void {
    this.logger.warn(
      `Shipping notice: could not record '${entry.state}' for connection ${connectionId} ` +
        `(order ${internalOrderId}): ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
