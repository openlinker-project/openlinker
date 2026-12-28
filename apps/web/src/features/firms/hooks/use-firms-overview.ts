/**
 * useFirmsOverview and useFirmActions
 *
 * One read for the whole connections page, and the writes that change it. Every
 * write refreshes that read before it resolves, so the map and the list never
 * show different answers.
 *
 * @module features/firms/hooks
 */
import { useCallback, useMemo, useRef } from 'react';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useMessages } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { connectionsQueryKeys, type CoreCapability } from '../../connections';
import { firmsQueryKeys } from '../api/firms.query-keys';
import type { Firm, FirmPatch, FirmsOverview, ServiceChoices } from '../api/firms.types';

const PRODUCT_CAPABILITIES: readonly CoreCapability[] = [
  'ProductMaster',
  'InventoryMaster',
  'OrderProcessorManager',
];

export function useFirmsOverview(): UseQueryResult<FirmsOverview> {
  const api = useApiClient();
  return useQuery({ queryKey: firmsQueryKeys.overview, queryFn: () => api.firms.getOverview() });
}

export type FirmEdit = Required<Pick<FirmPatch, 'skippedSteps' | 'setupPlan'>>;

export interface FirmActions {
  choose: (accountIds: readonly string[], choices: ServiceChoices) => Promise<void>;
  turnOff: (connectionId: string) => Promise<void>;
  turnOn: (connectionId: string) => Promise<void>;
  assign: (connectionId: string, firmId: string) => Promise<void>;
  detach: (connectionId: string, firmId: string) => Promise<void>;
  createFirm: (input: FirmPatch & { name: string }) => Promise<Firm>;
  updateFirm: (firmId: string, patch: FirmPatch) => Promise<void>;
  /**
   * Shown at once and saved behind: ticking a tile must not wait for the server.
   * A demo visitor may look at the setup, so their ticks are only shown.
   */
  editFirm: (firmId: string, edit: FirmEdit, save: boolean) => void;
  share: (connectionId: string, firmId: string) => Promise<void>;
  /** A shop connected for its orders gives products as well. */
  useForProducts: (connectionId: string, capabilities: readonly string[]) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useFirmActions(): FirmActions {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { notSaved } = useMessages('firms').page;
  // Edits go one after another; of several to one firm that wait, the last says it all.
  const line = useRef<Promise<void>>(Promise.resolve());
  const last = useRef(new Map<string, FirmEdit>());
  const refresh = useCallback(async (): Promise<void> => {
    // Read before the edits are saved, it would show the ticks as they were.
    await line.current;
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
    const save = async (firmId: string, edit: FirmEdit): Promise<void> => {
      if (last.current.get(firmId) !== edit) return;
      try {
        await api.firms.update(firmId, edit);
      } catch (cause) {
        showToast({
          tone: 'error',
          title: notSaved,
          description: describeApiError(cause, 'connections'),
        });
        await queryClient.invalidateQueries({ queryKey: firmsQueryKeys.overview });
      }
    };
    return {
      editFirm: (firmId, edit, canSave) => {
        void queryClient.cancelQueries({ queryKey: firmsQueryKeys.overview });
        queryClient.setQueryData<FirmsOverview>(
          firmsQueryKeys.overview,
          (old) =>
            old && {
              ...old,
              firms: old.firms.map((firm) => (firm.id === firmId ? { ...firm, ...edit } : firm)),
            }
        );
        if (!canSave) return;
        last.current.set(firmId, edit);
        line.current = line.current.then(() => save(firmId, edit));
      },
      share: (id, firmId) => then(api.firms.shareConnection(id, firmId)),
      useForProducts: async (id, capabilities) =>
        void (await then(
          api.connections.update(id, {
            enabledCapabilities: [
              ...new Set([...capabilities, ...PRODUCT_CAPABILITIES]),
            ] as CoreCapability[],
          })
        )),
      choose: (ids, choices) => then(chooseAll(ids, choices)),
      turnOff: async (id) => void (await then(api.connections.disable(id))),
      turnOn: async (id) => void (await then(api.connections.update(id, { status: 'active' }))),
      assign: (id, firmId) => then(api.firms.assignConnection(id, firmId)),
      detach: (id, firmId) => then(api.firms.unshareConnection(id, firmId)),
      createFirm: (input) => then(api.firms.create(input)),
      updateFirm: async (firmId, patch) => void (await then(api.firms.update(firmId, patch))),
      refresh,
    };
  }, [api, notSaved, queryClient, refresh, showToast]);
}
