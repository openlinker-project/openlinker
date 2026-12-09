/**
 * Connection Chip Channel (#4526)
 *
 * The connection pill's channel for a connection the page already holds: its
 * platform, the registry's label and short label, and its environment, so a
 * sandbox connection says so on the face. One builder for every list and table
 * that shows a connection as a pill; `undefined` for a connection the page
 * could not resolve, which keeps the plain label.
 *
 * @module apps/web/src/features/connections/lib
 */
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../mappings';
import type { Platform } from '../../../shared/plugins';
import type { Connection } from '../api/connections.types';
import type { ConnectionChipChannel } from '../components/ConnectionChip';
import { readConnectionEnvironment } from './connection-environment';

export function toConnectionChipChannel(
  connection: Pick<Connection, 'platformType' | 'config'> | undefined,
  platforms: readonly Platform[],
): ConnectionChipChannel | undefined {
  if (!connection) return undefined;
  return {
    platformType: connection.platformType,
    label: resolvePlatformLabel(platforms, connection.platformType),
    shortLabel: resolvePlatformShortLabel(platforms, connection.platformType),
    environment: readConnectionEnvironment(connection.config),
  };
}
