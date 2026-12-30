/**
 * Firm Scope Service Interface
 *
 * @module libs/core/src/firms/application/services
 */
import type { FirmScope } from '../../domain/types/firm-scope';

export interface IFirmScopeService {
  /** What may work with this connection. An unknown connection belongs to no firm. */
  forConnection(connectionId: string): Promise<FirmScope>;
  /** The same for many, with the firms read once. */
  forConnections(connectionIds: readonly string[]): Promise<ReadonlyMap<string, FirmScope>>;
  /**
   * For a pick made by hand, or saved earlier than the firms were split.
   *
   * @throws ConnectionsOfDifferentFirmsError
   */
  assertMayWorkTogether(sourceConnectionId: string, otherConnectionId: string): Promise<void>;
}
