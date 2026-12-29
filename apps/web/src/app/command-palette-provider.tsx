/**
 * CommandPaletteProvider
 *
 * Wires the global ⌘K command palette for authenticated sessions. Provides:
 * - Global keyboard shortcut (⌘K / Ctrl+K) to open/close the palette
 * - Five result sources: Navigation, Connections, Orders, Products, Sync Jobs
 * - Recent-selections persistence to localStorage (`ol:palette:recent`)
 * - Recents cleared on logout (when session status transitions to 'anonymous')
 *
 * Data queries fire at mount inside the authenticated shell and are served
 * from TanStack Query's cache on subsequent opens. Client-side substring
 * filtering is applied because the Orders and SyncJobs list APIs do not
 * expose a `search` parameter.
 *
 * @module app
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactElement,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { useConnectionsQuery } from '../features/connections/hooks/use-connections-query';
import { useOrdersQuery } from '../features/orders/hooks/use-orders-query';
import { useProductsQuery } from '../features/products/hooks/use-products-query';
import { useSyncJobsQuery } from '../features/sync-jobs/hooks/use-sync-jobs-query';
import { useDebouncedValue } from '../shared/hooks/use-debounced-value';
import { CommandPalette } from '@openlinker/ui';
import type { PaletteGroup, PaletteItem } from '@openlinker/ui';
import { useSession } from '../shared/auth/use-session';
import { useDemoMode } from '../features/system';
import { captureDemoEvent } from '../features/demo';
import { useOmsRoutingState } from '../features/fulfillment-authority';
import {
  baseNavLeaves,
  navLeafAccess,
  navRoleOf,
  sessionNeedsOmsRouting,
  type BaseNavLeafRef,
} from './nav-registry';
import { useMessages, type Messages, type ResolvedCopy } from '../shared/i18n';

// ── Recents ──────────────────────────────────────────────────────────

const RECENTS_KEY = 'ol:palette:recent';
const MAX_RECENTS = 5;

interface RecentEntry {
  id: string;
  label: string;
  to: string;
  description?: string;
}

function loadRecents(): RecentEntry[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as RecentEntry[];
  } catch {
    return [];
  }
}

function saveRecents(entries: RecentEntry[]): void {
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(entries));
  } catch {
    // storage quota exceeded or private mode — silently ignore
  }
}

function clearRecents(): void {
  try {
    localStorage.removeItem(RECENTS_KEY);
  } catch {
    // ignore
  }
}

function pushRecent(entry: RecentEntry, current: RecentEntry[]): RecentEntry[] {
  const deduped = current.filter((r) => r.id !== entry.id);
  return [entry, ...deduped].slice(0, MAX_RECENTS);
}

/** A page's name and the sidebar group it sits under, in the current language. */
function navLeafText(
  { item, group }: Pick<BaseNavLeafRef, 'item' | 'group'>,
  copy: ResolvedCopy<Messages['app']>
): { label: string; description: string } {
  return {
    label: copy.pages[item.page],
    // The top block has no heading, so it shows the address instead.
    description: group.headless ? item.to : copy.sections[group.section],
  };
}

// ── Result-source attribution ────────────────────────────────────────

const SOURCE_BY_PREFIX: Record<string, string> = {
  nav: 'navigation',
  conn: 'connections',
  order: 'orders',
  product: 'products',
  job: 'sync_jobs',
  recent: 'recent',
};

// ── Context ───────────────────────────────────────────────────────────

interface CommandPaletteContextValue {
  open: () => void;
}

const CommandPaletteContext = createContext<CommandPaletteContextValue | null>(null);

export function useCommandPalette(): CommandPaletteContextValue {
  const ctx = useContext(CommandPaletteContext);
  if (!ctx) throw new Error('useCommandPalette must be used inside CommandPaletteProvider');
  return ctx;
}

// ── Provider ──────────────────────────────────────────────────────────

export function CommandPaletteProvider({ children }: PropsWithChildren): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [recents, setRecents] = useState<RecentEntry[]>(() => loadRecents());
  const navigate = useNavigate();
  const { session } = useSession();
  const prevStatusRef = useRef(session.status);

  // Clear recents on logout.
  useEffect(() => {
    if (prevStatusRef.current === 'authenticated' && session.status === 'anonymous') {
      clearRecents();
      setRecents([]);
    }
    prevStatusRef.current = session.status;
  }, [session.status]);

  // Global ⌘K / Ctrl+K shortcut.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if ((event.metaKey || event.ctrlKey) && event.key === 'k') {
        event.preventDefault();
        setIsOpen((prev) => {
          const next = !prev;
          if (next) captureDemoEvent('demo_command_palette_opened', { trigger: 'keyboard' });
          return next;
        });
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Reset query when palette closes.
  useEffect(() => {
    if (!isOpen) setQuery('');
  }, [isOpen]);

  // ── Select handler — defined before memos so it can be in their dep arrays ──

  const handleSelect = useCallback(
    (entry: RecentEntry, isRecentClick = false): void => {
      const prefix = entry.id.split(':')[0] ?? '';
      captureDemoEvent('demo_command_palette_result_selected', {
        source: SOURCE_BY_PREFIX[prefix] ?? 'unknown',
      });
      if (!isRecentClick) {
        const next = pushRecent(entry, recents);
        setRecents(next);
        saveRecents(next);
      }
      setIsOpen(false);
      void navigate(entry.to);
    },
    [navigate, recents]
  );

  // ── Data queries (unconditional — served from TanStack Query cache) ──

  const debouncedQuery = useDebouncedValue(query, 300);
  const searchTerm = debouncedQuery.toLowerCase();

  const connectionsQuery = useConnectionsQuery();
  const statusWords = useMessages('shipments').displayStatus.kinds;
  const ordersQuery = useOrdersQuery(undefined, { limit: 20 });
  const productsQuery = useProductsQuery(
    searchTerm.length >= 2 ? { search: debouncedQuery } : undefined,
    { limit: 10 }
  );
  const syncJobsQuery = useSyncJobsQuery(undefined, { limit: 20 });
  const demoMode = useDemoMode();
  const copy = useMessages('app');
  const isAdmin = session.status === 'authenticated' && session.user?.role === 'admin';
  // Same `requiresOms` gate as the sidebar (#3505) — and the same cached read.
  const omsRouting = useOmsRoutingState({
    enabled: sessionNeedsOmsRouting(session.user?.permissions, navRoleOf(session)),
  });

  // ── Navigation source ─────────────────────────────────────────────

  const navItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];
    // Same gates as the sidebar through the shared `navLeafAccess` (#2358
    // review I5, #3108, #3505, #1379): two independent implementations of this
    // check is how ⌘K became a way around whichever one drifted. Only `open`
    // entries are listed, so a locked admin area stays out of reach here too.
    for (const { item, group } of baseNavLeaves()) {
      const access = navLeafAccess(item, {
        isAdmin,
        demoMode,
        permissions: session.user?.permissions,
        role: navRoleOf(session),
        omsRouting,
      });
      if (access !== 'open') continue;
      const { label, description } = navLeafText({ item, group }, copy);
      if (
        searchTerm.length === 0 ||
        label.toLowerCase().includes(searchTerm) ||
        item.to.toLowerCase().includes(searchTerm)
      ) {
        items.push({
          id: 'nav:' + item.to,
          label,
          description,
          onSelect: () => handleSelect({ id: 'nav:' + item.to, label, description, to: item.to }),
        });
      }
    }
    return items;
  }, [
    searchTerm,
    handleSelect,
    demoMode,
    isAdmin,
    session.status,
    session.user?.permissions,
    session.user?.role,
    omsRouting,
    copy,
  ]);

  // ── Connection source ─────────────────────────────────────────────

  const connectionItems = useMemo<PaletteItem[]>(() => {
    const conns = connectionsQuery.data ?? [];
    return conns
      .filter(
        (c) =>
          searchTerm.length === 0 ||
          c.name.toLowerCase().includes(searchTerm) ||
          c.platformType.toLowerCase().includes(searchTerm)
      )
      .slice(0, 5)
      .map((c) => ({
        id: 'conn:' + c.id,
        label: c.name,
        description: c.platformType,
        onSelect: () =>
          handleSelect({
            id: 'conn:' + c.id,
            label: c.name,
            to: '/connections/' + c.id,
            description: c.platformType,
          }),
      }));
  }, [connectionsQuery.data, searchTerm, handleSelect]);

  // ── Order source ──────────────────────────────────────────────────

  const orderItems = useMemo<PaletteItem[]>(() => {
    const orders = ordersQuery.data?.items ?? [];
    return orders
      .filter((o) => {
        if (searchTerm.length === 0) return true;
        const label = o.syncStatus[0]?.externalOrderNumber ?? o.internalOrderId;
        return label.toLowerCase().includes(searchTerm);
      })
      .slice(0, 5)
      .map((o) => {
        const label = o.syncStatus[0]?.externalOrderNumber ?? o.internalOrderId;
        const description = o.displayStatus ? statusWords[o.displayStatus.kind] : undefined;
        return {
          id: 'order:' + o.internalOrderId,
          label,
          description,
          onSelect: () =>
            handleSelect({
              id: 'order:' + o.internalOrderId,
              label,
              to: '/orders/' + o.internalOrderId,
              description,
            }),
        };
      });
  }, [ordersQuery.data, searchTerm, handleSelect, statusWords]);

  // ── Product source ────────────────────────────────────────────────

  const productItems = useMemo<PaletteItem[]>(() => {
    const products = productsQuery.data?.items ?? [];
    return products.slice(0, 5).map((p) => ({
      id: 'product:' + p.id,
      label: p.name,
      description: p.sku ?? undefined,
      onSelect: () =>
        handleSelect({
          id: 'product:' + p.id,
          label: p.name,
          to: '/products/' + p.id,
          description: p.sku ?? undefined,
        }),
    }));
  }, [productsQuery.data, handleSelect]);

  // ── Sync job source ───────────────────────────────────────────────

  const syncJobItems = useMemo<PaletteItem[]>(() => {
    const jobs = syncJobsQuery.data?.items ?? [];
    return jobs
      .filter((j) => {
        if (searchTerm.length === 0) return true;
        return (
          j.jobType.toLowerCase().includes(searchTerm) || j.id.toLowerCase().includes(searchTerm)
        );
      })
      .slice(0, 5)
      .map((j) => ({
        id: 'job:' + j.id,
        label: j.jobType,
        description: j.status,
        onSelect: () =>
          handleSelect({
            id: 'job:' + j.id,
            label: j.jobType,
            to: '/jobs-logs/' + j.id,
            description: j.status,
          }),
      }));
  }, [syncJobsQuery.data, searchTerm, handleSelect]);

  // ── Recent source ─────────────────────────────────────────────────

  const recentItems = useMemo<PaletteItem[]>(() => {
    if (searchTerm.length > 0) return [];
    const navLeaves = new Map(baseNavLeaves().map((leaf) => ['nav:' + leaf.item.to, leaf]));
    return recents.map((r) => {
      // A page's name was stored in the language of the day it was picked.
      const leaf = navLeaves.get(r.id);
      const text = leaf ? navLeafText(leaf, copy) : r;
      return {
        id: 'recent:' + r.id,
        label: text.label,
        description: text.description,
        onSelect: () => handleSelect(r, true),
      };
    });
  }, [recents, searchTerm, handleSelect, copy]);

  // ── Groups assembly ───────────────────────────────────────────────

  const groups = useMemo<PaletteGroup[]>(() => {
    const out: PaletteGroup[] = [];
    if (recentItems.length > 0) out.push({ key: 'recents', heading: copy.palette.recent, items: recentItems });
    if (navItems.length > 0) out.push({ key: 'nav', heading: copy.palette.navigation, items: navItems });
    if (connectionItems.length > 0)
      out.push({ key: 'connections', heading: copy.palette.connections, items: connectionItems });
    if (orderItems.length > 0) out.push({ key: 'orders', heading: copy.palette.orders, items: orderItems });
    if (productItems.length > 0)
      out.push({ key: 'products', heading: copy.palette.products, items: productItems });
    if (syncJobItems.length > 0) out.push({ key: 'jobs', heading: copy.palette.jobs, items: syncJobItems });
    return out;
  }, [recentItems, navItems, connectionItems, orderItems, productItems, syncJobItems, copy]);

  const isLoading =
    connectionsQuery.isLoading ||
    ordersQuery.isLoading ||
    productsQuery.isFetching ||
    syncJobsQuery.isLoading;

  const ctx = useMemo<CommandPaletteContextValue>(
    () => ({
      open: () => {
        captureDemoEvent('demo_command_palette_opened', { trigger: 'click' });
        setIsOpen(true);
      },
    }),
    []
  );

  return (
    <CommandPaletteContext.Provider value={ctx}>
      {children}
      <CommandPalette
        open={isOpen}
        onOpenChange={setIsOpen}
        query={query}
        onQueryChange={setQuery}
        groups={groups}
        loading={isLoading && groups.length === 0}
      />
    </CommandPaletteContext.Provider>
  );
}
