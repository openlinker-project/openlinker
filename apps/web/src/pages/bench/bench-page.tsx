/**
 * Pack bench (#2413 Surface A, #2416 Surfaces B and C, #2418 Surfaces D–F;
 * spec §§ 2.1–2.6; two-pane desktop and the mobile-first compact bench from
 * the mockup-parity epic #3401)
 *
 * Who is signed in, the idle lock and the handover (#2413), wrapped around the
 * work waiting at the bench (#2416) and the box being packed (#2418).
 *
 * ## TWO layouts, and the compact one is not the desktop one narrowed
 *
 * `docs/plans/mockups/pack-bench-redesign.html` is a 340 px rail beside a 1fr
 * panel, and that pairing is the desktop bench's working shape: a packer reads
 * what is next off the rail while their hands are in the current box.
 *
 * A packer on a phone is holding the box. There is no second column to read,
 * and the thing that matters is that everything they TOUCH is within thumb
 * reach — so below 900 px the bench is rebuilt rather than squeezed: one
 * column, and the scan surface becomes sticky furniture at the bottom
 * (`BenchScanDock`) with the work list summoned over it as a sheet. Squeezing
 * the two-pane layout instead put the scan control at the top of a long scroll,
 * which is the failure this whole epic started from, one device further out.
 *
 * ## Which box is open is page state in BOTH layouts, never a route
 *
 * A route would put the list and the parcel on opposite sides of a navigation,
 * so opening a box would unmount `BenchSurface` and with it the idle lock, the
 * handover and every scan already made; A2 and A3 both hang on that subtree
 * never unmounting. The compact bench's sheet is the same rule applied to the
 * rail: it is rendered OVER the parcel, never instead of it.
 *
 * ## The list is the CHILD of `BenchSurface`, and that placement is the feature
 *
 * `BenchSurface` never unmounts its children, which is how *"locking never
 * discards progress"* (A3) and *"verification progress survives the switch"*
 * (A2) hold.
 *
 * ## `/bench` stays OUTSIDE `AuthenticatedAppLayout`
 *
 * Unchanged from #2413 and load-bearing: the idle lock clears the session on
 * purpose, and that layout answers an anonymous session by navigating to
 * `/login` — which would unmount the bench mid-parcel. `bench-route-placement.test.ts`
 * pins it.
 *
 * ## No frontend role gate, deliberately
 *
 * The bench tolerates an anonymous session and renders its own sign-in, so a
 * gate here would fight the surface it is meant to protect. The enforcement is
 * the API's: `GET /bench/work` is `@Roles('admin','operator','packer')`.
 *
 * @module apps/web/src/pages/bench
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';

import { usePrefetchBenchParcel } from '../../features/bench/hooks/use-prefetch-bench-parcel';
import { BenchSwapContext, type BenchSwapPhase } from '../../features/bench/hooks/bench-swap-context';

import { BenchBoxSlotContext } from '../../features/bench/hooks/bench-box-slot-context';

import {
  BenchNoBox,
  BenchParcelView,
  BenchQueue,
  BenchSalesSpaceContext,
  useBenchSalesSpaceState,
  BenchQueueRail,
  BenchSurface,
  useBenchKeymap,
  useBenchQueueDrawer,
  useBenchStationLayout,
} from '../../features/bench';
import { useMessages } from '../../shared/i18n';
import { BenchIcon } from '../../features/bench/components/bench-icons';
import { vt } from '../../features/bench/lib/bench-view-transition';
import { hasNothingToPack } from '../../features/bench/lib/bench-work-presentation';
import { useBenchWorkQuery } from '../../features/bench/hooks/use-bench-work-query';
import { usePermission } from '../../shared/auth/use-permission';
import { useOmsRoutingState } from '../../features/fulfillment-authority';
import { BenchWorkEmpty } from '../../features/bench/components/bench-work-empty';
import { useSession } from '../../shared/auth/use-session';
import { BENCH_PATH } from '../../shared/auth/session-surface';
import { useTour } from '../../features/release-center';
import { BenchTourPreview } from '../../features/bench/components/bench-tour-preview';

const RAIL_STORAGE_KEY = 'ol.bench.queueRail';

function readRail(): boolean {
  try {
    return window.localStorage.getItem(RAIL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The queue column's rail state, per browser. `L` toggles it. The key waits a
 * beat and is dropped if any other key follows, because a keyboard-wedge
 * scanner types its code in a burst and a letter inside one is data, not a
 * shortcut.
 */
function useQueueRail(): readonly [boolean, () => void] {
  const [rail, setRail] = useState(readRail);
  const toggle = (): void => {
    setRail((previous) => {
      const next = !previous;
      try {
        window.localStorage.setItem(RAIL_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Private mode: the toggle still works for this visit.
      }
      return next;
    });
  };
  useBenchKeymap({ l: toggle }, true);

  return [rail, toggle] as const;
}

/** The mockup's parcel-switch timings: the slide-out lasts 200 ms, the skeleton shows only after 150 ms of waiting. */
const SWAP_OUT_MS = 200;
const SWAP_SKELETON_AFTER_MS = 150;
const SWAP_SKELETON_MIN_MS = 300;
const SWAP_SETTLE_MS = 700;

function prefersCalm(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * Opening a parcel is a three-beat sequence (the mockup's `openRef`): the current one slides out,
 * a skeleton slides in while the parcel loads, then the real content replaces it piece by piece.
 * The skeleton is shown only when the parcel is genuinely slow to arrive (over 150 ms) and then for
 * at least 300 ms, so it never flashes. The parcel is read ahead into the query cache, so the view
 * that mounts finds its data when the read is fast.
 */
function useParcelSwap(
  openWorkId: string | null,
  commit: (workId: string) => void
): { readonly phase: BenchSwapPhase; readonly open: (workId: string) => void } {
  const prefetchParcel = usePrefetchBenchParcel();
  const [phase, setPhase] = useState<BenchSwapPhase>(null);
  const timers = useRef<number[]>([]);
  const run = useRef(0);
  const clear = (): void => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
  };
  useEffect(() => clear, []);
  const open = (workId: string): void => {
    clear();
    run.current += 1;
    const mine = run.current;
    if (prefersCalm() || workId === openWorkId) {
      commit(workId);
      setPhase(null);
      return;
    }
    const t0 = openWorkId === null ? 0 : SWAP_OUT_MS;
    const startedAt = performance.now();
    let loaded = false;
    let skeletonShown = false;
    const at = (ms: number, fn: () => void): void => {
      timers.current.push(
        window.setTimeout(() => {
          if (run.current === mine) fn();
        }, Math.max(0, ms))
      );
    };
    setPhase('out');
    const settle = (): void => {
      loaded = true;
      const elapsed = performance.now() - startedAt;
      const readyAt = skeletonShown
        ? Math.max(elapsed, t0 + SWAP_SKELETON_AFTER_MS + SWAP_SKELETON_MIN_MS)
        : Math.max(elapsed, t0);
      at(readyAt - elapsed, () => {
        if (!skeletonShown) commit(workId);
        setPhase('in');
        at(SWAP_SETTLE_MS, () => {
          setPhase(null);
        });
      });
    };
    void prefetchParcel(workId).then(settle, settle);
    at(t0 + SWAP_SKELETON_AFTER_MS, () => {
      if (loaded) return;
      skeletonShown = true;
      commit(workId);
      setPhase('skel');
    });
  };
  return { phase, open };
}

/**
 * The route (#4360). A signed-in session without `bench:write` (a viewer) is told plainly the bench
 * is not for it, and no bench read is made for it. A SIGNED-OUT session is not refused: the idle
 * lock clears the session on purpose and `BenchSurface` (inside the station) renders the bench's
 * own sign-in over a concealed body, so turning it away here would replace the lock screen with a
 * dead end and unmount a half-verified parcel.
 */
export function BenchPage(): ReactElement | null {
  const copy = useMessages('bench').stage.noAccess;
  const { session, isReady } = useSession();
  const allowed = usePermission('bench:write');
  // A guide walking the bench shows a fixed preview to every role, a viewer included, and never the live station.
  const touring = useTour().stopPaths.includes(BENCH_PATH);
  if (!isReady) return null;
  if (touring && session.status === 'authenticated') return <BenchTourPreview />;
  if (session.status === 'authenticated' && !allowed) {
    return (
      <main className="bench-noaccess" data-testid="bench-no-access">
        <BenchIcon.Lock size={20} />
        <h1>{copy.title}</h1>
        <p>{copy.body}</p>
      </main>
    );
  }
  return <BenchRoutedStation />;
}

/**
 * Without fulfilment routing no parcel can reach a bench, so the station is not offered at all:
 * the not-set-up card stands in for it and no queue, parcel or presence read is made. `unknown`
 * renders nothing (no flash of the station), and `unreadable` falls through to it - the rule the
 * nav uses, so a status outage never locks packers out. A packer's session cannot read the status
 * (the API answers staff only), so for a packer the state stays `unknown` and the gate is staff-side.
 */
function BenchRoutedStation(): ReactElement | null {
  const { session } = useSession();
  const role = session.status === 'authenticated' ? session.user?.role : undefined;
  const staff = role === 'admin' || role === 'operator';
  const routing = useOmsRoutingState({ enabled: staff });
  if (staff && routing === 'unknown') return null;
  if (routing === 'off') return <BenchRoutingOff />;
  // A packer cannot read the who-decides status (the API answers staff only), so the work list's
  // own routing readiness decides for them.
  if (role === 'packer') return <PackerRoutingGate />;
  return <BenchStation />;
}

function BenchRoutingOff(): ReactElement {
  return (
    <main className="bench-station bench-station--off" data-testid="bench-routing-off">
      <BenchWorkEmpty routingReady={false} reason="no-oms-connection" />
    </main>
  );
}

/**
 * For a packer the work list is the only read made until it answers: it carries `routing` (ready
 * or why not), and it shares its cache entry with the station, so passing the gate costs no second
 * request. Pending renders nothing; a failed read falls through to the station, which owns the
 * error and offline states.
 */
const NOT_SET_UP_REASONS: readonly string[] = [
  'no-oms-connection',
  'no-packing-connection',
  'routing-off',
];

function PackerRoutingGate(): ReactElement | null {
  const work = useBenchWorkQuery();
  if (work.isPending) return null;
  const routing = work.data?.routing;
  if (routing !== undefined && !routing.ready && routing.reason !== null && NOT_SET_UP_REASONS.includes(routing.reason)) {
    return <BenchRoutingOff />;
  }
  return <BenchStation />;
}

function BenchStation(): ReactElement {
  // See the module docblock - page state, never a route.
  const benchCopy = useMessages('bench');
  const copy = benchCopy.parcel.mobile;
  const [openWorkId, setOpenWorkId] = useState<string | null>(null);
  const swap = useParcelSwap(openWorkId, setOpenWorkId);
  const openParcel = swap.open;
  // Tablet and phone only: the queue is a drawer / sheet over the stage, opened
  // from the shared topbar's menu button. The stage subtree is never replaced.
  const [drawerOpen, setDrawerOpen] = useBenchQueueDrawer();
  const layout = useBenchStationLayout();
  const [rail, toggleRail] = useQueueRail();
  const salesSpace = useBenchSalesSpaceState();
  const [searchSeed, setSearchSeed] = useState<{ value: string; nonce: number } | undefined>(undefined);
  const [boxSlot, setBoxSlot] = useState<HTMLElement | null>(null);
  const floating = layout === 'narrow' || layout === 'desk' || layout === 'wide';
  const staff = usePermission('orders:write');
  const workQuery = useBenchWorkQuery();
  // With routing off nothing will ever arrive, so the phone and tablet page leaves the queue out.
  const inlineQueue =
    workQuery.data === undefined ||
    workQuery.data.routing.ready ||
    !hasNothingToPack(workQuery.data.works, staff);
  // The column is reserved whenever the layout floats, so the centre keeps the same width with
  // nothing open (as in the mockup) and the stage does not jump when the box arrives.
  const hasBox = floating && openWorkId !== null;

  const list = (
    <BenchQueue
      activeWorkId={openWorkId}
      onCollapse={floating ? toggleRail : undefined}
      searchSeed={searchSeed}
      onOpenParcel={(workId) => {
        openParcel(workId);
        setDrawerOpen(false);
      }}
    />
  );

  const stage =
    openWorkId === null ? (
      <BenchNoBox
        onOpenParcel={(workId) => {
          openParcel(workId);
        }}
        onNarrow={(value) => {
          setSearchSeed((previous) => ({ value, nonce: (previous?.nonce ?? 0) + 1 }));
        }}
      />
    ) : (
      <BenchParcelView
        workId={openWorkId}
        onClose={() => {
          // Back to the list is the item transition in the mockup: the stage rolls out, the queue row stays.
          vt('item', () => {
            setOpenWorkId(null);
          });
        }}
        onOpenParcel={(workId) => {
          openParcel(workId);
        }}
      />
    );

  return (
    <BenchSurface>
      <BenchSalesSpaceContext.Provider value={salesSpace}>
      <BenchBoxSlotContext.Provider value={hasBox ? boxSlot : null}>
      <BenchSwapContext.Provider value={swap.phase}>
      <div className={`bench-station bench-station--${layout}`} data-testid="bench-station">
        <div
          className={`bench-columns${floating && rail ? ' is-rail-off' : ''}${floating ? '' : ' is-onecol'}${floating ? ' has-box' : ''}`}
          data-testid="bench-grid"
        >
          {floating ? (
            <aside className={`bench-float bench-float--left${rail ? ' is-rail' : ''}`} aria-label={benchCopy.station.queue}>
              {rail ? (
                <div key="rail" className="bench-swap bench-swap--rail">
                  <BenchQueueRail
                    onExpand={toggleRail}
                    activeWorkId={openWorkId}
                    onOpenParcel={(workId) => {
                      openParcel(workId);
                    }}
                  />
                </div>
              ) : (
                <div key="full" className="bench-swap bench-swap--full">
                  {list}
                </div>
              )}
            </aside>
          ) : null}
          <main className="bench-center">
            <div className={`bench-measure bench-sw bench-sw--center${swap.phase === null ? '' : ` is-${swap.phase}`}`}>
              {/* Tablet and phone with nothing open: the card first, the queue under it, as in the mockup. */}
              {!floating && openWorkId === null ? (
                <>
                  {stage}
                  {inlineQueue ? <div className="bench-inline-queue">{list}</div> : null}
                </>
              ) : (
                stage
              )}
            </div>
          </main>
          {hasBox ? (
            <aside
              className="bench-float bench-float--right"
              aria-label={benchCopy.stage.box.head}
              data-testid="bench-box-column"
            >
              {/* The column itself never moves, only what is inside it. */}
              <div
                ref={setBoxSlot}
                className={`bench-sw bench-sw--box${swap.phase === null ? '' : ` is-${swap.phase}`}`}
              />
            </aside>
          ) : null}
        </div>
        {/* OVER the stage, never instead of it: the parcel subtree stays
            mounted, so every scan and the idle lock survive a packer glancing
            at what else is waiting. */}
        {!floating && drawerOpen ? (
          <div
            className="bench-scrim"
            data-testid="bench-list-sheet"
            onClick={() => {
              setDrawerOpen(false);
            }}
          >
            <aside
              className={`bench-drawer${layout === 'phone' ? ' bench-drawer--sheet' : ''}`}
              role="dialog"
              aria-modal="true"
              aria-label={benchCopy.station.queue}
              onClick={(event) => {
                event.stopPropagation();
              }}
            >
              <div className="bench-drawer__head">
                <span className="bench-brand">
                  <img src="/openlinker-logo.svg" alt="" aria-hidden="true" width={22} height={22} />
                  <span className="bench-brand__name">{benchCopy.station.brand}</span>
                </span>
                <button
                  type="button"
                  className="bench-sheet__close"
                  aria-label={copy.closeSheet}
                  onClick={() => {
                    setDrawerOpen(false);
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
              </div>
              <div className="bench-drawer__body">{list}</div>
            </aside>
          </div>
        ) : null}
      </div>
      </BenchSwapContext.Provider>
      </BenchBoxSlotContext.Provider>
      </BenchSalesSpaceContext.Provider>
    </BenchSurface>
  );
}
