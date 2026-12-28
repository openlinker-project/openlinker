/**
 * useFirmsOverview and useFirmActions
 *
 * One read for the whole connections page, and the writes that change it. Every
 * write refreshes that read before it resolves, so the map and the list never
 * show different answers.
 *
 * @module features/firms/hooks
 */
import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { connectionsQueryKeys } from '../../connections';
import { firmsQueryKeys } from '../api/firms.query-keys';
import type { Firm, FirmPatch, FirmsOverview, ServiceChoices } from '../api/firms.types';

export function useFirmsOverview(): UseQueryResult<FirmsOverview> {
  const api = useApiClient();
  return useQuery({ queryKey: firmsQueryKeys.overview, queryFn: () => api.firms.getOverview() });
}

export interface FirmActions {
  choose: (accountIds: readonly string[], choices: ServiceChoices) => Promise<void>;
  turnOff: (connectionId: string) => Promise<void>;
  turnOn: (connectionId: string) => Promise<void>;
  assign: (connectionId: string, firmId: string) => Promise<void>;
  detach: (connectionId: string, firmId: string) => Promise<void>;
  createFirm: (input: FirmPatch & { name: string }) => Promise<Firm>;
  updateFirm: (firmId: string, patch: FirmPatch) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useFirmActions(): FirmActions {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const refresh = useCallback(async (): Promise<void> => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: firmsQueryKeys.all }),
      queryClient.invalidateQueries({ queryKey: connectionsQueryKeys.all }),
    ]);
  }, [queryClient]);

  return useMemo(() => {
    // Refreshed after a failure too: of several accounts some may have been saved.
    const then = async <T>(work: Promise<T>): Promise<T> => {
      try {
        return await work;
      } finally {
        await refresh();
      }
    };
    const chooseAll = async (ids: readonly string[], choices: ServiceChoices): Promise<void> => {
      for (const id of ids) await api.firms.chooseServices(id, choices);
    };
    return {
      choose: (ids, choices) => then(chooseAll(ids, choices)),
      turnOff: async (id) => void (await then(api.connections.disable(id))),
      turnOn: async (id) => void (await then(api.connections.update(id, { status: 'active' }))),
      assign: (id, firmId) => then(api.firms.assignConnection(id, firmId)),
      detach: (id, firmId) => then(api.firms.unshareConnection(id, firmId)),
      createFirm: (input) => then(api.firms.create(input)),
      updateFirm: async (firmId, patch) => void (await then(api.firms.update(firmId, patch))),
      refresh,
    };
  }, [api, refresh]);
}
