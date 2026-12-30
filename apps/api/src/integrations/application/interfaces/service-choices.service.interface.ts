/**
 * Service Choices Service Interface
 *
 * @module apps/api/src/integrations/application/interfaces
 */
export const SERVICE_CHOICES_SERVICE_TOKEN = Symbol('IServiceChoicesService');

/**
 * What was chosen for one account. Every value is a connection id or `'none'`;
 * a carrier may also be `'self'`, the label the account's own platform sells.
 * An absent key keeps what is saved.
 */
export interface ServiceChoicesInput {
  readonly shop?: string;
  readonly locker?: string;
  readonly courier?: string;
  readonly invoice?: string;
  readonly receipt?: string;
  /**
   * `true`: orders go only to the shop of the account. `false`: to every shop of
   * its sales space. Absent: picking a shop never takes orders away from another one.
   */
  readonly onlyToShop?: boolean;
}

export interface IServiceChoicesService {
  /**
   * Save the choices in one write, then re-drive the orders that waited for
   * them. Detailed shipping and document rules are not touched and still win.
   *
   * @throws ConnectionsOfDifferentSalesSpacesError when a chosen connection may not work with the account
   */
  choose(accountId: string, input: ServiceChoicesInput): Promise<void>;

  /**
   * What has only one possible answer is not asked (ADR-093): after a connection
   * is made, moved or shared, fill the undecided choices it settles. Choices
   * between connections that were already there are left alone, so an existing
   * install changes nothing by adding an unrelated connection. Never throws.
   *
   * @param salesSpaceId only the accounts of this sales space, for a contract shared with it
   */
  settleOnlyCandidates(connectionId: string, salesSpaceId?: string): Promise<void>;
}
