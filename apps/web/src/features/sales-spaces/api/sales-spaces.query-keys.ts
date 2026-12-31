/** @module features/sales-spaces/api */
import { connectionsQueryKeys } from '../../connections';

export const salesSpacesQueryKeys = {
  all: ['sales-spaces'] as const,
  list: ['sales-spaces', 'list'] as const,
  /** Under the connections, so every write that refreshes them refreshes the map as well. */
  overview: [...connectionsQueryKeys.all, 'sales-spaces-overview'] as const,
};
