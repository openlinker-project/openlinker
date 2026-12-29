/**
 * Bench app layout
 *
 * The pack bench's chrome: the application's own `ShellTopbar`, with no
 * sidebar. The bench used to carry a topbar of its own (#3423), which drifted
 * from the rest of the app and left out the logo; it now renders the same bar
 * every other page does, with the brand mark in it because there is no sidebar
 * to carry one.
 *
 * ## Why this is not `AuthenticatedAppLayout`
 *
 * `/bench` stays a standalone route (`bench-route-placement.test.ts`): the idle
 * lock clears the session on purpose, and that layout answers an anonymous
 * session by navigating to `/login`, which would unmount the bench mid-parcel.
 * This layout therefore never reacts to the session on its own.
 *
 * ## Signing out is different from locking
 *
 * An idle lock keeps the bench mounted and shows its own locked screen. An
 * explicit "Sign out" from the user menu is a person leaving, so it goes to
 * `/login` like it does everywhere else. The query cache is cleared too, as the
 * bench's own lock does, because a shared terminal must not show the next
 * person what the last one was looking at.
 *
 * ## A password change still owed is redirected here, not by the other layout
 *
 * `AuthenticatedAppLayout` owns that redirect for every route under it, but
 * `/bench` is outside it for the reason above, so a packer created with a
 * one-time password would otherwise sit on the bench's generic load error
 * (#3732). The gate is on an authenticated session only, so the idle lock's
 * anonymous session is untouched.
 *
 * ## No search for a packer
 *
 * A packer is sent back to `/bench` from every other page, so a search across
 * orders, products and connections offers them only dead ends - and the
 * palette's own reads (`GET /orders`, `/connections`, `/sync-jobs`) answer a
 * packer with 403. So for a packer, and for a locked bench with nobody signed
 * in, the palette is not mounted at all: no trigger, no Cmd/Ctrl+K, no reads.
 *
 * The provider wraps the TOPBAR only, never `children`. Wrapping the page and
 * swapping the wrapper on the session would remount the bench body the moment
 * the idle lock clears the session - destroying the half-packed box that the
 * lock exists to protect (A3). Only the topbar may remount here.
 *
 * Mounting the provider unconditionally (and only hiding the trigger) would
 * keep the topbar stable across a lock, but `CommandPaletteProvider` issues its
 * four list reads at mount, open or not - so for a packer it would fire exactly
 * the 403s above. The remount is the cheaper cost.
 *
 * ## The packer's name at every width
 *
 * `shell--bench` scopes the one rule that differs from the rest of the app: the
 * user chip's name, hidden below 768 px everywhere else, stays visible here
 * (story A4), since a bench terminal may be narrow.
 *
 * @module app/layouts
 */
import {
  useCallback,
  useLayoutEffect,
  useState,
  type PropsWithChildren,
  type ReactElement,
} from 'react';
import { BenchSettingsSheet } from '../../features/bench/components/bench-settings-sheet';
import { useQueryClient } from '@tanstack/react-query';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';

import { useSession } from '../../shared/auth/use-session';
import { useMessages } from '../../shared/i18n';
import { DropdownMenuItem, useDensity } from '@openlinker/ui';
import { GiftsGuide, GiftsGuideMenuItem } from '../../features/gifts';
import { useToast } from '../../shared/ui/toast-provider';
import { DashboardGlow } from '../dashboard-glow';
import { isAppShellMounted, registerBenchShell } from '../shell-handover';
import { isBenchPathname, useShellHandoverMarker } from '../shell-motion';
import { ShellTopbar } from '../app-shell';
import { NewVersionBar } from '../new-version';
import { BenchIcon } from '../../features/bench/components/bench-icons';
import { TourProvider, useTour } from '../../features/release-center';
import { BenchTourPreviewNote } from '../../features/bench/components/bench-tour-preview';
import { BENCH_PATH, BENCH_RETURNS_PATH } from '../../shared/auth/session-surface';
import { CommandPaletteProvider } from '../command-palette-provider';
import { navRoleOf } from '../nav-registry';
import {
  BenchBackButton,
  BenchOpenBoxProvider,
  BenchReachabilityProvider,
  BenchTopbarStatus,
  useBenchLeave,
  useBenchOpenBox,
  useBenchParcelClosed,
  useBenchQueueDrawer,
  useBenchStationLayout,
} from '../../features/bench';

export function BenchAppLayout({ children }: PropsWithChildren): ReactElement {
  // Both providers sit ABOVE the layout's own hooks: the leave confirm reads the
  // open box and the topbar status reads reachability, and the parcel pane
  // beneath publishes into both without being lifted or remounted.
  // The guide that walks the bench crosses into this layout, so it needs a tour provider here too
  // (the provider carries the running walk over from the app's).
  return (
    <TourProvider>
      <BenchOpenBoxProvider>
        <BenchReachabilityProvider>
          <BenchAppLayoutInner>{children}</BenchAppLayoutInner>
        </BenchReachabilityProvider>
      </BenchOpenBoxProvider>
    </TourProvider>
  );
}

function BenchAppLayoutInner({ children }: PropsWithChildren): ReactElement {
  const { session, clearSession } = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { showToast } = useToast();
  const copy = useMessages('app');
  const benchCopy = useMessages('bench');
  const settingsCopy = benchCopy.stage.settings;
  const [settingsOpen, setSettingsOpen] = useState(false);
  useDensity();
  const leave = useBenchLeave();
  const stationLayout = useBenchStationLayout();
  const parcelClosed = useBenchParcelClosed();
  const openBox = useBenchOpenBox();
  const [, setQueueDrawerOpen] = useBenchQueueDrawer();
  const touring = useTour().stopPaths.includes(BENCH_PATH);
  // Tells `AppShell` it is replacing the bench, so leaving does not replay its first-load fade.
  useLayoutEffect(registerBenchShell, []);
  // And the other way: arriving from the app is a handover, not a first load, so no fade.
  const [fromApp] = useState(isAppShellMounted);
  // Keeps the shell's parts named while the handover to or from the app animates.
  useShellHandoverMarker(isBenchPathname);

  const handleLogout = useCallback((): void => {
    void (async (): Promise<void> => {
      try {
        await clearSession();
      } finally {
        queryClient.clear();
        void navigate('/login', { replace: true });
        showToast({ tone: 'info', description: copy.shell.loggedOut });
      }
    })();
  }, [clearSession, navigate, queryClient, showToast, copy]);

  // A signed-in account still owing its one-time-password change (#3456) must
  // not mount the bench: the API refuses every bench read with 403
  // PASSWORD_CHANGE_REQUIRED, and this route sits outside
  // `AuthenticatedAppLayout`, which is where that redirect otherwise lives
  // (#3732). Keyed on an AUTHENTICATED session only: the idle lock leaves an
  // anonymous one, which must keep rendering the bench's own locked screen.
  // Decided after every hook above so the hook order never changes.
  if (session.status === 'authenticated' && session.user?.mustChangePassword === true) {
    return <Navigate to={{ pathname: '/change-password', search: '?next=%2Fbench' }} replace />;
  }

  const role = navRoleOf(session);
  // A guide walking the bench shows its preview note in the bar on a desk, where the search would be.
  const floatingLayout =
    stationLayout === 'narrow' || stationLayout === 'desk' || stationLayout === 'wide';
  const previewNote =
    touring && floatingLayout && role !== undefined ? <BenchTourPreviewNote /> : null;
  const showSearch = role !== undefined && role !== 'packer' && previewNote === null;

  // Never for a packer, and never under the idle lock (anonymous, so `role` is
  // undefined): the session is cleared there and a link out would bounce a
  // half-verified parcel to /login (ADR-089).
  // A viewer is turned away by the page, and the mockup's refusal bar is plain: no way-back button.
  const staff = role === 'admin' || role === 'operator';
  // A viewer is turned away by the page, and the status reads bench data the API refuses it, so the
  // bar carries no status or sound for that role (the mockup's no-access page shows a plain bar).
  // Nobody signed in is the idle lock: the mockup's locked bar is the brand alone.
  const locked = role === undefined;
  const hasBench = role === 'admin' || role === 'operator' || role === 'packer';
  const status = hasBench ? <BenchTopbarStatus staff={staff} /> : null;
  const slots = {
    alerts: previewNote,
    beforeProfile: status,
    afterBrand: staff ? <BenchBackButton onLeave={leave.requestLeave} /> : null,
    onGroup: staff ? leave.requestLeave : undefined,
    // Tablet and phone keep the queue in a drawer / sheet; the bar's menu
    // button is what opens it (#4344). Wider stations show the queue as a
    // floating column, so there is nothing to open.
    menuIcon: <BenchIcon.Layers size={18} />,
    onOpenMenu:
      hasBench && (stationLayout === 'tablet' || stationLayout === 'phone')
        ? (): void => {
            setQueueDrawerOpen(true);
          }
        : undefined,
    // The gifts guide used to sit in the page header; the header is gone, so it
    // lives in the account menu (#4344).
    menuExtra: (): ReactElement => (
      <>
        <GiftsGuideMenuItem variant="bench" />
        {/* #4624 E3: the bench also receives returned parcels. */}
        {hasBench ? (
          pathname === BENCH_RETURNS_PATH ? (
            <DropdownMenuItem onSelect={() => void navigate(BENCH_PATH)}>
              {copy.userMenu.backToBench}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => void navigate(BENCH_RETURNS_PATH)}>
              {copy.pages.returnsReceive}
            </DropdownMenuItem>
          )
        ) : null}
        <DropdownMenuItem
          onSelect={() => {
            setSettingsOpen(true);
          }}
        >
          {settingsCopy.menu}
        </DropdownMenuItem>
        {staff ? (
          <DropdownMenuItem onSelect={leave.requestLeave}>{benchCopy.leave.back}</DropdownMenuItem>
        ) : null}
      </>
    ),
  };

  return (
    <GiftsGuide variant="bench">
      <BenchSettingsSheet open={settingsOpen} onOpenChange={setSettingsOpen} />
      {/* The brand light behind the bench; it settles on a closed parcel. */}
      {hasBench ? <DashboardGlow closed={parcelClosed} /> : null}
      <div className={`shell shell--no-sidebar shell--bench${fromApp ? ' shell--handover' : ''}`}>
        <div className="shell-main">
          {showSearch ? (
            <CommandPaletteProvider>
              <ShellTopbar showBrand showCrumbs={!locked} {...slots} onLogout={handleLogout} />
            </CommandPaletteProvider>
          ) : (
            <ShellTopbar
              showBrand
              showSearch={false}
              showCrumbs={!locked}
              {...slots}
              onLogout={handleLogout}
            />
          )}
          {/* Never during a parcel: a refresh would close it. */}
          <NewVersionBar held={openBox !== null} />
          <main className="shell-content shell-content--flush">{children}</main>
        </div>
      </div>
      {leave.dialog}
    </GiftsGuide>
  );
}
