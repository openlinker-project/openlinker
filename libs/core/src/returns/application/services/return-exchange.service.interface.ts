/**
 * Settling a return as an exchange (#4624 E5): a replacement order with the
 * chosen products is created in the shop the operator names, paid by the
 * returned goods. At most one exchange per return; when the shop's answer is
 * lost the exchange stays claimed and in doubt until the operator resolves it.
 *
 * @module libs/core/src/returns/application/services
 */
import type { IOrderRecordService } from '@openlinker/core/orders';
import type { ReturnRecord } from '../../domain/entities/return-record.entity';

export interface CreateReturnExchangeInput {
  returnId: string;
  /** The shop the replacement order is created in. */
  connectionId: string;
  items: ReadonlyArray<{ variantId: string; quantity: number }>;
  /** The operator confirmed that the buyer pays the difference for a dearer replacement. */
  acknowledgeTopUp?: boolean;
}

export interface ReturnExchangeResult {
  connectionId: string;
  externalOrderId: string;
  /** The replacement value, gross, in the order currency. */
  value: number;
  currency: string;
  /** What the buyer pays on top; 0 when the returned goods cover it. */
  topUp: number;
}

/**
 * What the operator found in the shop after an exchange ended in doubt: the
 * order's number, or `notCreated: true`. Exactly one; the service refuses both or neither.
 */
export interface ResolveReturnExchangeInput {
  returnId: string;
  externalOrderId?: string;
  notCreated?: boolean;
}

/**
 * The one order read the exchange needs. Passed by the caller rather than
 * injected: `ReturnsModule` must not import `OrdersModule` (see its header).
 */
export type ReturnExchangeOrderReader = Pick<IOrderRecordService, 'getOrderRecord'>;

export interface IReturnExchangeService {
  createExchange(
    input: CreateReturnExchangeInput,
    orders: ReturnExchangeOrderReader
  ): Promise<ReturnExchangeResult>;
  /** Records the order found in the shop, or gives the claim back when there is none. */
  resolveInDoubt(input: ResolveReturnExchangeInput): Promise<ReturnRecord>;
}
