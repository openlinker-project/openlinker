/**
 * Sidebar icon strip (#4725)
 *
 * What the folded sidebar adds to the ordinary menu rows: an icon opens a menu
 * beside it, in the same popover as the account menu in the top bar. The rows
 * themselves stay `SidebarNav`'s; `RailItem` and `RailTrigger` wrap them and do
 * nothing while the sidebar is wide, in the phone drawer or on the sign-in
 * backdrop.
 *
 * The mouse opens a menu by resting on the icon and a click still goes to the
 * page, so folding never adds a click. A finger has no hover: its first tap
 * opens a submenu. The keyboard opens with Enter or an arrow.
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
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import {
  ChevronRightIcon,
  DropdownMenu,
  DropdownMenuAnimatedContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  Tooltip,
  TooltipAnimatedContent,
  TooltipProvider,
  TooltipTrigger,
} from '@openlinker/ui';

import { NavIcon } from './nav-icons';

const OPEN_DELAY_MS = 120;
/** Moving along the strip with a menu already open. */
const SWITCH_DELAY_MS = 60;
/** Time to cross the gap between the icon and its menu. */
const CLOSE_DELAY_MS = 180;
/** From the icon's tile to just outside the strip's edge. */
const MENU_OFFSET = 14;

type OpenedBy = 'pointer' | 'keyboard';

interface RailMenus {
  openId: string | null;
  openedBy: OpenedBy;
  show: (id: string, by: OpenedBy, delay?: number) => void;
  hide: (delay?: number) => void;
}

const NO_MENUS: RailMenus = {
  openId: null,
  openedBy: 'pointer',
  show: () => undefined,
  hide: () => undefined,
};
const RailMenusContext = createContext<RailMenus>(NO_MENUS);

export const useRailMenus = (): RailMenus => useContext(RailMenusContext);

/** One menu is open at a time. `active` is false while the sidebar is wide. */
export function RailMenusProvider({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState<{ id: string; by: OpenedBy } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const later = useCallback((run: () => void, delay: number): void => {
    window.clearTimeout(timer.current);
    if (delay === 0) run();
    else timer.current = window.setTimeout(run, delay);
  }, []);
  const show = useCallback(
    (id: string, by: OpenedBy, delay = 0): void => later(() => setOpen({ id, by }), delay),
    [later]
  );
  const hide = useCallback((delay = 0): void => later(() => setOpen(null), delay), [later]);

  useEffect(() => {
    if (!active) hide();
  }, [active, hide]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const value = useMemo<RailMenus>(
    () => ({
      openId: active ? open?.id ?? null : null,
      openedBy: open?.by ?? 'pointer',
      show,
      hide,
    }),
    [active, open, show, hide]
  );
  return <RailMenusContext.Provider value={value}>{children}</RailMenusContext.Provider>;
}

interface RailItemProps {
  as?: 'li' | 'div';
  id: string;
  /** False leaves the row exactly as it is. */
  on: boolean;
  className?: string;
  menu: ReactNode;
  /** One page and no submenu: Enter on the icon opens the page, as in the wide menu. */
  single?: boolean;
  children: ReactNode;
}

const RailItemContext = createContext<{ id: string; single: boolean } | null>(null);

export function RailItem({
  as: Tag = 'li',
  id,
  on,
  className,
  menu,
  single = false,
  children,
}: RailItemProps): ReactElement {
  const { openId, openedBy, show, hide } = useRailMenus();
  const row = useRef<HTMLLIElement & HTMLDivElement>(null);
  const open = on && openId === id;
  // Kept through the closing animation, when the shared state has moved on.
  const by = useRef<OpenedBy>('pointer');
  if (open) by.current = openedBy;
  const context = useMemo(() => (on ? { id, single } : null), [on, id, single]);
  const content = <RailItemContext.Provider value={context}>{children}</RailItemContext.Provider>;

  if (!on) return <Tag className={className}>{content}</Tag>;

  // A menu the pointer opened must neither take the focus nor hand it back.
  const keepFocus = (event: Event): void => {
    if (by.current === 'pointer') event.preventDefault();
  };
  return (
    <DropdownMenu
      open={open}
      modal={false}
      onOpenChange={(next) => (next ? show(id, 'keyboard') : hide())}
    >
      <Tag
        ref={row}
        className={className}
        data-rail-item={id}
        data-open={open ? '' : undefined}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') {
            show(id, 'pointer', openId === null ? OPEN_DELAY_MS : SWITCH_DELAY_MS);
          }
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') hide(CLOSE_DELAY_MS);
        }}
      >
        {content}
      </Tag>
      <DropdownMenuAnimatedContent
        open={open}
        side="right"
        align="start"
        sideOffset={MENU_OFFSET}
        alignOffset={-5}
        collisionPadding={12}
        className={['rail-menu', single && 'rail-menu--single'].filter(Boolean).join(' ')}
        onOpenAutoFocus={keepFocus}
        onCloseAutoFocus={keepFocus}
        onInteractOutside={(event) => {
          // A press on the icon itself is the row's business.
          if (row.current?.contains(event.target as Node)) event.preventDefault();
        }}
        onPointerEnter={() => show(id, by.current)}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') hide(CLOSE_DELAY_MS);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft') return;
          by.current = 'keyboard';
          hide();
        }}
      >
        {menu}
      </DropdownMenuAnimatedContent>
    </DropdownMenu>
  );
}

/** Wraps the row's own link or button, which becomes the menu's trigger on the strip. */
export function RailTrigger({ children }: { children: ReactElement }): ReactElement {
  const item = useContext(RailItemContext);
  const { openId, show } = useRailMenus();
  // Noted on the press: a click in older Safari does not say what made it.
  const pressedBy = useRef<string | null>(null);
  if (!item) return children;
  const { id, single } = item;
  return (
    <DropdownMenuTrigger
      asChild
      // The mouse opens on hover and a click goes to the page; the menu's own
      // press-to-open would fight both.
      onPointerDown={(event) => {
        pressedBy.current = event.pointerType;
        event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          show(id, 'keyboard');
        }
        if (event.key === 'Enter' && single) {
          event.preventDefault();
          event.currentTarget.click();
        }
      }}
      onClickCapture={(event) => {
        const touched = pressedBy.current === 'touch';
        pressedBy.current = null;
        if (single || openId === id || !touched) return;
        event.preventDefault();
        event.stopPropagation();
        show(id, 'pointer');
      }}
    >
      {children}
    </DropdownMenuTrigger>
  );
}

export interface RailPin {
  on: boolean;
  label: string;
  toggle: () => void;
}

function PinStar({
  pin,
  onKeyDown,
}: {
  pin: RailPin;
  onKeyDown?: (event: KeyboardEvent) => void;
}): ReactElement {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      tabIndex={-1}
      className="rail-menu__pin"
      aria-checked={pin.on}
      aria-label={pin.label}
      title={pin.label}
      onClick={pin.toggle}
      onKeyDown={onKeyDown}
    >
      <NavIcon name="star" filled={pin.on} />
    </button>
  );
}

/** The name of a submenu that has no page of its own (Diagnostics). */
export function RailMenuHead({ label, pin }: { label: string; pin?: RailPin }): ReactElement {
  return (
    <div className="rail-menu__line" role="none">
      <DropdownMenuLabel className="rail-menu__head">{label}</DropdownMenuLabel>
      {pin ? <PinStar pin={pin} /> : null}
    </div>
  );
}

interface RailMenuLinkProps extends LinkProps {
  current: boolean;
  label: string;
  pin?: RailPin;
  /** A page of a pinned submenu, set in under its parent. */
  sub?: boolean;
}

const focusPage = (line: Element | null | undefined): void =>
  line?.querySelector<HTMLElement>('a')?.focus();

/** A page, and the star that pins it. Right goes to the star, left back to the page. */
export function RailMenuLink({
  current,
  children,
  label,
  pin,
  sub = false,
  ...link
}: RailMenuLinkProps): ReactElement {
  const line = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={line}
      className={['rail-menu__line', sub && 'rail-menu__line--sub'].filter(Boolean).join(' ')}
      role="none"
    >
      <DropdownMenuItem
        asChild
        textValue={label}
        className="rail-menu__row"
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') line.current?.querySelector('button')?.focus();
        }}
      >
        <Link {...link} aria-current={current ? 'page' : undefined}>
          <span className="shell-nav__link-label">{label}</span>
          {children}
        </Link>
      </DropdownMenuItem>
      {pin ? (
        <PinStar
          pin={pin}
          onKeyDown={(event) => {
            const target: Record<string, Element | null | undefined> = {
              ArrowLeft: line.current,
              ArrowUp: line.current?.previousElementSibling,
              ArrowDown: line.current?.nextElementSibling,
            };
            if (!(event.key in target)) return;
            event.preventDefault();
            event.stopPropagation();
            focusPage(target[event.key]);
          }}
        />
      ) : null}
    </div>
  );
}

interface SidebarFoldButtonProps {
  collapsed: boolean;
  /** Stays the same in both states: `aria-expanded` already says which one it is. */
  name: string;
  /** What a press will do. The tooltip shows it and describes the button with it. */
  hint: string;
  controls: string;
  onToggle: () => void;
}

/** The circle on the menu's edge, level with the organisation's name in both states. */
export function SidebarFoldButton({
  collapsed,
  name,
  hint,
  controls,
  onToggle,
}: SidebarFoldButtonProps): ReactElement {
  const [tip, setTip] = useState(false);
  return (
    <TooltipProvider>
      <Tooltip open={tip} onOpenChange={setTip} disableHoverableContent>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="shell-fold"
            aria-expanded={!collapsed}
            aria-controls={controls}
            aria-label={name}
            onClick={onToggle}
          >
            <ChevronRightIcon size={12} />
          </button>
        </TooltipTrigger>
        <TooltipAnimatedContent open={tip} label={hint} side="right" sideOffset={8}>
          {hint}
        </TooltipAnimatedContent>
      </Tooltip>
    </TooltipProvider>
  );
}
