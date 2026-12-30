/**
 * Channels that find the parcel by themselves (#4692)
 *
 * Connection id -> the platform's reason why such a channel may not show a
 * parcel. The platform's plugin declares it (`parcelLink`), so no component
 * tests a platform name. While the connections load, the map is empty.
 *
 * @module features/orders/hooks
 */
import { useMemo } from 'react';
import { usePlatforms } from '../../../shared/plugins';
import { useConnectionsQuery } from '../../connections';

export function useParcelLinkChannels(): ReadonlyMap<string, string> {
  const connections = useConnectionsQuery().data;
  const platforms = usePlatforms();
  return useMemo(
    () =>
      new Map(
        (connections ?? []).flatMap(({ id, platformType }) => {
          const link = platforms.find((p) => p.platformType === platformType)?.parcelLink;
          return link ? [[id, link.notLinked] as const] : [];
        }),
      ),
    [connections, platforms],
  );
}
