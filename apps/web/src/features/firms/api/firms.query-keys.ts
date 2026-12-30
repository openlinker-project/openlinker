/** @module features/firms/api */
import { connectionsQueryKeys } from '../../connections';

export const firmsQueryKeys = {
  all: ['firms'] as const,
  list: ['firms', 'list'] as const,
  /** Under the connections, so every write that refreshes them refreshes the map as well. */
  overview: [...connectionsQueryKeys.all, 'firms-overview'] as const,
};
