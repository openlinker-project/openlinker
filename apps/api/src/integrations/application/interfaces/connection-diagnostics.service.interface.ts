/**
 * Connection Diagnostics Service Interface
 *
 * @module apps/api/src/integrations/application/interfaces
 */
import type {
  ConnectionDiagnosticsReads,
  ConnectionJobHistory,
  ConnectionJobHistoryRequest,
} from '../types/connection-diagnostics.types';

export const CONNECTION_DIAGNOSTICS_SERVICE_TOKEN = Symbol('IConnectionDiagnosticsService');

export interface IConnectionDiagnosticsService {
  /**
   * Read one connection's recent activity across all three sources (sync jobs,
   * fiscal registrations, invoices), degrading per source rather than as a
   * block (#3179). Never calls a destination platform.
   *
   * @throws if the connection does not exist — the only failure that fails the
   *   whole read, because there is nothing to report diagnostics about.
   */
  getDiagnostics(connectionId: string): Promise<ConnectionDiagnosticsReads>;

  /**
   * One page of the connection's job history over the last
   * `CONNECTION_JOB_HISTORY_WINDOW_DAYS` days (#4530), with what the client
   * needs to show a failure a later run fixed as fixed.
   *
   * @throws if the connection does not exist.
   */
  getJobHistory(connectionId: string, request: ConnectionJobHistoryRequest): Promise<ConnectionJobHistory>;
}
