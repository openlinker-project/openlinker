/**
 * Connection Sales space Service Interface
 *
 * @module apps/api/src/sales-spaces/application
 */
export const CONNECTION_SALES_SPACE_SERVICE_TOKEN = Symbol('IConnectionSalesSpaceService');

export interface IConnectionSalesSpaceService {
  /**
   * Give a connection to a sales space. Refused while a saved link still joins it to a
   * connection of another sales space. Orders that waited because nobody knew whose
   * the account is are driven again.
   *
   * @throws ConnectionsOfDifferentSalesSpacesError naming both connections
   */
  assign(connectionId: string, salesSpaceId: string): Promise<void>;
}
