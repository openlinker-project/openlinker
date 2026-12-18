/**
 * Bench Order Hold Overlay
 *
 * A packer's "I cannot find it" stop is an ORDER hold (`order_holds`), not a
 * fulfilment hold on one parcel: the epic decision is that it also stops the
 * order's sibling parcels. `FulfillmentWorkView.activeHolds` carries fulfilment
 * holds only, so every bench decision keyed on it (the list state, the parcel
 * blocker, claim-next, scan eligibility) read a held order as packable.
 *
 * This overlay appends the order's open hold to `activeHolds` as one more
 * {@link FulfillmentHoldView}, which is what lets the SAME shared rule
 * (`deriveBenchWorkState`) answer for both kinds without a second code path to
 * keep in sync. It reads `order_holds` through `IOrderHoldService` - the
 * authority - never the denormalised projection on the order record, and does
 * it in one batched read per call, so a page of rows costs one query.
 *
 * It does not swallow a failed read: a hold that cannot be read is not a hold
 * that is absent, and treating it as one would let a stopped parcel be packed.
 *
 * @module apps/api/src/bench/application/services
 */
import { Inject, Injectable } from '@nestjs/common';
import type { FulfillmentWorkView } from '@openlinker/core/fulfillment';
import { ORDER_HOLD_SERVICE_TOKEN, type IOrderHoldService } from '@openlinker/core/orders';

@Injectable()
export class BenchOrderHoldOverlay {
  constructor(
    @Inject(ORDER_HOLD_SERVICE_TOKEN)
    private readonly holds: IOrderHoldService
  ) {}

  async overlay(works: readonly FulfillmentWorkView[]): Promise<FulfillmentWorkView[]> {
    if (works.length === 0) return [];
    const orderIds = [...new Set(works.map((work) => work.orderId))];
    const open = await this.holds.getOpenHoldsForOrders(orderIds);
    if (open.length === 0) return [...works];
    const byOrder = new Map(open.map((hold) => [hold.internalOrderId, hold]));
    return works.map((work) => {
      const hold = byOrder.get(work.orderId);
      if (hold === undefined) return work;
      return {
        ...work,
        activeHolds: [
          ...work.activeHolds,
          {
            id: `order-hold:${hold.id}`,
            reason: hold.reason,
            note: hold.note,
            placedAt: hold.placedAt,
            fromSourceChange: false,
          },
        ],
      };
    });
  }

  async overlayOne(work: FulfillmentWorkView): Promise<FulfillmentWorkView> {
    const [overlaid] = await this.overlay([work]);
    return overlaid ?? work;
  }
}
