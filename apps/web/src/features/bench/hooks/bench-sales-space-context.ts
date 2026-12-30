/**
 * The sales space the bench is narrowed to (#4667)
 *
 * For everybody except a packer, who has their own sales spaces and no filter:
 * the server decides what a packer sees. Remembered in this browser, and
 * forgotten by itself when the sales space is gone or is the only one.
 *
 * @module apps/web/src/features/bench/hooks
 */
import { createContext, useContext, useState } from 'react';

import { usePermission } from '../../../shared/auth/use-permission';
import { useSalesSpacesQuery } from '../../sales-spaces';

const STORAGE_KEY = 'openlinker.bench.sales-space';

export interface BenchSalesSpaceFilter {
  /** `null` is all of them. */
  readonly salesSpaceId: string | null;
  readonly setSalesSpaceId: (id: string | null) => void;
}

export const BenchSalesSpaceContext = createContext<BenchSalesSpaceFilter>({
  salesSpaceId: null,
  setSalesSpaceId: () => undefined,
});

export const useBenchSalesSpace = (): BenchSalesSpaceFilter => useContext(BenchSalesSpaceContext);

function readStored(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** The state behind the context; for its one provider, the bench page. */
export function useBenchSalesSpaceState(): BenchSalesSpaceFilter {
  const staff = usePermission('orders:write');
  const salesSpaces = useSalesSpacesQuery().data ?? [];
  const [chosen, setChosen] = useState(readStored);
  const known = staff && salesSpaces.length > 1 && salesSpaces.some(({ id }) => id === chosen);
  return {
    salesSpaceId: known ? chosen : null,
    setSalesSpaceId: (id) => {
      setChosen(id);
      try {
        if (id === null) window.localStorage.removeItem(STORAGE_KEY);
        else window.localStorage.setItem(STORAGE_KEY, id);
      } catch {
        // Private mode: the filter still works for this visit.
      }
    },
  };
}
