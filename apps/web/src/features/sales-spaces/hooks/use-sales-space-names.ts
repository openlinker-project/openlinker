/**
 * useSalesSpaceNames
 *
 * @module features/sales-spaces/hooks
 */
import { useMemo } from 'react';
import { useMessages } from '../../../shared/i18n';
import { useSalesSpacesQuery } from './use-sales-spaces-query';

/** The sales spaces as a list to pick from; empty until they are known. */
export function useSalesSpaceNames(): { id: string; name: string }[] {
  const { mySalesSpace } = useMessages('sales-spaces').page;
  const salesSpaces = useSalesSpacesQuery().data;
  return useMemo(
    () => (salesSpaces ?? []).map(({ id, name }) => ({ id, name: name ?? mySalesSpace })),
    [salesSpaces, mySalesSpace]
  );
}
