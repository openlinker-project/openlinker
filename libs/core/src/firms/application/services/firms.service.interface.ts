/**
 * Firms Service Interface
 *
 * @module libs/core/src/firms/application/services
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { Firm } from '../../domain/entities/firm.entity';
import type {
  ConnectionFirmShare,
  FirmCreateInput,
  FirmUpdateInput,
} from '../../domain/types/firm.types';

export interface IFirmsService {
  /** Oldest first. */
  list(): Promise<Firm[]>;
  /** @throws FirmNotFoundError */
  get(firmId: string): Promise<Firm>;
  /** @throws InvalidFirmNameError | FirmNameTakenError */
  create(input: FirmCreateInput): Promise<Firm>;
  /** @throws FirmNotFoundError | InvalidFirmNameError | FirmNameTakenError */
  update(firmId: string, input: FirmUpdateInput): Promise<Firm>;
  /** @throws FirmNotFoundError | FirmInUseError while it owns or uses a connection, archived ones included */
  delete(firmId: string): Promise<void>;

  /**
   * Make `firmId` the owner of a connection. Whether the connection may leave
   * its old firm (links that would cross firms) is checked by the caller, which
   * can see mappings and document rules.
   *
   * @throws FirmNotFoundError | InstallWideConnectionError
   */
  assignConnection(connectionId: string, firmId: string): Promise<Connection>;

  listShares(): Promise<ConnectionFirmShare[]>;
  /** @throws FirmNotFoundError | ConnectionNotShareableError */
  shareConnection(connectionId: string, firmId: string): Promise<void>;
  unshareConnection(connectionId: string, firmId: string): Promise<void>;

  /**
   * The firm a new connection starts in. Named by the caller: that one. Not
   * named: the only firm there is, a new default firm when there is none, and
   * `null` when there are several, because then nobody can know.
   *
   * @throws FirmNotFoundError when the named firm does not exist
   */
  resolveFirmForNewConnection(input: {
    readonly platformType: string;
    readonly firmId?: string;
  }): Promise<string | null>;

  /** Mark an item of the firm's setup plan as connected. */
  completeSetupItem(firmId: string, itemId: string, connectionId: string): Promise<void>;
}
