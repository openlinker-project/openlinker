/**
 * Embedded Setup
 *
 * A platform wizard runs as a page of its own, or inside the connections page
 * (#4679). Inside, this context tells it whose connection it makes and what for,
 * and the page, not the wizard, decides what comes next. A wizard rendered
 * without the context behaves exactly as before.
 *
 * @module features/connections/lib
 */
import { createContext, useContext, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PlatformPlace } from '../../../shared/plugins';
import type { Connection, CoreCapability } from '../api/connections.types';

export interface EmbeddedSetup {
  salesSpaceId: string;
  /** One contract for many sales spaces: it belongs to none of them, the page shares it afterwards. */
  shared: boolean;
  /** The item of the sales space's setup plan this wizard connects. */
  setupItemId: string;
  /** What the platform was ticked for. */
  roles: readonly PlatformPlace[];
  /** The platform's own place: only a shop can do several jobs on one connection. */
  place: PlatformPlace;
  onCreated: (connection: Pick<Connection, 'id' | 'name'>) => void;
  /** Where the page shows what the wizard still has to say once it is folded away. */
  afterwards: HTMLElement | null;
}

export const EmbeddedSetupContext = createContext<EmbeddedSetup | null>(null);

export const useEmbeddedSetup = (): EmbeddedSetup | null => useContext(EmbeddedSetupContext);

/**
 * What the operator must still see or answer after the connection is made. A
 * wizard page shows it in place; inside the connections page, where the wizard
 * is folded away by then, it stands under the answer that it is connected.
 */
export function AfterSetup({ children }: { children: ReactNode }): ReactElement | null {
  const setup = useEmbeddedSetup();
  if (!setup) return <>{children}</>;
  return setup.afterwards && createPortal(children, setup.afterwards);
}

/** What the server needs to file a new connection under its sales space and its plan item. */
export function salesSpaceTarget(setup: EmbeddedSetup | null): {
  salesSpaceId?: string;
  setupItemId?: string;
} {
  return setup && !setup.shared
    ? { salesSpaceId: setup.salesSpaceId, setupItemId: setup.setupItemId }
    : {};
}

const CAPABILITIES_OF: Partial<Record<PlatformPlace, readonly CoreCapability[]>> = {
  sales: ['OrderSource'],
  products: ['ProductMaster', 'InventoryMaster', 'OrderProcessorManager'],
  invoices: ['Invoicing', 'Fiscalization'],
};

/** The capabilities of a shop, cut to what it was ticked for. */
export function fitToRoles(
  setup: EmbeddedSetup | null,
  capabilities: readonly CoreCapability[]
): CoreCapability[] {
  if (setup?.place !== 'products') return [...capabilities];
  const unwanted = Object.entries(CAPABILITIES_OF)
    .filter(([place]) => !setup.roles.includes(place as PlatformPlace))
    .flatMap(([, of]) => of);
  const wanted: CoreCapability[] = setup.roles.includes('sales') ? ['OrderSource'] : [];
  return [...new Set([...capabilities, ...wanted])].filter((c) => !unwanted.includes(c));
}

/** Starting values of a wizard that asks about capabilities: the ticks are already made. */
export function useSetupDefaults<T extends { enabledCapabilities?: CoreCapability[] }>(
  defaults: T
): T {
  const setup = useEmbeddedSetup();
  const [values] = useState(() =>
    setup && defaults.enabledCapabilities
      ? { ...defaults, enabledCapabilities: fitToRoles(setup, defaults.enabledCapabilities) }
      : defaults
  );
  return values;
}

/* ---------------------------------------------------------------- a login on the platform's own page */

const STORAGE_KEY = 'openlinker.setup-return';

/** Where to come back to after a login on the platform's page, matched on the OAuth `state`. */
export function rememberSetupReturn(setup: EmbeddedSetup | null, state: string): void {
  if (!setup) return;
  try {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state,
        salesSpaceId: setup.salesSpaceId,
        setupItemId: setup.setupItemId,
        shared: setup.shared,
      })
    );
  } catch {
    // Storage blocked: the callback page then shows its own summary, as before.
  }
}

export interface SetupReturn {
  /** The place in the queue the login started from. */
  to: string;
  shared: boolean;
}

/** `null` when the login did not start in the queue. */
export function peekSetupReturn(state: string | null): SetupReturn | null {
  if (!state) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as {
      state?: unknown;
      salesSpaceId?: unknown;
      setupItemId?: unknown;
      shared?: unknown;
    } | null;
    if (saved?.state !== state) return null;
    const { salesSpaceId, setupItemId } = saved;
    if (typeof salesSpaceId !== 'string' || typeof setupItemId !== 'string') return null;
    const params = new URLSearchParams({ space: salesSpaceId, connect: setupItemId });
    return { to: `/connections?${params.toString()}`, shared: saved.shared === true };
  } catch {
    return null;
  }
}

export function clearSetupReturn(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

/** What the queue is told after a login, carried in the location's state. */
export interface SetupReturnState {
  /** Why it did not go through. */
  setupLoginFailed?: string;
  /** A contract for many sales spaces was connected; the page still has to share it. */
  setupShared?: string;
}

export const readSetupReturn = (state: unknown): SetupReturnState =>
  typeof state === 'object' && state !== null ? state : {};
