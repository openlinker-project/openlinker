/**
 * Order Email Repository Port (#4735)
 *
 * @module libs/core/src/buyer-messages/domain/ports
 */
import type {
  ClaimOrderEmailInput,
  OrderEmailRecord,
  OrderEmailStatus,
} from '../types/order-email.types';

export interface OrderEmailRepositoryPort {
  /** Insert the row as `sending`; false when a row with this id already exists. */
  claim(input: ClaimOrderEmailInput): Promise<boolean>;
  /** Move a `sending` row to its result. */
  settle(id: string, status: Exclude<OrderEmailStatus, 'sending'>): Promise<void>;
  findById(id: string): Promise<OrderEmailRecord | null>;
  /** Newest first. */
  listByOrder(internalOrderId: string, limit: number): Promise<OrderEmailRecord[]>;
}
