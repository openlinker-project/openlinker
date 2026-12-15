/**
 * Last visited path
 *
 * The page the operator was on before the current one, so the Help page can put
 * that page's guides first when it is opened from the menu (no `?from=`). The
 * app layer tracks it (`app/providers/last-visited-path-provider.tsx`); pages
 * only read it.
 *
 * @module shared/lib
 */
import { createContext, useContext } from 'react';

export const LastVisitedPathContext = createContext<string | null>(null);

/** The last path visited before the current page, or `null` when unknown. */
export function useLastVisitedPath(): string | null {
  return useContext(LastVisitedPathContext);
}
