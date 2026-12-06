/**
 * ActionIcon
 *
 * An icon action (check, edit, delete, enable) that says what it does in the same panel
 * `IconWithOnHoverPopoverTooltip` opens, on hover or keyboard focus. Unlike that mark, the click
 * performs the action; the panel only describes it, so a click never opens it. A blocked action
 * stays focusable (`aria-disabled`, not `disabled`) so its reason can still be read.
 *
 * @module shared/ui
 */
import {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  type ComponentPropsWithoutRef,
  type ForwardedRef,
  type ReactElement,
  type ReactNode,
} from 'react';

import { MotionPopover, useAnchoredPopover } from './motion-popover';
import { PopoverCard, type PopoverCardTone } from './popover-card';

/** Hover intent: long enough that sweeping the pointer across a row of icons opens nothing. */
const SHOW_DELAY_MS = 320;
const HIDE_DELAY_MS = 90;
const PANEL_WIDTH = 260;

export type ActionIconTone = 'neutral' | 'danger';

export interface ActionIconProps
  extends Omit<ComponentPropsWithoutRef<'button'>, 'onClick' | 'children' | 'type'> {
  icon: ReactElement;
  /** Accessible name; also the panel title. */
  label: string;
  /** One sentence: what happens on click, or why it cannot. */
  summary: ReactNode;
  tone?: ActionIconTone;
  /** A text button instead of an icon, e.g. "Enable". The panel still shows the icon. */
  text?: string;
  /** The action cannot run now; the click does nothing and the panel says why. */
  blocked?: boolean;
  onClick: () => void;
}

function assignRef<T>(ref: ForwardedRef<T>, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

export const ActionIcon = forwardRef<HTMLButtonElement, ActionIconProps>(function ActionIcon(
  { icon, label, summary, tone = 'neutral', text, blocked, onClick, className, ...rest },
  ref
): ReactElement {
  const pop = useAnchoredPopover<HTMLButtonElement>({ width: PANEL_WIDTH, placement: 'up' });
  // The timers fire after a re-render, so they read the open state through a ref, not a stale closure.
  const openRef = useRef(false);
  openRef.current = pop.open;
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const show = (): void => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (!openRef.current) pop.toggle();
    }, SHOW_DELAY_MS);
  };
  const hide = (): void => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (openRef.current) pop.toggle();
    }, HIDE_DELAY_MS);
  };
  const setRef = useCallback(
    (node: HTMLButtonElement | null): void => {
      pop.anchorRef.current = node;
      assignRef(ref, node);
    },
    [pop.anchorRef, ref]
  );

  const cardTone: PopoverCardTone = blocked ? 'warning' : tone === 'danger' ? 'error' : 'neutral';
  const classes = [
    text ? 'button button--secondary button--sm action-icon--text' : `action-icon action-icon--${tone}`,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <button
        {...rest}
        ref={setRef}
        type="button"
        className={classes}
        aria-label={text ? undefined : label}
        aria-disabled={blocked || undefined}
        onPointerEnter={show}
        onPointerLeave={hide}
        onFocus={show}
        onBlur={hide}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && openRef.current) {
            window.clearTimeout(timer.current);
            pop.toggle();
          }
        }}
        onClick={() => {
          window.clearTimeout(timer.current);
          if (openRef.current) pop.toggle();
          if (!blocked) onClick();
        }}
      >
        {text ?? icon}
      </button>
      <MotionPopover
        ref={pop.popoverRef}
        open={pop.open}
        position={pop.position}
        host={pop.host}
        placement="up"
        width={PANEL_WIDTH}
        className="popover-on-hover"
      >
        <div className="popover-on-hover__body">
          <PopoverCard icon={icon} title={label} summary={summary} tone={cardTone} />
        </div>
      </MotionPopover>
    </>
  );
});
