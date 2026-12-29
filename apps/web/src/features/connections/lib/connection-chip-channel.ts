/**
 * Connection Chip Channel (#4526)
 *
 * The connection pill's channel for a connection the page already holds: its
 * platform and the registry's label and short label. One builder for every list and table
 * that shows a connection as a pill; `undefined` for a connection the page
 * could not resolve, which keeps the plain label.
 *
 * @module apps/web/src/features/connections/lib
 */
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../mappings';
import type { Platform } from '../../../shared/plugins';
import type { Connection } from '../api/connections.types';
import type { ConnectionChipChannel } from '../components/ConnectionChip';

export function toConnectionChipChannel(
  connection: Pick<Connection, 'platformType'> | undefined,
  platforms: readonly Platform[],
): ConnectionChipChannel | undefined {
  if (!connection) return undefined;
  return {
    platformType: connection.platformType,
    label: resolvePlatformLabel(platforms, connection.platformType),
    shortLabel: resolvePlatformShortLabel(platforms, connection.platformType),
  };
}
