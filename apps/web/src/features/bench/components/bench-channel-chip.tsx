/**
 * Where a parcel was sold (#4667): the connection's chip and, when there is more
 * than one sales space, the sales space's name in words. Nothing hides behind a
 * hover: a bench is a touch screen read from an arm's length.
 *
 * The colour comes with the parcel, not from the shell's list of sales spaces,
 * because a packer may not read that list.
 *
 * @module apps/web/src/features/bench/components
 */
import { useMemo, type CSSProperties, type ReactElement } from 'react';

import { usePlatforms } from '../../../shared/plugins';
import { useMessages } from '../../../shared/i18n';
import { ConnectionChip, SalesSpaceTagsContext, salesSpaceColorVars } from '../../connections';
import type { BenchChannel } from '../api/bench-parcel.types';
import { benchChipChannel } from '../lib/bench-chip-channel';

export function BenchChannelChip({ channel }: { readonly channel: BenchChannel }): ReactElement {
  const { mySalesSpace } = useMessages('sales-spaces').page;
  const platforms = usePlatforms();
  const { connectionId, salesSpace } = channel;
  const name = salesSpace ? (salesSpace.name ?? mySalesSpace) : null;
  const tags = useMemo(
    () =>
      new Map(
        salesSpace && name !== null
          ? [[connectionId, { name, style: salesSpaceColorVars(salesSpace.color) as CSSProperties }]]
          : []
      ),
    [connectionId, salesSpace, name]
  );
  return (
    <span className="bench-chan">
      <SalesSpaceTagsContext.Provider value={tags}>
        <ConnectionChip
          static
          connectionId={connectionId}
          name={channel.name}
          channel={benchChipChannel(platforms, channel.platformType)}
        />
      </SalesSpaceTagsContext.Provider>
      {name === null ? null : <span className="bench-chan__space">{name}</span>}
    </span>
  );
}
