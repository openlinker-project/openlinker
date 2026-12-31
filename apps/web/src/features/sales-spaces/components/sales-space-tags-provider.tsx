/**
 * Sales space Tags Provider
 *
 * Tells every connection chip whose connection it shows. With one sales space there is
 * nothing to tell apart, and a packer may not read sales spaces: in both cases the chips
 * stay as they are.
 *
 * @module features/sales-spaces/components
 */
import { useMemo, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { useMessages } from '../../../shared/i18n';
import {
  salesSpaceColorVars,
  SalesSpaceTagsContext,
  useConnectionsQuery,
  type SalesSpaceTag,
} from '../../connections';
import { useSalesSpacesQuery } from '../hooks/use-sales-spaces-query';

export function SalesSpaceTagsProvider({ children }: { children: ReactNode }): ReactElement {
  const { mySalesSpace } = useMessages('sales-spaces').page;
  const salesSpaces = useSalesSpacesQuery().data;
  const connections = useConnectionsQuery(undefined, { enabled: salesSpaces !== undefined }).data;
  const tags = useMemo(() => {
    const bySalesSpace = new Map(
      salesSpaces?.map((salesSpace): [string, SalesSpaceTag] => [
        salesSpace.id,
        {
          name: salesSpace.name ?? mySalesSpace,
          style: salesSpaceColorVars(salesSpace.color) as CSSProperties,
        },
      ])
    );
    return new Map(
      connections?.flatMap(({ id, salesSpaceId }): [string, SalesSpaceTag][] => {
        const tag = salesSpaceId ? bySalesSpace.get(salesSpaceId) : undefined;
        return tag ? [[id, tag]] : [];
      })
    );
  }, [salesSpaces, connections, mySalesSpace]);
  return <SalesSpaceTagsContext.Provider value={tags}>{children}</SalesSpaceTagsContext.Provider>;
}
