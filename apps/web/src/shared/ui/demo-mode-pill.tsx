/**
 * DemoModePill
 *
 * The demo-mode read-only notice (OL_DEMO_MODE=true, viewer role), rendered in
 * the shell's top bar. A pill names the mode; clicking it opens a panel with
 * the full sentence. It replaced a sticky strip under the bar that did not fit
 * the floating shell (#4306) and pushed every sticky offset down by its own
 * height (#4526). Not dismissible: sitting in the bar is what keeps it a
 * constant reminder, and opening is click-only so touch behaves like a mouse.
 *
 * The panel is the shared `useAnchoredPopover` + `MotionPopover` pair the
 * language and theme switches use, so it opens and closes with the same
 * motion as every other top-bar panel instead of a look of its own.
 *
 * Analytics consent is captured once at registration (#1743) and is a condition
 * of using the demo (#1938), so the notice carries no analytics affordance.
 */
import {
  forwardRef,
  useImperativeHandle,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { MotionPopover, useAnchoredPopover } from '@openlinker/ui';
import { useMessages } from '../i18n/use-messages';

export type DemoModePillProps = Omit<ComponentPropsWithoutRef<'button'>, 'onClick'>;

/** The panel's widest; on a phone it narrows to the screen less the popover's own gap. */
const PANEL_WIDTH = 340;
const PANEL_EDGE = 16;

function panelWidth(): number {
  return typeof window === 'undefined'
    ? PANEL_WIDTH
    : Math.min(PANEL_WIDTH, window.innerWidth - PANEL_EDGE);
}

function LockIcon(): ReactElement {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

export const DemoModePill = forwardRef<HTMLButtonElement, DemoModePillProps>(function DemoModePill(
  { className = '', onKeyDown, ...props },
  ref,
) {
  const copy = useMessages('ui').demoBanner;
  const width = panelWidth();
  const popover = useAnchoredPopover({ width, placement: 'down', align: 'end' });
  useImperativeHandle(ref, () => popover.anchorRef.current as HTMLButtonElement, [popover.anchorRef]);
  const classes = ['demo-pill', className].filter(Boolean).join(' ');

  // The panel holds no control, so focus stays on the pill and Escape is heard here.
  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    onKeyDown?.(event);
    if (event.key === 'Escape' && popover.open) {
      event.preventDefault();
      popover.close();
    }
  }

  return (
    <>
      {/* The label swaps for a shorter one on narrow screens, so the name is
          set once here rather than read from whichever span is showing. */}
      <button
        ref={popover.anchorRef}
        type="button"
        className={classes}
        aria-label={copy.pill}
        aria-expanded={popover.open}
        onClick={popover.toggle}
        onKeyDown={handleKeyDown}
        {...props}
      >
        <span className="demo-pill__icon">
          <LockIcon />
        </span>
        <span className="demo-pill__label demo-pill__label--full" aria-hidden="true">
          {copy.pill}
        </span>
        <span className="demo-pill__label demo-pill__label--short" aria-hidden="true">
          {copy.pillShort}
        </span>
      </button>
      <MotionPopover
        ref={popover.popoverRef}
        open={popover.open}
        position={popover.position}
        host={popover.host}
        placement="down"
        width={width}
        className="demo-pop"
      >
        <div className="demo-pop__body" role="note" aria-label={copy.label}>
          <span className="demo-pop__icon">
            <LockIcon />
          </span>
          <p className="demo-pop__text">
            <strong>{copy.title}</strong> {copy.body}
          </p>
        </div>
      </MotionPopover>
    </>
  );
});
