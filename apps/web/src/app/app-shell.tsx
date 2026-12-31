/**
 * AppShell
 *
 * Authenticated-app chrome: persistent left nav (a 240 px floating sidebar
 * box from 1024 px, a floating drawer below that), a full-width top bar
 * carrying the brand, a slow brand glow behind the content (DashboardGlow),
 * and the main content slot. Every
 * authenticated route renders inside this shell.
 *
 * Sidebar nav items carry count badges fed by `useNavCounts` (fanning out
 * existing list queries). The sidebar is "variant F" (#4551): a headless top
 * block, pinned shortcuts, fixed group headings and split submenu rows whose
 * open state and pins live in localStorage (`useStoredList`). The topbar hosts breadcrumbs, a live ⌘K command
 * palette trigger (CommandPaletteTrigger → CommandPaletteProvider, #333),
 * an alerts trigger, and a user chip dropdown with the theme, density and
 * language controls.
 *
 * @module shared/ui
 */
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PropsWithChildren,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Link, useLocation, useMatches } from 'react-router-dom';
import { useSession } from '../shared/auth/use-session';
import { interpolate, useMessages, useNumberFormat } from '../shared/i18n';
import { resolveCrumbFromMatches } from './breadcrumbs';
import { buildNavGroups, isAttentionCount, navRoleOf, sessionNeedsOmsRouting } from './nav-registry';
import { useOmsRoutingState } from '../features/fulfillment-authority';
import {
  isNavParent,
  type LiveNavItem,
  type LiveNavParent,
  type NavCountKey,
  type NavGroup,
} from './nav-registry.types';
import { animateSidebarFold } from './sidebar-fold-motion';
import {
  RailItem,
  RailMenuHead,
  RailMenuLink,
  RailMenusProvider,
  RailTrigger,
  SidebarFoldButton,
  useRailMenus,
  type RailPin,
} from './sidebar-rail';
import { NavIcon } from './nav-icons';
import { useStoredFlag } from './hooks/use-stored-flag';
import { useStoredList } from './hooks/use-stored-list';
import { useNavCounts, type NavCounts } from './hooks/use-nav-counts';
import { useScrollEdges } from './hooks/use-scroll-edges';
import { useAnimatedDialogClose } from './hooks/use-animated-dialog-close';
import { useBackdropDismiss } from './hooks/use-backdrop-dismiss';
import { prefersMotion } from '../shared/ui/prefers-motion';
import { motion, useReducedMotionConfig } from 'motion/react';
import { DashboardGlow } from './dashboard-glow';
import { NewVersionBar } from './new-version';
import { isBenchShellMounted, registerAppShell } from './shell-handover';
import { isBenchPathname, useShellHandoverMarker } from './shell-motion';
import { BackgroundGlowToggle } from './background-glow-toggle';
import { Button, ChevronRightIcon, CommandPaletteTrigger, DensityPicker, DropdownMenu, DropdownMenuAnimatedContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, FontSizeToggle, useDensity, useFontSize } from '@openlinker/ui';
import { MenuDrillIn, type MenuDrillDirection } from '../shared/ui/menu-drill-in';
import { useTheme } from '../shared/theme/use-theme';
import { LanguageMenuList, restoreFocusAfterLanguageChange } from '../features/language';
import { EnvironmentBadge } from '../shared/ui/environment-badge';
import { ThemePicker, useThemeOptions } from '../features/appearance';
import { useToast } from '../shared/ui/toast-provider';
import { CommandPaletteProvider, useCommandPalette } from './command-palette-provider';
import { DemoModePill } from '../shared/ui/demo-mode-pill';
import { useSystemConfigQuery } from '../features/system';
import { ReleaseBell } from '../features/release-center';
import { SalesSpaceTagsProvider, useSalesSpaceName } from '../features/sales-spaces';
import { captureDemoEvent, initDemoIntegrations } from '../features/demo';

interface SidebarNavProps {
  ariaLabel: string;
  counts: NavCounts;
  groups: NavGroup[];
  onNavigate?: () => void;
  /**
   * Marks the item with this `to` active instead of matching the URL. Only the
   * login page's background preview (#4029) sets it: it renders this nav on
   * `/login`, where no item would otherwise be active.
   */
  activeTo?: string;
  /**
   * The desktop sidebar only: true while it is folded to icons. Left out, the
   * menu stays plain - no foldable groups, no star on a row with a submenu - as
   * in the phone drawer and on the sign-in backdrop.
   */
  rail?: boolean;
}

// Per browser, not per account: both are layout conveniences, like the theme.
const OPEN_SUBMENUS_KEY = 'ol.nav.open.v1';
const PINS_KEY = 'ol.nav.pins.v1';
// The CLOSED groups are stored, so a new group starts open.
const CLOSED_GROUPS_KEY = 'ol.nav.groups.closed.v1';
const COLLAPSED_KEY = 'ol.nav.collapsed.v1';
const DEFAULT_PINS: readonly string[] = ['/bench', '/orders/failed'];

/**
 * The entry the address belongs to: the longest `to` that is the path or a
 * parent of it, so `/orders/123` lights Orders while `/orders/failed` lights
 * Failed alone. An `end` entry (and `/`, which would match everything) only
 * matches its own path, as `NavLink end` did.
 */
export function activeNavTarget(
  pathname: string,
  targets: readonly { to: string; end?: boolean }[]
): string | undefined {
  let best: string | undefined;
  for (const { to, end } of targets) {
    const exact = end === true || to === '/';
    const matches = exact ? pathname === to : pathname === to || pathname.startsWith(`${to}/`);
    if (matches && (best === undefined || to.length > best.length)) best = to;
  }
  return best;
}

/** What a star stands for: a page, or a whole submenu (`menu:<id>`). */
type Pinnable = Pick<LiveNavItem, 'to' | 'label' | 'title'>;

const parentPin = (parent: LiveNavParent): Pinnable => ({
  to: `menu:${parent.id}`,
  label: parent.label,
});

// A group a plugin adds has no section key, and its contribution carries no
// plugin id. Its label is the plugin's own fixed `groupLabel`, not one of the
// app's translated names. A plugin that translates it itself only finds the
// group open again after a language switch, which is accepted.
const groupKey = (group: NavGroup): string =>
  (group.kind === 'live' ? group.id : undefined) ?? group.label.replace(/\s+/g, '-');

export function SidebarNav({
  ariaLabel,
  counts,
  groups,
  onNavigate,
  activeTo,
  rail: railProp,
}: SidebarNavProps): ReactElement {
  const desktop = railProp !== undefined;
  const rail = railProp ?? false;
  const menus = useRailMenus();
  // A click shows the menu; from the keyboard (detail 0) the focus follows into it.
  const openRailMenu = (event: ReactMouseEvent, id: string): void =>
    menus.show(id, event.detail === 0 ? 'keyboard' : 'pointer');
  // i18n seam (#612): nav-item counts follow the active locale instead of
  // being pinned to en-US. `'en'` maps to BCP 47 `'en-GB'` and `'pl'` to
  // `'pl-PL'`, so each language gets its own grouping separators.
  const numberFormatter = useNumberFormat();
  const shellCopy = useMessages('app').shell;
  const location = useLocation();
  const idPrefix = useId();
  const navRef = useRef<HTMLElement>(null);
  const edges = useScrollEdges(navRef, groups);

  const leaves = useMemo(
    () =>
      groups.flatMap((group) =>
        group.kind === 'live'
          ? group.items.flatMap((entry) =>
              (isNavParent(entry) ? entry.children : [entry]).map((item) => ({
                item,
                parentId: isNavParent(entry) ? entry.id : undefined,
              }))
            )
          : []
      ),
    [groups]
  );
  const usable = leaves.filter(({ item }) => item.locked === undefined);
  const current =
    activeTo ??
    activeNavTarget(
      location.pathname,
      usable.map(({ item }) => item)
    );
  const activeParentId = usable.find(({ item }) => item.to === current)?.parentId;

  const [openIds, setOpenIds] = useStoredList(OPEN_SUBMENUS_KEY, []);
  const [pins, setPins] = useStoredList(PINS_KEY, DEFAULT_PINS);
  const [closedGroups, setClosedGroups] = useStoredList(CLOSED_GROUPS_KEY, []);
  // The submenu holding the open page opens whenever that page changes, so the
  // current row is never hidden behind a closed parent. Held apart from the
  // stored list and merged at render: it is not the user's choice, so a later
  // toggle must not write it to storage. Adjusted during render (not in an
  // effect) so the first paint already shows it open.
  const [autoOpenId, setAutoOpenId] = useState<string | undefined>(undefined);
  const [seenParentId, setSeenParentId] = useState<string | undefined>(undefined);
  if (activeParentId !== seenParentId) {
    setSeenParentId(activeParentId);
    setAutoOpenId(activeParentId);
  }
  const isOpen = (id: string): boolean => !rail && (openIds.includes(id) || id === autoOpenId);
  const openSubmenu = (id: string): void =>
    setOpenIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
  const toggleSubmenu = (id: string): void => {
    if (!isOpen(id)) {
      openSubmenu(id);
      return;
    }
    if (id === autoOpenId) setAutoOpenId(undefined);
    setOpenIds((ids) => ids.filter((x) => x !== id));
  };
  const togglePin = (to: string): void =>
    setPins((list) => (list.includes(to) ? list.filter((x) => x !== to) : [...list, to]));

  const format = (value: number): string => numberFormatter.format(value);
  const alertPill = (value: number): ReactElement | null =>
    value > 0 ? (
      <span
        className="shell-nav__link-count shell-nav__link-count--alert mono-text"
        title={interpolate(shellCopy.navAttention, { count: format(value) })}
      >
        {format(value)}
      </span>
    ) : null;
  const totalBadge = (value: number | null): ReactElement | null =>
    value === null ? null : <span className="shell-nav__link-count mono-text">{format(value)}</span>;
  const countBadge = (key: NavCountKey | undefined): ReactElement | null => {
    if (key === undefined) return null;
    return isAttentionCount(key) ? alertPill(counts[key] ?? 0) : totalBadge(counts[key]);
  };
  const attentionOf = (items: readonly LiveNavItem[]): number =>
    items.reduce(
      (sum, item) => sum + (isAttentionCount(item.countKey) && item.countKey ? (counts[item.countKey] ?? 0) : 0),
      0
    );

  const linkClass = (active: boolean, extra?: string): string =>
    ['shell-nav__link', extra, active && 'shell-nav__link--active'].filter(Boolean).join(' ');
  // The bench's way back needs to know where the user came from (#4343); no
  // other entry carries state.
  const linkState = (to: string): { from: string } | undefined =>
    to === '/bench' ? { from: `${location.pathname}${location.search}` } : undefined;

  const keepFocus = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.preventDefault();
  };
  // One click moves most of a screen, keeping a couple of rows for context.
  const scrollMenu = (direction: 1 | -1): void => {
    const nav = navRef.current;
    if (!nav) {
      return;
    }
    nav.scrollBy({
      top: direction * nav.clientHeight * 0.7,
      behavior: prefersMotion() ? 'smooth' : 'auto',
    });
  };
  // Shared render for a greyed-out, non-clickable nav item (planned items and
  // demo-locked admin areas use the same treatment; only the tooltip source
  // differs). `locked` items also show a lock glyph so the state reads without
  // hovering.
  const renderDisabledItem = (
    label: string,
    reason: string | undefined,
    locked: boolean
  ): ReactElement => (
    <li key={label}>
      <span
        className="shell-nav__link shell-nav__link--disabled"
        role="link"
        aria-disabled="true"
        tabIndex={-1}
        title={reason}
      >
        {locked ? (
          <>
            <span className="shell-nav__link-label">{label}</span>
            <span className="shell-nav__link-lock" aria-hidden="true">
              🔒
            </span>
          </>
        ) : (
          label
        )}
      </span>
    </li>
  );

  // The top block never folds and is always first: a pin to it would only repeat
  // it. The pages inside its submenus still can be pinned.
  const fixed = new Set(
    groups.flatMap((group) =>
      group.kind === 'live' && group.headless
        ? group.items.map((entry) => (isNavParent(entry) ? `menu:${entry.id}` : entry.to))
        : []
    )
  );
  const pinButton = (item: Pinnable): ReactElement | null => {
    if (fixed.has(item.to)) return null;
    const pinned = pins.includes(item.to);
    const label = interpolate(pinned ? shellCopy.unpin : shellCopy.pin, {
      label: item.title ?? item.label,
    });
    return (
      <button
        type="button"
        className="shell-nav__pin"
        aria-pressed={pinned}
        aria-label={label}
        title={label}
        onClick={() => togglePin(item.to)}
      >
        <NavIcon name="star" filled={pinned} />
      </button>
    );
  };

  // The same page as a row of the strip's menu, with the same star.
  const pinOf = (item: Pinnable): RailPin | undefined => {
    if (fixed.has(item.to)) return undefined;
    const on = pins.includes(item.to);
    return {
      on,
      label: interpolate(on ? shellCopy.unpin : shellCopy.pin, { label: item.title ?? item.label }),
      toggle: () => togglePin(item.to),
    };
  };
  const menuRow = (
    item: LiveNavItem,
    label = item.label,
    star: Pinnable = item,
    sub = false
  ): ReactElement =>
    item.locked !== undefined ? (
      <DropdownMenuItem key={item.to} disabled className="rail-menu__row">
        {label}
      </DropdownMenuItem>
    ) : (
      <RailMenuLink
        key={item.to}
        to={item.to}
        state={linkState(item.to)}
        current={item.to === current}
        label={label}
        pin={pinOf(star)}
        sub={sub}
      >
        {countBadge(item.countKey)}
      </RailMenuLink>
    );

  // A whole submenu in the strip's menu: under its own icon, and again under the
  // pins, where its pages are set in.
  const parentRows = (parent: LiveNavParent, sub = false): ReactElement => {
    const home = parent.children.find((child) => child.index && child.locked === undefined);
    return (
      <Fragment key={`menu:${parent.id}`}>
        {home ? (
          menuRow(home, parent.label, parentPin(parent))
        ) : (
          <RailMenuHead label={parent.label} pin={pinOf(parentPin(parent))} />
        )}
        {parent.children
          .filter((child) => child !== home)
          .map((kid) => menuRow(kid, kid.label, kid, sub))}
      </Fragment>
    );
  };

  const renderLeaf = (
    item: LiveNavItem,
    {
      inSubmenu = false,
      pinned = false,
      copy = false,
    }: { inSubmenu?: boolean; pinned?: boolean; copy?: boolean } = {}
  ): ReactElement => {
    if (item.locked !== undefined) return renderDisabledItem(item.label, item.locked, true);
    const label = pinned ? (item.title ?? item.label) : item.label;
    const icon = pinned ? 'star' : inSubmenu ? undefined : item.icon;
    // A pinned shortcut is a copy: only the row in its own place is current.
    const isCurrent = !pinned && !copy && item.to === current;
    return (
      <RailItem
        key={pinned ? `pin:${item.to}` : item.to}
        id={item.to}
        on={rail && !inSubmenu && !pinned}
        className="shell-nav__item"
        single
        menu={rail && !inSubmenu && !pinned ? menuRow(item) : null}
      >
        <RailTrigger>
          <Link
            to={item.to}
            state={linkState(item.to)}
            onClick={onNavigate}
            aria-current={isCurrent ? 'page' : undefined}
            className={linkClass(isCurrent, inSubmenu ? 'shell-nav__link--sub' : undefined)}
          >
            {icon ? <NavIcon name={icon} /> : null}
            <span className="shell-nav__link-label" title={label}>
              {label}
            </span>
            {countBadge(item.countKey)}
          </Link>
        </RailTrigger>
        {pinButton(item)}
      </RailItem>
    );
  };

  // A submenu with its own page (an `index` child) is a split row: the name
  // opens that page and the submenu, the chevron only opens or closes it.
  const renderParent = (parent: LiveNavParent, copy = false): ReactElement => {
    const rowId = copy ? `pin:${parent.id}` : parent.id;
    const open = isOpen(rowId);
    const home = parent.children.find((child) => child.index && child.locked === undefined);
    const kids = parent.children.filter((child) => child !== home);
    const holdsCurrent = !copy && parent.children.some((child) => child.to === current);
    const bodyId = `${idPrefix}-sub-${rowId}`;
    // The parent's own page keeps its attention count in sight; the children's
    // join it only while they are hidden. Totals never roll up.
    const attention = attentionOf([...(home ? [home] : []), ...(open ? [] : kids)]);
    const badge =
      alertPill(attention) ??
      (home?.countKey && !isAttentionCount(home.countKey) ? totalBadge(counts[home.countKey]) : null);
    const holdsClass = holdsCurrent && !open ? 'shell-nav__link--holds' : undefined;
    const icon = copy ? (
      <NavIcon name="star" />
    ) : parent.icon ? (
      <NavIcon name={parent.icon} />
    ) : null;
    const chevron = (
      <span className="shell-nav__chevron" data-open={open ? '' : undefined} aria-hidden="true">
        <ChevronRightIcon size={12} />
      </span>
    );
    return (
      <RailItem
        key={rowId}
        id={rowId}
        on={rail && !copy}
        className="shell-nav__item shell-nav__parent"
        menu={rail && !copy ? parentRows(parent) : null}
      >
        {home ? (
          <div className="shell-nav__split">
            <RailTrigger>
              <Link
                to={home.to}
                state={linkState(home.to)}
                aria-current={!copy && home.to === current ? 'page' : undefined}
                onClick={() => {
                  if (rail) menus.hide();
                  else openSubmenu(rowId);
                  onNavigate?.();
                }}
                className={linkClass(!copy && home.to === current, holdsClass)}
              >
                {icon}
                <span className="shell-nav__link-label" title={parent.label}>
                  {parent.label}
                </span>
                {badge}
              </Link>
            </RailTrigger>
            <button
              type="button"
              className="shell-nav__toggle"
              aria-expanded={open}
              aria-controls={bodyId}
              aria-label={interpolate(open ? shellCopy.collapseNav : shellCopy.expandNav, {
                label: parent.label,
              })}
              onClick={() => toggleSubmenu(rowId)}
            >
              {chevron}
            </button>
            {desktop ? pinButton(parentPin(parent)) : null}
          </div>
        ) : (
          <div className="shell-nav__split">
            <RailTrigger>
              <button
                type="button"
                className={['shell-nav__link', 'shell-nav__subhead', holdsClass]
                  .filter(Boolean)
                  .join(' ')}
                // On the strip these describe the menu, and the trigger sets
                // them. Passing `undefined` would still replace its values.
                {...(rail ? {} : { 'aria-expanded': open, 'aria-controls': bodyId })}
                onClick={(e) => (rail ? openRailMenu(e, parent.id) : toggleSubmenu(rowId))}
              >
                {icon}
                <span className="shell-nav__link-label">{parent.label}</span>
                {badge}
                {chevron}
              </button>
            </RailTrigger>
            {desktop ? pinButton(parentPin(parent)) : null}
          </div>
        )}
        <div className="shell-nav__sub" id={bodyId} data-open={open ? '' : undefined} inert={!open}>
          <ul className="shell-nav__list shell-nav__sublist">
            {kids.map((kid) => renderLeaf(kid, { inSubmenu: true, copy }))}
          </ul>
        </div>
      </RailItem>
    );
  };

  // Pinned shortcuts, in the order they were pinned. Built from what this
  // session can open, so a pin the session may not see is simply not shown.
  const pinnable = new Map(usable.map(({ item }) => [item.to, item] as const));
  const parents = groups.flatMap((group) =>
    group.kind === 'live' ? group.items.filter(isNavParent) : []
  );
  const pinnedRows = pins
    .filter((to) => !fixed.has(to))
    .flatMap((to): (LiveNavItem | LiveNavParent)[] => {
      const entry = pinnable.get(to) ?? parents.find((parent) => parentPin(parent).to === to);
      return entry ? [entry] : [];
    });
  // The strip has no headings, so it always shows every icon.
  const groupOpen = (key: string): boolean => !desktop || rail || !closedGroups.includes(key);
  const foldable = (key: string, body: ReactElement): ReactElement =>
    desktop ? (
      <div
        className="shell-nav__sub shell-nav__groupbody"
        id={`${idPrefix}-group-${key}`}
        data-open={groupOpen(key) ? '' : undefined}
        inert={!groupOpen(key)}
      >
        {body}
      </div>
    ) : (
      body
    );
  const groupHead = (
    key: string,
    label: string,
    entries: readonly (LiveNavItem | LiveNavParent)[],
    labelId?: string
  ): ReactElement => {
    if (!desktop)
      return (
        <p className="shell-nav__label" id={labelId}>
          <span className="shell-nav__label-text">{label}</span>
        </p>
      );
    const open = groupOpen(key);
    const items = entries
      .flatMap((entry) => (isNavParent(entry) ? entry.children : [entry]))
      .filter((item) => item.locked === undefined);
    return (
      <p className="shell-nav__label" id={labelId}>
        <button
          type="button"
          className="shell-nav__grouphead"
          aria-expanded={open}
          aria-controls={`${idPrefix}-group-${key}`}
          inert={rail}
          data-holds={
            !open && key !== 'pins' && items.some((item) => item.to === current) ? '' : undefined
          }
          onClick={() =>
            setClosedGroups((list) =>
              list.includes(key) ? list.filter((x) => x !== key) : [...list, key]
            )
          }
        >
          <span className="shell-nav__label-text">{label}</span>
          {open ? null : alertPill(attentionOf(items))}
          <span className="shell-nav__chevron" data-open={open ? '' : undefined} aria-hidden="true">
            <ChevronRightIcon size={12} />
          </span>
        </button>
      </p>
    );
  };
  const pinsLabelId = `${idPrefix}-pins`;
  const pinsSection = (
    <section
      key="pins"
      className="shell-nav__group shell-nav__group--pins"
      aria-labelledby={pinsLabelId}
    >
      {groupHead('pins', shellCopy.pinned, pinnedRows, pinsLabelId)}
      {rail ? (
        pinnedRows.length === 0 ? null : (
          <ul className="shell-nav__list">
            <RailItem
              id="pins"
              on={rail}
              className="shell-nav__item"
              menu={
                <>
                  <DropdownMenuLabel className="rail-menu__head">
                    {shellCopy.pinned}
                  </DropdownMenuLabel>
                  {pinnedRows.map((item) =>
                    isNavParent(item)
                      ? parentRows(item, true)
                      : menuRow(item, item.title ?? item.label)
                  )}
                </>
              }
            >
              <RailTrigger>
                <button
                  type="button"
                  className="shell-nav__link shell-nav__subhead"
                  aria-label={shellCopy.pinned}
                  onClick={(e) => openRailMenu(e, 'pins')}
                >
                  <NavIcon name="star" filled />
                  <span className="shell-nav__link-label" aria-hidden="true">
                    {shellCopy.pinned}
                  </span>
                </button>
              </RailTrigger>
            </RailItem>
          </ul>
        )
      ) : (
        foldable(
          'pins',
          pinnedRows.length > 0 ? (
            <ul className="shell-nav__list">
              {pinnedRows.map((item) =>
                isNavParent(item) ? renderParent(item, true) : renderLeaf(item, { pinned: true })
              )}
            </ul>
          ) : (
            <p className="shell-nav__hint">{shellCopy.pinHint}</p>
          )
        )
      )}
    </section>
  );
  // After the headless top block, or first when a session has none.
  const pinsAfter = groups[0]?.kind === 'live' && groups[0].headless ? 0 : -1;

  return (
    <div
      className="shell-nav-scroll"
      data-scroll-up={edges.up ? '' : undefined}
      data-scroll-down={edges.down ? '' : undefined}
    >
      {/* Mouse affordance only: keyboard focus already scrolls the menu, so the
          arrows are hidden from assistive tech and out of the tab order. */}
      <button
        type="button"
        className="shell-nav-scroll__arrow shell-nav-scroll__arrow--up"
        aria-hidden="true"
        tabIndex={-1}
        onMouseDown={keepFocus}
        onClick={() => scrollMenu(-1)}
      >
        <span className="shell-nav-scroll__hit">
          <ScrollChevron />
        </span>
      </button>
      <nav ref={navRef} className="shell-nav" aria-label={ariaLabel} data-tour="shell-sidebar">
        {pinsAfter === -1 ? pinsSection : null}
        {groups.map((group, index) => (
          <Fragment key={group.label}>
            <section
              className={
                group.kind === 'live' && group.headless
                  ? 'shell-nav__group shell-nav__group--top'
                  : 'shell-nav__group'
              }
            >
              {group.kind === 'live' && group.headless
                ? null
                : groupHead(groupKey(group), group.label, group.kind === 'live' ? group.items : [])}
              {foldable(
                groupKey(group),
                <ul className="shell-nav__list">
                  {group.kind === 'live'
                    ? group.items.map((entry) =>
                        isNavParent(entry) ? renderParent(entry) : renderLeaf(entry)
                      )
                    : group.items.map((item) => renderDisabledItem(item.label, item.reason, false))}
                </ul>
              )}
            </section>
            {index === pinsAfter ? pinsSection : null}
          </Fragment>
        ))}
      </nav>
      <button
        type="button"
        className="shell-nav-scroll__arrow shell-nav-scroll__arrow--down"
        aria-hidden="true"
        tabIndex={-1}
        onMouseDown={keepFocus}
        onClick={() => scrollMenu(1)}
      >
        <span className="shell-nav-scroll__hit">
          <ScrollChevron />
        </span>
      </button>
    </div>
  );
}

function ScrollChevron(): ReactElement {
  return (
    <svg
      className="shell-nav-scroll__chevron"
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden="true"
    >
      <path
        d="M4 6l4 4 4-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SidebarBrand({ className = '' }: { className?: string }): ReactElement {
  const copy = useMessages('app');
  return (
    <div className={['shell-brand', className].filter(Boolean).join(' ')}>
      <img
        className="shell-brand__mark"
        src="/openlinker-logo.svg"
        alt=""
        aria-hidden="true"
        width={26}
        height={26}
      />
      <span className="shell-brand__name">{copy.brand.name}</span>
      <EnvironmentBadge />
    </div>
  );
}

interface WorkspaceFooterProps {
  onLogout?: () => void;
  username?: string;
  location: 'sidebar_footer' | 'mobile_drawer_footer';
  demoMode: boolean;
  /** The sidebar is folded: one icon stands for the whole block. */
  rail?: boolean;
  /** Desktop only: the button that folds the sidebar, placed level with the organisation's name. */
  foldButton?: ReactElement;
}

function WorkspaceFooter({
  onLogout,
  username,
  location,
  demoMode,
  rail = false,
  foldButton,
}: WorkspaceFooterProps): ReactElement {
  const copy = useMessages('app');
  const salesSpaceName = useSalesSpaceName();
  const menus = useRailMenus();
  const organization = salesSpaceName ?? copy.shell.organization;
  const githubLink = (className: string): ReactElement => (
    <a
      className={className}
      href="https://github.com/openlinker-project/openlinker"
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => captureDemoEvent('demo_opensource_link_clicked', { location })}
    >
      {copy.shell.viewOnGithub} <span aria-hidden="true">↗</span>
    </a>
  );
  // The fold button comes first in both returns, so folding keeps its element and its focus.
  if (!rail || !username) {
    return (
      <div className="shell-workspace">
        {foldButton}
        <div className="shell-workspace__header">
          <strong className="shell-workspace__name">{organization}</strong>
        </div>
        {demoMode ? githubLink('shell-workspace__github-link') : null}
        {username ? (
          <div className="shell-workspace__user">
            <span className="shell-workspace__username">{username}</span>
            {onLogout ? (
              <Button tone="ghost" onClick={onLogout} className="shell-workspace__logout">
                {copy.userMenu.signOut}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div className={demoMode ? 'shell-workspace shell-workspace--demo' : 'shell-workspace'}>
      {foldButton}
      <div className="shell-nav shell-workspace__rail">
        <RailItem
          as="div"
          id="account"
          on={rail}
          className="shell-nav__item"
          menu={
            <>
              {/* No avatar: the top bar already shows it. */}
              <DropdownMenuLabel className="shell-user-chip__view-head">
                <span className="shell-user-chip__identity">
                  <span className="shell-user-chip__menu-name">{organization}</span>
                  <span className="shell-user-chip__menu-email">{username}</span>
                </span>
              </DropdownMenuLabel>
              {demoMode || onLogout ? <DropdownMenuSeparator /> : null}
              {demoMode ? (
                <DropdownMenuItem asChild>{githubLink('rail-menu__row')}</DropdownMenuItem>
              ) : null}
              {onLogout ? (
                <DropdownMenuItem className="shell-user-chip__signout" onSelect={onLogout}>
                  <SignOutIcon />
                  {copy.userMenu.signOut}
                </DropdownMenuItem>
              ) : null}
            </>
          }
        >
          <RailTrigger>
            <button
              type="button"
              className="shell-nav__link shell-nav__subhead"
              aria-label={`${organization}, ${username}`}
              onClick={(event) =>
                menus.show('account', event.detail === 0 ? 'keyboard' : 'pointer')
              }
            >
              <NavIcon name="company" />
            </button>
          </RailTrigger>
        </RailItem>
      </div>
    </div>
  );
}

function TopbarSearchTrigger(): ReactElement {
  const { open } = useCommandPalette();
  return <CommandPaletteTrigger onClick={open} />;
}

function initialsFrom(username: string): string {
  const parts = username.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Theme, background glow, density and text size, in the compact switches. */
function AppearanceControls(): ReactElement {
  const copy = useMessages('app').userMenu;
  const themeCopy = useMessages('ui').theme;
  return (
    <>
      <div className="shell-user-chip__menu-section">
        <div className="shell-user-chip__menu-section-label">{themeCopy.label}</div>
        <ThemePicker size="sm" />
      </div>
      <div className="shell-user-chip__menu-section">
        <div className="shell-user-chip__menu-section-label">{copy.backgroundGlow}</div>
        <BackgroundGlowToggle size="sm" />
      </div>
      <div className="shell-user-chip__menu-section shell-user-chip__menu-section--density">
        <div className="shell-user-chip__menu-section-label">{copy.density}</div>
        <DensityPicker size="sm" />
      </div>
      <div className="shell-user-chip__menu-section">
        <div className="shell-user-chip__menu-section-label">{copy.fontSize}</div>
        <FontSizeToggle size="sm" />
      </div>
    </>
  );
}

// The back control arrives a beat after the panel starts moving, from the side
// it points to, so it reads as the way you came in; the title follows it.
const BACK_ENTRANCE = { type: 'spring', bounce: 0.2, visualDuration: 0.3, delay: 0.05 } as const;
const TITLE_ENTRANCE = { type: 'spring', bounce: 0, visualDuration: 0.28, delay: 0.09 } as const;

function ChevronIcon({ direction }: { direction: 'left' | 'right' }): ReactElement {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d={direction === 'left' ? 'M10 3.5L5.5 8L10 12.5' : 'M6 3.5L10.5 8L6 12.5'}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Half-lit disc: the appearance (light/dark) mark beside the row. */
function AppearanceIcon(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.75" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8 2.25a5.75 5.75 0 0 1 0 11.5Z" fill="currentColor" />
    </svg>
  );
}

function SignOutIcon(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path
        d="M9.5 2.75H4.25a1.5 1.5 0 0 0-1.5 1.5v7.5a1.5 1.5 0 0 0 1.5 1.5H9.5M7 8h6.5m0 0-2.25-2.25M13.5 8l-2.25 2.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The Appearance view's header: a back control and the view's name. */
function AppearanceHeader({
  onBack,
  focusBack,
}: {
  onBack: () => void;
  /** Keyboard entry lands on the back control; a click keeps focus quiet. */
  focusBack: boolean;
}): ReactElement {
  const copy = useMessages('app').userMenu;
  const still = useReducedMotionConfig() ?? false;
  const backRef = useRef<HTMLButtonElement>(null);
  // Keyboard users land on the way out of the view they just opened. After a
  // click the menu itself takes focus instead, so arrows and Escape keep
  // working without a focus ring appearing on a control nobody tabbed to.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const back = backRef.current;
      if (!back) return;
      const target = focusBack ? back : back.closest<HTMLElement>('[role="menu"]');
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusBack]);
  return (
    <div
      className="shell-user-chip__view-head shell-user-chip__view-header"
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft') return;
        event.preventDefault();
        onBack();
      }}
    >
      <motion.button
        ref={backRef}
        type="button"
        className="shell-user-chip__back"
        aria-label={copy.back}
        onClick={onBack}
        initial={still ? false : { opacity: 0, x: -10, scale: 0.85 }}
        animate={{ opacity: 1, x: 0, scale: 1 }}
        transition={BACK_ENTRANCE}
      >
        <ChevronIcon direction="left" />
      </motion.button>
      <motion.span
        className="shell-user-chip__view-title"
        initial={still ? false : { opacity: 0, x: -6 }}
        animate={{ opacity: 1, x: 0 }}
        transition={TITLE_ENTRANCE}
      >
        {copy.appearance}
      </motion.span>
    </div>
  );
}

/** The current theme beside the Appearance row; read only while the menu is open. */
function AppearanceRowValue(): ReactElement {
  const { theme } = useTheme();
  const options = useThemeOptions();
  const label = options.find((option) => option.value === theme)?.label ?? '';
  return <span className="shell-user-chip__appearance-value">{label}</span>;
}

type AccountMenuView = 'main' | 'appearance';

interface UserChipProps {
  email?: string | null;
  onLogout: () => void;
  username: string;
  /** Items a page adds above "Sign out"; `close` shuts the menu (#4342). */
  menuExtra?: (close: () => void) => ReactNode;
}

function UserChip({ email, onLogout, username, menuExtra }: UserChipProps): ReactElement {
  const copy = useMessages('app').userMenu;
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<AccountMenuView>('main');
  const [direction, setDirection] = useState<MenuDrillDirection>(1);
  // Every visit gets its own key: re-entering a view while its previous copy is
  // still sliding out would otherwise revive that copy instead of mounting a
  // fresh one, skipping the entrance and the focus move.
  const [visit, setVisit] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const appearanceRowRef = useRef<HTMLDivElement>(null);
  const returning = useRef(false);
  const openedByPointer = useRef(false);
  // A language picked in this menu remounts the app; focus comes back here.
  useEffect(() => {
    restoreFocusAfterLanguageChange(triggerRef.current);
  }, []);
  // Back from Appearance: focus returns to the row that opened it.
  useEffect(() => {
    if (view !== 'main' || !returning.current) return undefined;
    returning.current = false;
    const frame = requestAnimationFrame(() =>
      appearanceRowRef.current?.focus({ preventScroll: true })
    );
    return () => cancelAnimationFrame(frame);
  }, [view]);

  const openView = (next: AccountMenuView): void => {
    setDirection(next === 'main' ? -1 : 1);
    if (next === 'main') returning.current = true;
    setVisit((previous) => previous + 1);
    setView(next);
  };

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        // Every opening starts on the first view; closing leaves it as is so
        // the panel does not slide while the menu fades out.
        if (next) setView('main');
        setOpen(next);
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          className="shell-user-chip"
          aria-label={interpolate(copy.accountMenu, { username })}
        >
          <span className="shell-user-chip__avatar" aria-hidden="true">
            {initialsFrom(username)}
          </span>
          <span className="shell-user-chip__name">{username}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuAnimatedContent
        open={open}
        align="end"
        sideOffset={6}
        className="shell-user-chip__menu"
        // In the Appearance view Escape steps back before it closes the menu.
        onEscapeKeyDown={(event) => {
          if (view === 'main') return;
          event.preventDefault();
          openView('main');
        }}
      >
        {/* The frame stays put: the head row and the rule under it keep their
            place, and only what is inside them changes. The head cross-fades
            (its back control brings its own entrance); the body glides. */}
        <MenuDrillIn
          className="shell-user-chip__head-slot"
          viewKey={`${view}-${visit}`}
          direction={direction}
          shift={0}
        >
          {view === 'main' ? (
            <DropdownMenuLabel className="shell-user-chip__view-head">
              <span className="shell-user-chip__avatar shell-user-chip__avatar--lg" aria-hidden="true">
                {initialsFrom(username)}
              </span>
              <span className="shell-user-chip__identity">
                <span className="shell-user-chip__menu-name">{username}</span>
                {email ? <span className="shell-user-chip__menu-email">{email}</span> : null}
              </span>
            </DropdownMenuLabel>
          ) : (
            <AppearanceHeader
              focusBack={!openedByPointer.current}
              onBack={() => openView('main')}
            />
          )}
        </MenuDrillIn>
        <DropdownMenuSeparator />
        <MenuDrillIn viewKey={`${view}-${visit}`} direction={direction}>
          {view === 'main' ? (
            <>
              <div className="shell-user-chip__menu-section">
                <div className="shell-user-chip__menu-section-label">{copy.language}</div>
                <LanguageMenuList />
              </div>
              {/* Theme, glow, density and text size slide in from here, inside
                  this same popover, so the menu stays short. */}
              <DropdownMenuItem
                ref={appearanceRowRef}
                textValue={copy.appearance}
                className="shell-user-chip__appearance-row"
                onPointerDown={() => {
                  openedByPointer.current = true;
                }}
                onKeyDown={(event) => {
                  openedByPointer.current = false;
                  if (event.key !== 'ArrowRight') return;
                  event.preventDefault();
                  openView('appearance');
                }}
                onSelect={(event) => {
                  event.preventDefault();
                  openView('appearance');
                }}
              >
                <AppearanceIcon />
                <span className="shell-user-chip__appearance-name">{copy.appearance}</span>
                <AppearanceRowValue />
                <ChevronIcon direction="right" />
              </DropdownMenuItem>
              {menuExtra ? (
                <>
                  <DropdownMenuSeparator />
                  {menuExtra(() => {
                    setOpen(false);
                  })}
                </>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem className="shell-user-chip__signout" onSelect={onLogout}>
                <SignOutIcon />
                {copy.signOut}
              </DropdownMenuItem>
            </>
          ) : (
            <div className="shell-user-chip__settings">
              <AppearanceControls />
            </div>
          )}
        </MenuDrillIn>
      </DropdownMenuAnimatedContent>
    </DropdownMenu>
  );
}

export interface ShellTopbarProps {
  /**
   * Opens the mobile navigation drawer. Omitted by a layout with no sidebar
   * (the pack bench, #3401 follow-up) - a menu button that opens nothing is a
   * control shaped like one that is not.
   */
  readonly onOpenMenu?: () => void;
  /** The menu button's glyph; the bench opens a queue, not a navigation drawer, and says so with its own. */
  readonly menuIcon?: ReactNode;
  /**
   * Renders the brand mark at the start of the bar. Only a layout with no
   * sidebar needs it: everywhere else the sidebar carries the logo.
   */
  readonly showBrand?: boolean;
  /**
   * Renders the command-palette trigger. A layout that does not mount a
   * `CommandPaletteProvider` must pass `false`, since the trigger reads that
   * context.
   */
  readonly showSearch?: boolean;
  /**
   * The notification bell. Only `AppShell` passes one: the pack bench shares
   * this bar and must not reach the release center (a packer has no access).
   */
  readonly alerts?: ReactNode;
  /**
   * Content right after the brand, before the crumbs: a way back or a context
   * switch (#4342). Pages pass what is theirs into named slots; they never
   * fork the bar.
   */
  readonly afterBrand?: ReactNode;
  /**
   * Live status for the current page, right before the profile chip. The
   * generalised form of `alerts`, which stays as an alias.
   */
  readonly beforeProfile?: ReactNode;
  /** Items the page adds to the account menu, above "Sign out". */
  readonly menuExtra?: (close: () => void) => ReactNode;
  /** Makes the crumb group a button (the bench's way back, #4343). */
  readonly onGroup?: () => void;
  /** The locked bench shows the brand and nothing else, as in the mockup. */
  readonly showCrumbs?: boolean;
  readonly onLogout: () => void;
}

/**
 * The application's one topbar. Exported so a layout that deliberately has no
 * sidebar (`BenchAppLayout`) renders the SAME bar rather than a look-alike that
 * drifts. Must sit inside a `CommandPaletteProvider` unless `showSearch` is
 * `false`.
 */
export function ShellTopbar({
  onOpenMenu,
  menuIcon,
  showBrand = false,
  showSearch = true,
  alerts = null,
  afterBrand = null,
  beforeProfile = null,
  menuExtra,
  onGroup,
  showCrumbs = true,
  onLogout,
}: ShellTopbarProps): ReactElement {
  const { session } = useSession();
  const username = session.user?.username;
  const email = session.user?.email ?? null;
  const copy = useMessages('app');
  const crumbs = resolveCrumbFromMatches(useMatches(), copy);

  return (
    <header
      className="shell-topbar"
      data-signed-out={session.status === 'authenticated' ? undefined : 'true'}
    >
      {onOpenMenu ? (
        <button
          type="button"
          onClick={onOpenMenu}
          aria-label={copy.shell.openMenu}
          className="shell-topbar__hamburger"
        >
          {menuIcon ?? <span aria-hidden="true">☰</span>}
        </button>
      ) : null}

      {/* From 1024 px the brand sits in the bar, above the floating sidebar
          box, instead of inside it; CSS shows this copy only there. */}
      {showBrand ? <SidebarBrand /> : <SidebarBrand className="shell-brand--wide" />}

      {afterBrand}

      {showCrumbs ? (
      <nav aria-label={copy.shell.breadcrumb} className="shell-crumbs">
        {onGroup ? (
          <button type="button" className="shell-crumbs__group shell-crumbs__link" onClick={onGroup}>
            {crumbs.group}
          </button>
        ) : (
          <span className="shell-crumbs__group">{crumbs.group}</span>
        )}
        {crumbs.title ? (
          <>
            <span className="shell-crumbs__sep" aria-hidden="true">
              /
            </span>
            <span className="shell-crumbs__current">{crumbs.title}</span>
          </>
        ) : null}
      </nav>
      ) : null}

      {showSearch ? <TopbarSearchTrigger /> : null}

      <div className="shell-topbar__spacer" />

      {alerts}
      {beforeProfile}

      {username ? (
        <UserChip username={username} email={email} onLogout={onLogout} menuExtra={menuExtra} />
      ) : null}
    </header>
  );
}

export function AppShell({ children }: PropsWithChildren): ReactElement {
  const { isReady, session, clearSession } = useSession();
  const [collapsed, setCollapsed] = useStoredFlag(COLLAPSED_KEY);
  const toggleSidebar = (): void => animateSidebarFold(() => setCollapsed(!collapsed));
  const copy = useMessages('app');
  const { showToast } = useToast();
  const systemConfigQuery = useSystemConfigQuery();
  const demoMode = systemConfigQuery.data?.demoMode ?? false;
  const hasInitializedAnalyticsRef = useRef(false);
  const location = useLocation();
  const drawerRef = useRef<HTMLDialogElement>(null);
  // Until the session and the system config are known, the layout fills the
  // shell with a "Preparing workspace" placeholder. It stays invisible for a
  // short check (`.shell--pending`), and the shell fades in once it is settled.
  const settled = isReady && !systemConfigQuery.isPending;
  // Arriving from the pack bench is a route change, not a first load: the bar
  // was already on screen, so the shell must not fade in (see shell-handover).
  const [fromBench] = useState(isBenchShellMounted);
  // Tells the bench layout it is replacing the app, so arriving there does not replay its fade.
  useLayoutEffect(registerAppShell, []);
  // Keeps the shell's parts named while the handover to or from /bench animates.
  useShellHandoverMarker(isBenchPathname);
  // Initialize density at boot so <html data-density="..."> is set before
  // any .data-table renders (avoids a flash of cozy-density rows for
  // users who selected compact). useDensity is a no-op hook for the
  // shell itself — we only call it to drive its useEffect.
  useDensity();
  // Same boot-time reasoning: apply the saved text size before first paint of
  // the tables, not when the user menu is first opened.
  useFontSize();
  const username = session.user?.username;
  const counts = useNavCounts();
  // The session's own role string, and the ONLY place this file reads it.
  //
  // Role-gated nav items (#3108) — e.g. "Pack bench" — need the raw string,
  // since `packer`'s ROLE_PERMISSIONS grant is deliberately empty (ADR-071)
  // and so carries no permission a `requiresPermission` gate could check
  // instead. `navRoleOf` is shared with ⌘K (#3108 review) so the two cannot
  // drift, and its docblock records why it needs no `isReady`: the provider
  // sets session and readiness in one batched callback, so no render observes
  // `authenticated` with `isReady` false and an unresolved session already
  // yields `undefined`.
  //
  // The two booleans below derive from it rather than re-spelling the same
  // expression a third and fourth time (#3204 review). They are a different
  // QUESTION from the nav gate — shell behaviour, not item visibility — but
  // they were the same DERIVATION, which is what the extraction was for. Note
  // the return type is `string | undefined`, not `Role | undefined`: `viewer`
  // is deliberately absent from the FE `Role` union (see `nav-registry.types`),
  // so `isViewerOnly` can only be expressed against the raw string.
  const role = navRoleOf(session);
  const isAdmin = role === 'admin';
  // Demo mode's "write actions are disabled" claim is only true for a
  // viewer-role session — RolesGuard lets admin/operator write fine, so
  // showing the banner to them is actively misleading during a live
  // walkthrough (#1468).
  const isViewerOnly = role === 'viewer';
  // Permission-gated nav items (#2358 review I5) need the session's permission
  // list, not just the admin flag — `/automations` is admin + operator.
  const permissions = session.user?.permissions;
  // `requiresOms` entries (#3505) follow the routing state; the read is only
  // issued for a session that could see one of them.
  const omsRouting = useOmsRoutingState({ enabled: sessionNeedsOmsRouting(permissions, role) });
  const groups = useMemo(
    () => buildNavGroups({ isAdmin, demoMode, permissions, role, omsRouting, copy }),
    [isAdmin, demoMode, permissions, role, omsRouting, copy],
  );

  // Matches --drawer-out on .shell-drawer.
  const { close: closeDrawer, onCancel: onDrawerCancel } = useAnimatedDialogClose(drawerRef, 200);

  const drawerBackdrop = useBackdropDismiss(closeDrawer);

  const openDrawer = useCallback((): void => {
    drawerRef.current?.showModal();
  }, []);

  useEffect(() => {
    closeDrawer();
  }, [location.pathname, closeDrawer]);

  const handleLogout = useCallback((): void => {
    void (async (): Promise<void> => {
      await clearSession();
      showToast({ tone: 'info', description: copy.shell.loggedOut });
    })();
  }, [clearSession, showToast, copy]);

  // Demo-only analytics (#1301) — attempt init once the config query has
  // settled and the account's consent is known. Consent comes from the session
  // (#1938): it is decided at registration or on `/consent`, and a demo viewer
  // without it never reaches this shell. The loader's own guards (demoMode,
  // config presence, consent) make repeat calls a no-op, but
  // hasInitializedAnalyticsRef avoids a redundant dynamic import.
  useEffect(() => {
    if (!systemConfigQuery.isSuccess || hasInitializedAnalyticsRef.current) {
      return;
    }
    if (!isReady || session.status !== 'authenticated') {
      return;
    }
    if (session.user?.analyticsConsent !== true) {
      return;
    }
    hasInitializedAnalyticsRef.current = true;
    void initDemoIntegrations(systemConfigQuery.data, true);
  }, [systemConfigQuery.isSuccess, systemConfigQuery.data, isReady, session]);

  return (
    <CommandPaletteProvider>
      {settled ? <DashboardGlow /> : null}
      <div
        data-sidebar={collapsed ? 'strip' : 'wide'}
        className={
          settled ? `shell shell--app${fromBench ? ' shell--handover' : ''}` : 'shell shell--pending'
        }
      >
        <div className="shell-sidebar" id="shell-sidebar">
          <RailMenusProvider active={collapsed}>
            <SidebarBrand />
            <SidebarNav
              ariaLabel={copy.shell.navPrimary}
              counts={counts}
              groups={groups}
              rail={collapsed}
            />
            <WorkspaceFooter
              username={username}
              onLogout={username ? handleLogout : undefined}
              location="sidebar_footer"
              demoMode={demoMode}
              rail={collapsed}
              foldButton={
                <SidebarFoldButton
                  collapsed={collapsed}
                  name={copy.shell.sideMenu}
                  hint={collapsed ? copy.shell.unfoldMenu : copy.shell.foldMenu}
                  controls="shell-sidebar"
                  onToggle={toggleSidebar}
                />
              }
            />
          </RailMenusProvider>
        </div>

        <dialog
          ref={drawerRef}
          className="shell-drawer"
          aria-label={copy.shell.mobileNavigation}
          onPointerDown={drawerBackdrop.onPointerDown}
          onClick={drawerBackdrop.onClick}
          onCancel={onDrawerCancel}
        >
          <div className="shell-drawer__inner">
            <div className="shell-drawer__header">
              <SidebarBrand />
              <Button
                tone="ghost"
                onClick={closeDrawer}
                aria-label={copy.shell.closeMenu}
                className="shell-drawer__close"
              >
                ✕
              </Button>
            </div>
            <SidebarNav
              ariaLabel={copy.shell.navPrimaryMobile}
              counts={counts}
              groups={groups}
              onNavigate={closeDrawer}
            />
            <WorkspaceFooter
              username={username}
              onLogout={username ? handleLogout : undefined}
              location="mobile_drawer_footer"
              demoMode={demoMode}
            />
          </div>
        </dialog>

        <div className="shell-main">
          <ShellTopbar
            onOpenMenu={openDrawer}
            onLogout={handleLogout}
            alerts={<ReleaseBell />}
            beforeProfile={demoMode && isViewerOnly ? <DemoModePill /> : null}
          />

          <NewVersionBar />

          {/* `key={location.pathname}` retriggers the .shell-content
            cross-fade animation on every route change (#775). */}
          <main key={location.pathname} className="shell-content">
            <SalesSpaceTagsProvider>{children}</SalesSpaceTagsProvider>
          </main>
        </div>
      </div>
    </CommandPaletteProvider>
  );
}
