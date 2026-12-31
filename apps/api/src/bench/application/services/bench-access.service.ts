/**
 * Bench Access Service (#4667)
 *
 * Which parcels this person may see and open at the bench, for a packer who was
 * given only some sales spaces. One rule for the lists and for every route with
 * a parcel id: the order came from one of their sales spaces, or the parcel is
 * already theirs, so a box they started can be finished after access is taken away.
 *
 * @module apps/api/src/bench/application/services
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  FULFILLMENT_WORKLIST_SERVICE_TOKEN,
  type FulfillmentWorkListFilter,
  type IFulfillmentWorklistService,
} from '@openlinker/core/fulfillment';
import { ORDER_RECORD_SERVICE_TOKEN, type IOrderRecordService } from '@openlinker/core/orders';

import { PackerSalesSpacesService } from '../../../users/packer-sales-spaces.service';

@Injectable()
export class BenchAccessService {
  constructor(
    private readonly packerSalesSpaces: PackerSalesSpacesService,
    @Inject(FULFILLMENT_WORKLIST_SERVICE_TOKEN)
    private readonly worklist: IFulfillmentWorklistService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orders: IOrderRecordService
  ) {}

  /**
   * What to add to a worklist read; nothing for a person who may see everything.
   * `salesSpaceId` is the filter such a person set on the list. A packer has no
   * filter, so for one it is not read.
   */
  async filterFor(
    userId: string | undefined,
    salesSpaceId?: string
  ): Promise<Pick<FulfillmentWorkListFilter, 'orderSource'>> {
    const connectionIds =
      userId === undefined ? null : await this.packerSalesSpaces.allowedSources(userId);
    if (connectionIds !== null) {
      return { orderSource: { connectionIds, orAssignedToUserId: userId } };
    }
    return salesSpaceId === undefined
      ? {}
      : { orderSource: { connectionIds: await this.packerSalesSpaces.sourcesOf([salesSpaceId]) } };
  }

  /** @throws FulfillmentWorkNotFoundError */
  async mayOpen(userId: string, workId: string): Promise<boolean> {
    const filter = await this.filterFor(userId);
    if (filter.orderSource === undefined) return true;
    const work = await this.worklist.get(workId);
    if (work.assignedToUserId === userId) return true;
    const [order] = await this.orders.findByIds([work.orderId]);
    return (
      order !== undefined && filter.orderSource.connectionIds.includes(order.sourceConnectionId)
    );
  }
}
