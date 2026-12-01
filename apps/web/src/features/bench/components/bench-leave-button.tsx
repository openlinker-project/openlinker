/**
 * "Back to the app" for staff (#4343, ADR-089)
 *
 * Offered to operator and admin only, never to a packer, and never while the
 * idle lock is showing (the session is anonymous then, so the role is
 * undefined). Leaving sends nothing: verified units are stored server-side and
 * the parcel stays assigned. With a box open the first press asks, because the
 * packer is walking away from a half-packed parcel.
 *
 * The target is the page the user came from (`location.state.from`), else
 * `/orders`.
 *
 * @module apps/web/src/features/bench/components
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';

import { interpolate, useMessages } from '../../../shared/i18n';
import { useBenchOpenBox } from '../hooks/bench-open-box-context';
import { describeBenchParcel } from '../lib/bench-parcel-label';
import { resolveBenchLeaveTarget } from '../lib/bench-leave-target';

export interface BenchLeaveControls {
  /** Leave now, or ask first when a box is open. */
  readonly requestLeave: () => void;
  /** The confirm dialog; render once, anywhere. */
  readonly dialog: ReactElement;
}

export function useBenchLeave(): BenchLeaveControls {
  const copy = useMessages('bench').leave;
  const parcelRefCopy = useMessages('bench').parcelRef;
  const navigate = useNavigate();
  const location = useLocation();
  const box = useBenchOpenBox();
  const [asking, setAsking] = useState(false);

  const go = (): void => {
    setAsking(false);
    void navigate(resolveBenchLeaveTarget(location.state));
  };

  return {
    requestLeave: () => {
      if (box === null) go();
      else setAsking(true);
    },
    dialog:
      asking && box !== null ? (
        <LeavePopover
          body={interpolate(copy.body, {
            parcel: describeBenchParcel(parcelRefCopy, box.reference, box.buyerName, {
              capitalise: true,
            }),
            verified: box.verified,
            total: box.total,
          })}
          onStay={() => {
            setAsking(false);
          }}
          onLeave={go}
        />
      ) : (
        <></>
      ),
  };
}

export function BenchBackButton({
  onLeave,
}: {
  readonly onLeave: () => void;
}): ReactElement {
  const copy = useMessages('bench').leave;
  return (
    <button
      type="button"
      className="bench-back"
      onClick={onLeave}
      aria-label={copy.backAria}
      data-testid="bench-back"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14.5 5.5 8 12l6.5 6.5M8.5 12H20" />
      </svg>
      <span className="bench-back__label">{copy.back}</span>
    </button>
  );
}

/**
 * The mockup's leave prompt: a small popover under the back button, no scrim,
 * the safe choice focused, Escape closes it. It is not a modal, so the page
 * behind stays lit and reachable.
 */
function LeavePopover({
  body,
  onStay,
  onLeave,
}: {
  readonly body: string;
  readonly onStay: () => void;
  readonly onLeave: () => void;
}): ReactElement {
  const copy = useMessages('bench').leave;
  const stay = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    stay.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onStay();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onStay]);
  return createPortal(
    <div className="bench-leave" role="alertdialog" aria-labelledby="bench-leave-title" aria-describedby="bench-leave-body">
      <h3 id="bench-leave-title">{copy.title}</h3>
      <p id="bench-leave-body">{body}</p>
      <span>
        <button type="button" className="bench-btn bench-btn--primary" onClick={onLeave}>
          {copy.confirm}
        </button>
        <button ref={stay} type="button" className="bench-btn bench-btn--ghost" onClick={onStay}>
          {copy.stay}
        </button>
      </span>
    </div>,
    document.body
  );
}
