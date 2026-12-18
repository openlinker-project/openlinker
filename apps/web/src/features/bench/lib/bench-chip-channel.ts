/**
 * The channel a bench `ConnectionChip` names (#4340).
 *
 * The chip only slides the integration out when it knows the platform's label,
 * so the bench passes the registry's labels rather than `null`. Whether the chip
 * may slide out or link at all is the chip's own decision (a packer gets a
 * static face).
 *
 * @module features/bench/lib
 */
import type { ConnectionChipChannel } from '../../connections';
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../mappings';
import type { Platform } from '../../../shared/plugins';

export function benchChipChannel(
  platforms: readonly Platform[],
  platformType: string | null | undefined,
): ConnectionChipChannel {
  return {
    platformType,
    label: platformType ? resolvePlatformLabel(platforms, platformType) : null,
    shortLabel: platformType ? resolvePlatformShortLabel(platforms, platformType) : null,
  };
}
