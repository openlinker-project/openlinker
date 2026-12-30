/**
 * Narrow the whole bench to one sales space (#4667)
 *
 * For everybody except a packer, and only when there is more than one sales space.
 *
 * @module apps/web/src/features/bench/components
 */
import type { CSSProperties, ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import { salesSpaceColorVars } from '../../connections';
import { useSalesSpacesQuery } from '../../sales-spaces';
import type { BenchWork } from '../api/bench-work.types';
import { useBenchSalesSpace } from '../hooks/bench-sales-space-context';
import { BenchIcon } from './bench-icons';
import { BenchPickFilter } from './bench-pick-filter';

export function BenchSalesSpaceFilter({ works }: { readonly works: readonly BenchWork[] }): ReactElement | null {
  const copy = useMessages('bench').queue.salesSpace;
  const { mySalesSpace } = useMessages('sales-spaces').page;
  const salesSpaces = useSalesSpacesQuery().data ?? [];
  const { salesSpaceId, setSalesSpaceId } = useBenchSalesSpace();
  if (salesSpaces.length < 2) return null;
  return (
    <BenchPickFilter
      value={salesSpaceId}
      onChange={setSalesSpaceId}
      options={salesSpaces.map(({ id, name, color }) => ({
        id,
        name: name ?? mySalesSpace,
        mark: <i className="bench-pf__dot" style={salesSpaceColorVars(color) as CSSProperties} />,
        count: works.filter((work) => work.channel?.salesSpace?.id === id).length,
      }))}
      total={works.length}
      allMark={<BenchIcon.Layers size={14} />}
      copy={copy}
      testId="bench-sales-space-filter"
    />
  );
}
