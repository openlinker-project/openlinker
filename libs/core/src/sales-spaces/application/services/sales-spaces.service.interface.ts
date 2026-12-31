/**
 * Sales spaces Service Interface
 *
 * @module libs/core/src/sales-spaces/application/services
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { SalesSpace } from '../../domain/entities/sales-space.entity';
import type {
  ConnectionSalesSpaceShare,
  SalesSpaceCreateInput,
  SalesSpaceUpdateInput,
} from '../../domain/types/sales-space.types';

export interface ISalesSpacesService {
  /** Oldest first. */
  list(): Promise<SalesSpace[]>;
  /** @throws SalesSpaceNotFoundError */
  get(salesSpaceId: string): Promise<SalesSpace>;
  /** @throws InvalidSalesSpaceNameError | SalesSpaceNameTakenError */
  create(input: SalesSpaceCreateInput): Promise<SalesSpace>;
  /** @throws SalesSpaceNotFoundError | InvalidSalesSpaceNameError | SalesSpaceNameTakenError */
  update(salesSpaceId: string, input: SalesSpaceUpdateInput): Promise<SalesSpace>;
  /** @throws SalesSpaceNotFoundError | SalesSpaceInUseError while it owns or uses a connection, archived ones included */
  delete(salesSpaceId: string): Promise<void>;

  /**
   * Make `salesSpaceId` the owner of a connection. Whether the connection may leave
   * its old sales space (links that would cross sales spaces) is checked by the caller, which
   * can see mappings and document rules.
   *
   * @throws SalesSpaceNotFoundError | InstallWideConnectionError
   */
  assignConnection(connectionId: string, salesSpaceId: string): Promise<Connection>;

  listShares(): Promise<ConnectionSalesSpaceShare[]>;
  /** @throws SalesSpaceNotFoundError | ConnectionNotShareableError */
  shareConnection(connectionId: string, salesSpaceId: string): Promise<void>;
  unshareConnection(connectionId: string, salesSpaceId: string): Promise<void>;

  /**
   * The sales space a new connection starts in. Named by the caller: that one. Not
   * named: the only sales space there is, a new default sales space when there is none, and
   * `null` when there are several, because then nobody can know.
   *
   * @throws SalesSpaceNotFoundError when the named sales space does not exist
   */
  resolveSalesSpaceForNewConnection(input: {
    readonly platformType: string;
    readonly salesSpaceId?: string;
  }): Promise<string | null>;

  /** Mark an item of the sales space's setup plan as connected. */
  completeSetupItem(salesSpaceId: string, itemId: string, connectionId: string): Promise<void>;
}
