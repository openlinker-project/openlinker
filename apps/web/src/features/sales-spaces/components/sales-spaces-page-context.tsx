/**
 * Sales spaces Page Context
 *
 * What every part of the connections page needs: the open sales space with its
 * accounts, what is chosen on the screen, and the moves.
 *
 * @module features/sales-spaces/components
 */
import { createContext, useContext } from 'react';
import type { PlatformJob } from '../../../shared/plugins';
import type { SetupReturnState } from '../../connections';
import type { SetupPlan, SetupPlanItem } from '../api/sales-spaces.types';
import type { ConnectionCheck } from '../hooks/use-connection-check';
import type { SalesSpaceActions } from '../hooks/use-sales-spaces-overview';
import type {
  Account,
  SalesSpaceView,
  Place,
  TilePlatform,
  Trouble,
} from '../lib/sales-space-view';

export type SalesSpacesView = 'map' | 'list';

export interface SalesSpaceChange {
  plan?: Partial<SetupPlan>;
  skipped?: readonly Place[];
}

export interface SalesSpacesPageValue {
  accounts: readonly Account[];
  salesSpaces: readonly SalesSpaceView[];
  salesSpace: SalesSpaceView;
  /** The accounts of the open sales space. */
  list: readonly Account[];
  platforms: readonly TilePlatform[];
  view: SalesSpacesView;
  /** The card chosen on the map: an account id, or `<cell>:<id>` for what serves it. */
  selected: string | undefined;
  /** Only these accounts are shown (a link with a filter). */
  matches: ReadonlySet<string> | null;
  canWrite: boolean;
  /** Adding opens a form, which a demo visitor may look at. */
  canAdd: boolean;
  actions: SalesSpaceActions;
  /** The account being repaired right now. */
  repairing: string | null;
  select: (key: string | undefined) => void;
  showDetails: (accountId: string | undefined) => void;
  /** Sends one order along the map. */
  showWay: (accountId: string) => void;
  /** What is unfolded in the guide: the platforms, or one platform's wizard. */
  adding: boolean;
  /** Only the platforms that do this job. */
  job: PlatformJob | null;
  setJob: (job: PlatformJob | null) => void;
  connecting: SetupPlanItem | undefined;
  /** What a login on the platform's own page came back with. */
  loginReturn: SetupReturnState;
  /** Add connections: for one place, or for anything. */
  add: (place: Place | null) => void;
  connect: (item: SetupPlanItem) => void;
  /** Folds the platforms or the wizard. */
  fold: () => void;
  changeSalesSpace: (change: SalesSpaceChange) => void;
  nameSalesSpace: (name: string) => Promise<void>;
  check: ConnectionCheck;
  /** The account made by the last wizard. */
  born: string | undefined;
  setBorn: (accountId: string) => void;
  /** Why the last login did not repair this account. */
  repairFailed: { accountId: string; reason: string } | null;
  repair: (trouble: Trouble) => void;
}

export const SalesSpacesPageContext = createContext<SalesSpacesPageValue | null>(null);

export function useSalesSpacesPage(): SalesSpacesPageValue {
  const value = useContext(SalesSpacesPageContext);
  if (value === null)
    throw new Error('useSalesSpacesPage() must be used inside the connections page.');
  return value;
}
