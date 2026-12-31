/**
 * useSalesSpacesOverview and useSalesSpaceActions
 *
 * One read for the whole connections page, and the writes that change it. Every
 * write refreshes that read before it resolves, so the map and the list never
 * show different answers.
 *
 * @module features/sales-spaces/hooks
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
import { salesSpacesQueryKeys } from '../api/sales-spaces.query-keys';
import type {
  SalesSpace,
  SalesSpacePatch,
  SalesSpacesOverview,
  ServiceChoices,
} from '../api/sales-spaces.types';

const PRODUCT_CAPABILITIES: readonly CoreCapability[] = [
  'ProductMaster',
  'InventoryMaster',
  'OrderProcessorManager',
];
const EDIT_SALES_SPACE_KEY = ['sales-spaces', 'edit'] as const;

interface ConnectionOfSalesSpace {
  id: string;
  salesSpaceId: string;
}

export function useSalesSpacesOverview(): UseQueryResult<SalesSpacesOverview> {
  const api = useApiClient();
  return useQuery({
    queryKey: salesSpacesQueryKeys.overview,
    queryFn: () => api.salesSpaces.getOverview(),
  });
}

export type SalesSpaceEdit = Required<Pick<SalesSpacePatch, 'skippedSteps' | 'setupPlan'>>;

export interface SalesSpaceActions {
  choose: (accountIds: readonly string[], choices: ServiceChoices) => Promise<void>;
  turnOff: (connectionId: string) => Promise<void>;
  turnOn: (connectionId: string) => Promise<void>;
  assign: (connectionId: string, salesSpaceId: string) => Promise<void>;
  detach: (connectionId: string, salesSpaceId: string) => Promise<void>;
  createSalesSpace: (input: SalesSpacePatch & { name: string }) => Promise<SalesSpace>;
  updateSalesSpace: (salesSpaceId: string, patch: SalesSpacePatch) => Promise<void>;
  /**
   * Shown at once and saved behind: ticking a tile must not wait for the server.
   * A demo visitor may look at the setup, so their ticks are only shown.
   */
  editSalesSpace: (salesSpaceId: string, edit: SalesSpaceEdit, save: boolean) => void;
  share: (connectionId: string, salesSpaceId: string) => Promise<void>;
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

/** Edits go one after another; of several to one sales space that wait, the last says it all. */
function useEditSalesSpace(): {
  edit: SalesSpaceActions['editSalesSpace'];
  saved: () => Promise<unknown>;
} {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { notSaved } = useMessages('sales-spaces').page;
  const last = useRef(new Map<string, SalesSpaceEdit>());
  const line = useRef<Promise<unknown>>(Promise.resolve());

  /** Shows the edit and gives back what was there before. */
  const show = useCallback(
    async (salesSpaceId: string, edit: SalesSpaceEdit): Promise<SalesSpaceEdit | undefined> => {
      await queryClient.cancelQueries({ queryKey: salesSpacesQueryKeys.overview });
      const old = queryClient.getQueryData<SalesSpacesOverview>(salesSpacesQueryKeys.overview);
      const before = old?.salesSpaces.find((salesSpace) => salesSpace.id === salesSpaceId);
      if (!old || !before) return undefined;
      queryClient.setQueryData<SalesSpacesOverview>(salesSpacesQueryKeys.overview, {
        ...old,
        salesSpaces: old.salesSpaces.map((salesSpace) =>
          salesSpace.id === salesSpaceId ? { ...salesSpace, ...edit } : salesSpace
        ),
      });
      return { skippedSteps: before.skippedSteps, setupPlan: before.setupPlan };
    },
    [queryClient]
  );

  const { mutateAsync } = useMutation({
    mutationKey: EDIT_SALES_SPACE_KEY,
    scope: { id: 'sales-space-edits' },
    mutationFn: async ({ salesSpaceId, edit }: { salesSpaceId: string; edit: SalesSpaceEdit }) => {
      if (last.current.get(salesSpaceId) === edit) await api.salesSpaces.update(salesSpaceId, edit);
    },
    onMutate: ({ salesSpaceId, edit }) => show(salesSpaceId, edit),
    onError: async (cause, { salesSpaceId, edit }, before) => {
      showToast({
        tone: 'error',
        title: notSaved,
        description: describeApiError(cause, 'connections'),
      });
      // A newer edit is already on the screen and says it all.
      if (before && last.current.get(salesSpaceId) === edit) await show(salesSpaceId, before);
    },
    onSettled: () => {
      // Read before the last edit is saved, it would show the ticks as they were.
      if (queryClient.isMutating({ mutationKey: EDIT_SALES_SPACE_KEY }) === 1) {
        void queryClient.invalidateQueries({ queryKey: salesSpacesQueryKeys.overview });
      }
    },
  });

  return useMemo(
    () => ({
      edit: (salesSpaceId, edit, canSave) => {
        if (!canSave) {
          void show(salesSpaceId, edit);
          return;
        }
        last.current.set(salesSpaceId, edit);
        // The failure is said by `onError`; the line goes on.
        line.current = mutateAsync({ salesSpaceId, edit }).catch(() => undefined);
      },
      saved: () => line.current,
    }),
    [mutateAsync, show]
  );
}

export function useSalesSpaceActions(): SalesSpaceActions {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { edit: editSalesSpace, saved } = useEditSalesSpace();
  const refresh = useCallback(async (): Promise<void> => {
    // Read before the edits are saved, it would show the ticks as they were.
    await saved();
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: salesSpacesQueryKeys.all }),
      queryClient.invalidateQueries({ queryKey: connectionsQueryKeys.all }),
    ]);
  }, [queryClient, saved]);

  const choose = useWrite(
    async ({ ids, choices }: { ids: readonly string[]; choices: ServiceChoices }) => {
      for (const id of ids) await api.salesSpaces.chooseServices(id, choices);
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
    ({ id, salesSpaceId }: ConnectionOfSalesSpace) =>
      api.salesSpaces.assignConnection(id, salesSpaceId),
    refresh
  );
  const share = useWrite(
    ({ id, salesSpaceId }: ConnectionOfSalesSpace) =>
      api.salesSpaces.shareConnection(id, salesSpaceId),
    refresh
  );
  const detach = useWrite(
    ({ id, salesSpaceId }: ConnectionOfSalesSpace) =>
      api.salesSpaces.unshareConnection(id, salesSpaceId),
    refresh
  );
  const createSalesSpace = useWrite(
    (input: SalesSpacePatch & { name: string }) => api.salesSpaces.create(input),
    refresh
  );
  const updateSalesSpace = useWrite(
    ({ salesSpaceId, patch }: { salesSpaceId: string; patch: SalesSpacePatch }) =>
      api.salesSpaces.update(salesSpaceId, patch),
    refresh
  );

  return useMemo(
    () => ({
      editSalesSpace,
      choose: (ids, choices) => choose({ ids, choices }),
      turnOff: async (id) => void (await turnOff(id)),
      turnOn: async (id) => void (await updateConnection({ id, input: { status: 'active' } })),
      useForProducts: async (id, capabilities) => {
        const enabledCapabilities = [
          ...new Set([...capabilities, ...PRODUCT_CAPABILITIES]),
        ] as CoreCapability[];
        await updateConnection({ id, input: { enabledCapabilities } });
      },
      assign: (id, salesSpaceId) => assign({ id, salesSpaceId }),
      share: (id, salesSpaceId) => share({ id, salesSpaceId }),
      detach: (id, salesSpaceId) => detach({ id, salesSpaceId }),
      createSalesSpace,
      updateSalesSpace: async (salesSpaceId, patch) =>
        void (await updateSalesSpace({ salesSpaceId, patch })),
      refresh,
    }),
    [
      assign,
      choose,
      createSalesSpace,
      detach,
      editSalesSpace,
      refresh,
      share,
      turnOff,
      updateConnection,
      updateSalesSpace,
    ]
  );
}
