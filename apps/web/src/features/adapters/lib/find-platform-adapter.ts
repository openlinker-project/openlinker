/**
 * Platform adapter lookup (#4447)
 *
 * Resolves the adapter the backend uses for a platform when a connection omits
 * `adapterKey` (`getDefaultAdapterKey`): the one flagged default, else the
 * platform's first. Shared by the create and edit connection forms so the two
 * cannot read different adapters for one platform.
 *
 * @module features/adapters/lib
 */
import type { AdapterSummary } from '../api/adapters.types';

export function findPlatformAdapter(
  adapters: readonly AdapterSummary[] | undefined,
  platformType: string
): AdapterSummary | undefined {
  const platformAdapters =
    adapters?.filter((adapter) => adapter.platformType === platformType) ?? [];
  return platformAdapters.find((adapter) => adapter.isDefault === true) ?? platformAdapters[0];
}
