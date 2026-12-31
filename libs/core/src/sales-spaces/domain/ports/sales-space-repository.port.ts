/**
 * Sales space Repository Port
 *
 * @module libs/core/src/sales-spaces/domain/ports
 */
import type { SalesSpace } from '../entities/sales-space.entity';
import type {
  ConnectionSalesSpaceShare,
  SalesSpaceCreateInput,
  SalesSpaceUpdateInput,
} from '../types/sales-space.types';

export interface SalesSpaceRepositoryPort {
  /** Oldest first. */
  list(): Promise<SalesSpace[]>;
  findById(salesSpaceId: string): Promise<SalesSpace | null>;
  /** @throws SalesSpaceNameTakenError */
  insert(input: SalesSpaceCreateInput): Promise<SalesSpace>;
  /** The default sales space, created unnamed when there is none. Safe to call concurrently. */
  getOrCreateDefault(): Promise<SalesSpace>;
  /**
   * @throws SalesSpaceNotFoundError
   * @throws SalesSpaceNameTakenError
   */
  update(salesSpaceId: string, input: SalesSpaceUpdateInput): Promise<SalesSpace>;
  /**
   * Record that a plan item got its connection. Changes that item only, so a
   * plan edited in another tab at the same moment is not overwritten. An item
   * that is no longer in the plan is ignored.
   */
  completeSetupItem(salesSpaceId: string, itemId: string, connectionId: string): Promise<void>;
  /** @throws SalesSpaceInUseError when the database still finds a reference */
  delete(salesSpaceId: string): Promise<void>;
  listShares(): Promise<ConnectionSalesSpaceShare[]>;
  addShare(share: ConnectionSalesSpaceShare): Promise<void>;
  removeShare(share: ConnectionSalesSpaceShare): Promise<void>;
}
