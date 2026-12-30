/**
 * Order Parcel Context Service (#4662)
 *
 * @module libs/core/src/orders/application/services
 * @implements {IOrderParcelContextService}
 */
import { Inject, Injectable } from '@nestjs/common';

import { readOrderParcelContext } from '../../domain/domain-services/display-status.domain-service';
import { OrderRecordRepositoryPort } from '../../domain/ports/order-record-repository.port';
import type { OrderParcelContext } from '../../domain/types/display-status.types';
import { ORDER_RECORD_REPOSITORY_TOKEN, ORDER_REFUND_SERVICE_TOKEN } from '../../orders.tokens';
import type { IOrderParcelContextService } from '../interfaces/order-parcel-context.service.interface';
import { IOrderRefundService } from '../interfaces/order-refund.service.interface';

@Injectable()
export class OrderParcelContextService implements IOrderParcelContextService {
  constructor(
    @Inject(ORDER_RECORD_REPOSITORY_TOKEN)
    private readonly orders: OrderRecordRepositoryPort,
    @Inject(ORDER_REFUND_SERVICE_TOKEN)
    private readonly refunds: IOrderRefundService
  ) {}

  async getForOrders(
    internalOrderIds: readonly string[]
  ): Promise<Map<string, OrderParcelContext>> {
    const ids = [...new Set(internalOrderIds)];
    if (ids.length === 0) return new Map();
    const [orders, refunds] = await Promise.all([
      this.orders.findByIds(ids),
      this.refunds.getRefundSummariesForOrders(ids),
    ]);
    return new Map(
      orders.map((order) => [
        order.internalOrderId,
        readOrderParcelContext(order, refunds.get(order.internalOrderId) ?? null),
      ])
    );
  }
}
