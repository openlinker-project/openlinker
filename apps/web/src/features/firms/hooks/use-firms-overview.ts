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
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useMessages } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import {
  connectionsQueryKeys,
  type CoreCapability,
  type UpdateConnectionInput,
} from '../../connections';
import { firmsQueryKeys } from '../api/firms.query-keys';
import type { Firm, FirmPatch, FirmsOverview, ServiceChoices } from '../api/firms.types';

const PRODUCT_CAPABILITIES: readonly CoreCapability[] = [
  'ProductMaster',
  'InventoryMaster',
  'OrderProcessorManager',
];
const EDIT_FIRM_KEY = ['firms', 'edit'] as const;

interface ConnectionOfFirm {
  id: string;
  firmId: string;
}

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

/** A write, and the page read again after it: after a failure too, since of several accounts some may have been saved. */
function useWrite<TInput, TResult>(
  mutationFn: (input: TInput) => Promise<TResult>,
  refresh: () => Promise<void>
): (input: TInput) => Promise<TResult> {
  return useMutation({ mutationFn, onSettled: refresh }).mutateAsync;
}

/** Edits go one after another; of several to one firm that wait, the last says it all. */
function useEditFirm(): { edit: FirmActions['editFirm']; saved: () => Promise<unknown> } {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { notSaved } = useMessages('firms').page;
  const last = useRef(new Map<string, FirmEdit>());
  const line = useRef<Promise<unknown>>(Promise.resolve());

  /** Shows the edit and gives back what was there before. */
  const show = useCallback(
    async (firmId: string, edit: FirmEdit): Promise<FirmEdit | undefined> => {
      await queryClient.cancelQueries({ queryKey: firmsQueryKeys.overview });
      const old = queryClient.getQueryData<FirmsOverview>(firmsQueryKeys.overview);
      const before = old?.firms.find((firm) => firm.id === firmId);
      if (!old || !before) return undefined;
      queryClient.setQueryData<FirmsOverview>(firmsQueryKeys.overview, {
        ...old,
        firms: old.firms.map((firm) => (firm.id === firmId ? { ...firm, ...edit } : firm)),
      });
      return { skippedSteps: before.skippedSteps, setupPlan: before.setupPlan };
    },
    [queryClient]
  );

  const { mutateAsync } = useMutation({
    mutationKey: EDIT_FIRM_KEY,
    scope: { id: 'firm-edits' },
    mutationFn: async ({ firmId, edit }: { firmId: string; edit: FirmEdit }) => {
      if (last.current.get(firmId) === edit) await api.firms.update(firmId, edit);
    },
    onMutate: ({ firmId, edit }) => show(firmId, edit),
    onError: async (cause, { firmId, edit }, before) => {
      showToast({
        tone: 'error',
        title: notSaved,
        description: describeApiError(cause, 'connections'),
      });
      // A newer edit is already on the screen and says it all.
      if (before && last.current.get(firmId) === edit) await show(firmId, before);
    },
    onSettled: () => {
      // Read before the last edit is saved, it would show the ticks as they were.
      if (queryClient.isMutating({ mutationKey: EDIT_FIRM_KEY }) === 1) {
        void queryClient.invalidateQueries({ queryKey: firmsQueryKeys.overview });
      }
    },
  });

  return useMemo(
    () => ({
      edit: (firmId, edit, canSave) => {
        if (!canSave) {
          void show(firmId, edit);
          return;
        }
        last.current.set(firmId, edit);
        // The failure is said by `onError`; the line goes on.
        line.current = mutateAsync({ firmId, edit }).catch(() => undefined);
      },
      saved: () => line.current,
    }),
    [mutateAsync, show]
  );
}

export function useFirmActions(): FirmActions {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { edit: editFirm, saved } = useEditFirm();
  const refresh = useCallback(async (): Promise<void> => {
    // Read before the edits are saved, it would show the ticks as they were.
    await saved();
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: firmsQueryKeys.all }),
      queryClient.invalidateQueries({ queryKey: connectionsQueryKeys.all }),
    ]);
  }, [queryClient, saved]);

  const choose = useWrite(
    async ({ ids, choices }: { ids: readonly string[]; choices: ServiceChoices }) => {
      for (const id of ids) await api.firms.chooseServices(id, choices);
    },
    refresh
  );
  const turnOff = useWrite((id: string) => api.connections.disable(id), refresh);
  const updateConnection = useWrite(
    ({ id, input }: { id: string; input: UpdateConnectionInput }) =>
      api.connections.update(id, input),
    refresh
  );
  const assign = useWrite(
    ({ id, firmId }: ConnectionOfFirm) => api.firms.assignConnection(id, firmId),
    refresh
  );
  const share = useWrite(
    ({ id, firmId }: ConnectionOfFirm) => api.firms.shareConnection(id, firmId),
    refresh
  );
  const detach = useWrite(
    ({ id, firmId }: ConnectionOfFirm) => api.firms.unshareConnection(id, firmId),
    refresh
  );
  const createFirm = useWrite(
    (input: FirmPatch & { name: string }) => api.firms.create(input),
    refresh
  );
  const updateFirm = useWrite(
    ({ firmId, patch }: { firmId: string; patch: FirmPatch }) => api.firms.update(firmId, patch),
    refresh
  );

  return useMemo(
    () => ({
      editFirm,
      choose: (ids, choices) => choose({ ids, choices }),
      turnOff: async (id) => void (await turnOff(id)),
      turnOn: async (id) => void (await updateConnection({ id, input: { status: 'active' } })),
      useForProducts: async (id, capabilities) => {
        const enabledCapabilities = [
          ...new Set([...capabilities, ...PRODUCT_CAPABILITIES]),
        ] as CoreCapability[];
        await updateConnection({ id, input: { enabledCapabilities } });
      },
      assign: (id, firmId) => assign({ id, firmId }),
      share: (id, firmId) => share({ id, firmId }),
      detach: (id, firmId) => detach({ id, firmId }),
      createFirm,
      updateFirm: async (firmId, patch) => void (await updateFirm({ firmId, patch })),
      refresh,
    }),
    [
      assign,
      choose,
      createFirm,
      detach,
      editFirm,
      refresh,
      share,
      turnOff,
      updateConnection,
      updateFirm,
    ]
  );
}
