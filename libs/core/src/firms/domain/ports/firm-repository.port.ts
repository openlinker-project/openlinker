/**
 * Firm Repository Port
 *
 * @module libs/core/src/firms/domain/ports
 */
import type { Firm } from '../entities/firm.entity';
import type { ConnectionFirmShare, FirmCreateInput, FirmUpdateInput } from '../types/firm.types';

export interface FirmRepositoryPort {
  /** Oldest first. */
  list(): Promise<Firm[]>;
  findById(firmId: string): Promise<Firm | null>;
  /** @throws FirmNameTakenError */
  insert(input: FirmCreateInput): Promise<Firm>;
  /** The default firm, created unnamed when there is none. Safe to call concurrently. */
  getOrCreateDefault(): Promise<Firm>;
  /**
   * @throws FirmNotFoundError
   * @throws FirmNameTakenError
   */
  update(firmId: string, input: FirmUpdateInput): Promise<Firm>;
  /**
   * Record that a plan item got its connection. Changes that item only, so a
   * plan edited in another tab at the same moment is not overwritten. An item
   * that is no longer in the plan is ignored.
   */
  completeSetupItem(firmId: string, itemId: string, connectionId: string): Promise<void>;
  /** @throws FirmInUseError when the database still finds a reference */
  delete(firmId: string): Promise<void>;
  listShares(): Promise<ConnectionFirmShare[]>;
  addShare(share: ConnectionFirmShare): Promise<void>;
  removeShare(share: ConnectionFirmShare): Promise<void>;
}
