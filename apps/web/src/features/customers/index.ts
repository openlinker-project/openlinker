/**
 * Customers — public surface
 *
 * Public barrel for the customers feature (#609). Cross-feature consumers
 * (today: `features/orders` for the customer card on the order-detail page)
 * import the customer query from here.
 */
export type { CustomerProjection, CustomerProjectionDetail, CustomerAddress } from './api/customers.types';
export { useCustomerQuery } from './hooks/use-customer-query';
export { useCustomersCountQuery } from './hooks/use-customers-count-query';
export {
  BuyerBlocklistEntryTypeValues,
  type BuyerBlocklistEntry,
  type BuyerBlocklistEntryType,
} from './api/buyer-blocklist.types';
export { AddBuyerBlocklistEntryDialog } from './components/add-buyer-blocklist-entry-dialog';
export { BuyerBlocklistValue, useBlocklistValueText } from './components/buyer-blocklist-value';
export {
  useBuyerBlocklistQuery,
  useRemoveBuyerBlocklistEntryMutation,
} from './hooks/use-buyer-blocklist';
