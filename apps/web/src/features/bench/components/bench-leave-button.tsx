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
import { useState, type ReactElement } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { interpolate, useMessages } from '../../../shared/i18n';
import { ConfirmDialog } from '../../../shared/ui/confirm-dialog';
import { useBenchOpenBox } from '../hooks/bench-open-box-context';
import { resolveBenchLeaveTarget } from '../lib/bench-leave-target';

export interface BenchLeaveControls {
  /** Leave now, or ask first when a box is open. */
  readonly requestLeave: () => void;
  /** The confirm dialog; render once, anywhere. */
  readonly dialog: ReactElement;
}

export function useBenchLeave(): BenchLeaveControls {
  const copy = useMessages('bench').leave;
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
    dialog: (
      <ConfirmDialog
        open={asking && box !== null}
        onOpenChange={setAsking}
        title={copy.title}
        description={
          box === null
            ? ''
            : interpolate(copy.body, {
                reference: box.reference,
                verified: box.verified,
                total: box.total,
              })
        }
        confirmLabel={copy.confirm}
        cancelLabel={copy.stay}
        onConfirm={go}
      />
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
