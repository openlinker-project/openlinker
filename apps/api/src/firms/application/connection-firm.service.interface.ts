/**
 * Connection Firm Service Interface
 *
 * @module apps/api/src/firms/application
 */
export const CONNECTION_FIRM_SERVICE_TOKEN = Symbol('IConnectionFirmService');

export interface IConnectionFirmService {
  /**
   * Give a connection to a firm. Refused while a saved link still joins it to a
   * connection of another firm. Orders that waited because nobody knew whose
   * the account is are driven again.
   *
   * @throws ConnectionsOfDifferentFirmsError naming both connections
   */
  assign(connectionId: string, firmId: string): Promise<void>;
}
