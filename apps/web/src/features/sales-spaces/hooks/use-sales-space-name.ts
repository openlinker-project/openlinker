/**
 * useSalesSpaceName
 *
 * The name under the menu: the sales space's own when there is one, "All companies"
 * when there are more. `undefined` until it is known, for a role that may not
 * read sales spaces, and before the first sales space.
 *
 * @module features/sales-spaces/hooks
 */
import { useMessages } from '../../../shared/i18n';
import { useSalesSpacesQuery } from './use-sales-spaces-query';

export function useSalesSpaceName(): string | undefined {
  const { page } = useMessages('sales-spaces');
  const { data: salesSpaces } = useSalesSpacesQuery();
  if (salesSpaces === undefined) return undefined;
  if (salesSpaces.length === 0) return page.yourSalesSpace;
  return salesSpaces.length > 1 ? page.allSalesSpaces : salesSpaces[0].name ?? page.mySalesSpace;
}
