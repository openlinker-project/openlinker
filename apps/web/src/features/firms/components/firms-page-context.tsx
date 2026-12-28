/**
 * Firms Page Context
 *
 * What every part of the connections page needs: the open firm with its
 * accounts, what is chosen on the screen, and the moves.
 *
 * @module features/firms/components
 */
import { createContext, useContext } from 'react';
import type { SetupPlanItem } from '../api/firms.types';
import type { FirmActions } from '../hooks/use-firms-overview';
import type { Account, FirmView, Place, TilePlatform, Trouble } from '../lib/firm-view';

export type FirmsView = 'map' | 'list';

export interface FirmsPageValue {
  accounts: readonly Account[];
  firms: readonly FirmView[];
  firm: FirmView;
  /** The accounts of the open firm. */
  list: readonly Account[];
  platforms: readonly TilePlatform[];
  view: FirmsView;
  /** The card chosen on the map: an account id, or `<cell>:<id>` for what serves it. */
  selected: string | undefined;
  /** Only these accounts are shown (a link with a filter). */
  matches: ReadonlySet<string> | null;
  canWrite: boolean;
  /** Adding opens a form, which a demo visitor may look at. */
  canAdd: boolean;
  actions: FirmActions;
  /** The account being repaired right now. */
  repairing: string | null;
  select: (key: string | undefined) => void;
  showDetails: (accountId: string | undefined) => void;
  /** Add connections: for one place, or for anything. */
  add: (place: Place | null) => void;
  connect: (item: SetupPlanItem) => void;
  repair: (trouble: Trouble) => void;
}

export const FirmsPageContext = createContext<FirmsPageValue | null>(null);

export function useFirmsPage(): FirmsPageValue {
  const value = useContext(FirmsPageContext);
  if (value === null) throw new Error('useFirmsPage() must be used inside the connections page.');
  return value;
}
