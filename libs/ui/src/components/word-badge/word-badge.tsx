/**
 * WordBadge, WordBadgeInfo
 *
 * The one status of an order or a parcel: a word, a dot and, when there is
 * something to say, a chevron. The pill then opens a small panel beside itself,
 * so the next row's status stays readable. A mouse previews the panel; a click,
 * a tap, Enter or Space pins it and moves focus inside; Escape goes back to the
 * pill. One panel is open at a time. `StatusBadge` stays the badge for every
 * other status in the app.
 *
 * @module components
 */
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type SyntheticEvent,
} from 'react';

import { interpolate } from '../../labels/interpolate';
import { useUiLabels, type UiLabelGroup } from '../../labels/ui-labels';
import { Popover, PopoverContent, PopoverTrigger } from '../popover/popover';

export type WordBadgeKind = 'todo' | 'hold' | 'bad' | 'sent' | 'done' | 'off';

const PREVIEW_DELAY_MS = 120;
const LEAVE_DELAY_MS = 180;
/** Above this width there is room beside the pill; below it the panel drops under it. */
const PHONE_MAX_PX = 768;

export interface WordBadgeProps {
  kind: WordBadgeKind;
  /** The status word. */
  label: string;
  /** What the panel says, usually a `WordBadgeInfo`. Without it the pill is plain text. */
  info?: ReactNode;
  className?: string;
  labels?: Partial<UiLabelGroup<'wordBadge'>>;
  'data-testid'?: string;
}

/** Closes the pill whose panel is open now. */
let closeOpenPill: (() => void) | null = null;

// The panel renders in a portal, yet its React events still reach the table row,
// whose click opens a side panel.
const stopRow = (event: SyntheticEvent): void => {
  event.stopPropagation();
};

export const WordBadge = forwardRef<HTMLElement, WordBadgeProps>(function WordBadge(
  { kind, label, info, className = '', labels, 'data-testid': testId },
  ref,
) {
  const classes = ['word-badge', `word-badge--${kind}`, className].filter(Boolean).join(' ');
  const face = (
    <>
      <i className="word-badge__dot" aria-hidden="true" />
      {label}
    </>
  );
  if (info === undefined || info === null) {
    return (
      <span ref={ref} className={classes} data-testid={testId}>
        {face}
      </span>
    );
  }
  return (
    <PillWithPanel classes={classes} label={label} info={info} labels={labels} testId={testId}>
      {face}
    </PillWithPanel>
  );
});

type Mode = 'closed' | 'preview' | 'pinned';

function PillWithPanel({
  classes,
  label,
  info,
  labels,
  testId,
  children,
}: {
  classes: string;
  label: string;
  info: ReactNode;
  labels?: Partial<UiLabelGroup<'wordBadge'>>;
  testId?: string;
  children: ReactNode;
}): ReactElement {
  const copy = useUiLabels('wordBadge', labels);
  const [mode, setMode] = useState<Mode>('closed');
  const modeNow = useRef<Mode>(mode);
  modeNow.current = mode;
  /** Whether closing gives the focus back: only after a pin, never after a preview. */
  const returnsFocus = useRef(false);
  if (mode !== 'closed') returnsFocus.current = mode === 'pinned';

  const timer = useRef<number | undefined>(undefined);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const infoId = useId();

  const stopTimer = (): void => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  const close = (): void => {
    stopTimer();
    setMode('closed');
  };
  /** Another pill opened: close, and leave the focus where the person put it. */
  const giveWay = useRef(() => {
    returnsFocus.current = false;
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setMode('closed');
  }).current;
  const open = (next: 'preview' | 'pinned'): void => {
    stopTimer();
    if (closeOpenPill !== giveWay) closeOpenPill?.();
    closeOpenPill = giveWay;
    setMode(next);
  };
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      if (closeOpenPill === giveWay) closeOpenPill = null;
    },
    [giveWay],
  );

  const onMove = (event: PointerEvent): void => {
    // After a scroll the browser reports a pointer that never moved: not a wish to look.
    if (event.pointerType !== 'mouse' || (event.movementX === 0 && event.movementY === 0)) return;
    if (modeNow.current === 'preview') stopTimer();
    else if (modeNow.current === 'closed') {
      timer.current ??= window.setTimeout(() => {
        open('preview');
      }, PREVIEW_DELAY_MS);
    }
  };
  const onLeave = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse') return;
    stopTimer();
    if (modeNow.current === 'preview') timer.current = window.setTimeout(close, LEAVE_DELAY_MS);
  };
  const focusInside = (): void => {
    const target = panel.current?.querySelector<HTMLElement>('a, button') ?? panel.current;
    target?.focus({ preventScroll: true });
  };

  return (
    <span className="word-badge-anchor" onClick={stopRow} onKeyDown={stopRow}>
      <Popover
        dismissOnViewportChange
        open={mode !== 'closed'}
        onOpenChange={(next) => {
          if (!next) close();
        }}
      >
        <PopoverTrigger asChild>
          <button
            ref={button}
            type="button"
            className={`${classes} word-badge--more`}
            aria-label={interpolate(copy.showDetails, { status: label })}
            data-testid={testId}
            onPointerMove={onMove}
            onPointerLeave={onLeave}
            onClick={(event) => {
              // Radix would toggle; a click on a preview pins it instead.
              event.preventDefault();
              if (mode === 'pinned') {
                close();
                return;
              }
              if (mode === 'preview') requestAnimationFrame(focusInside);
              open('pinned');
            }}
          >
            {children}
            <svg className="word-badge__chevron" viewBox="0 0 10 6" aria-hidden="true">
              <path d="M1.5 1.25 5 4.75l3.5-3.5" />
            </svg>
          </button>
        </PopoverTrigger>
        <PopoverContent
          ref={panel}
          animated
          align="start"
          side={window.innerWidth > PHONE_MAX_PX ? 'right' : 'bottom'}
          className="word-badge-panel"
          aria-label={interpolate(copy.details, { status: label })}
          aria-describedby={infoId}
          onPointerMove={() => {
            if (modeNow.current === 'preview') stopTimer();
          }}
          onPointerLeave={onLeave}
          onPointerDown={stopRow}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (modeNow.current === 'pinned') focusInside();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const active = document.activeElement;
            const isStillHere = active === document.body || panel.current?.contains(active) === true;
            if (returnsFocus.current && isStillHere) button.current?.focus({ preventScroll: true });
          }}
        >
          <div className="word-badge-info" id={infoId}>
            {info}
          </div>
        </PopoverContent>
      </Popover>
    </span>
  );
}

export interface WordBadgeFact {
  key: string;
  label: string;
  value: ReactNode;
}

export interface WordBadgeInfoProps {
  /** What is going on. Absent when the panel only carries extra badges. */
  title?: string;
  /** Somebody else's words, such as the carrier's. */
  quote?: string | null;
  /** What to do about it. */
  text?: string;
  facts?: readonly WordBadgeFact[];
  /** Badges and row actions, each group on its own line. */
  extras?: readonly ReactNode[];
  /** One button, or none. */
  action?: ReactNode;
}

export function WordBadgeInfo({
  title,
  quote,
  text,
  facts = [],
  extras = [],
  action,
}: WordBadgeInfoProps): ReactElement {
  return (
    <>
      {title === undefined ? null : (
        <div className="word-badge-info__say">
          <strong>{title}</strong>
          {quote ? <q>{quote}</q> : null}
          {text ? <p>{text}</p> : null}
        </div>
      )}
      {facts.length === 0 ? null : (
        <dl className="word-badge-info__facts">
          {facts.map((fact) => (
            <div key={fact.key}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {extras.map((extra, index) => (
        <div key={index} className="word-badge-info__extra">
          {extra}
        </div>
      ))}
      {action ? <div className="word-badge-info__action">{action}</div> : null}
    </>
  );
}
