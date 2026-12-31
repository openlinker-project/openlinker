/**
 * Base query keys
 *
 * @module features/baselinker/api
 */
export const baselinkerQueryKeys = {
  all: ['baselinker'] as const,
  catalogues: (connectionId: string) => ['baselinker', 'catalogues', connectionId] as const,
};
