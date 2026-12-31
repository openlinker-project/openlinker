/**
 * Narrow the whole bench to one sales space (#4667)
 *
 * For everybody except a packer, and only when there is more than one sales space.
 *
 * The server counts what is behind each choice: the list in the browser is capped
 * and already narrowed to the chosen one. It is the same number as the "to pack"
 * line above the filter, and it is asked for only while the choices are open.
 *
 * @module apps/web/src/features/bench/components
 */
import type { CSSProperties, ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import { salesSpaceColorVars } from '../../connections';
import { useSalesSpacesQuery } from '../../sales-spaces';
import { useBenchSalesSpace } from '../hooks/bench-sales-space-context';
import { useBenchMetricsQuery } from '../hooks/use-bench-activity-query';
import { BenchIcon } from './bench-icons';
import { BenchPickFilter } from './bench-pick-filter';

/** Nothing until it is known: a `0` would be a claim. */
function ToPack({ salesSpaceId }: { readonly salesSpaceId: string | null }): ReactElement {
  return <>{useBenchMetricsQuery({ salesSpaceId }).data?.toPackAllBenches}</>;
}

export function BenchSalesSpaceFilter(): ReactElement | null {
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
        count: <ToPack salesSpaceId={id} />,
      }))}
      total={<ToPack salesSpaceId={null} />}
      allMark={<BenchIcon.Layers size={14} />}
      copy={copy}
      testId="bench-sales-space-filter"
    />
  );
}
