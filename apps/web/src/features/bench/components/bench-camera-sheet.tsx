/**
 * The camera sheet and its two ways in (#4362)
 *
 * One component for the live viewfinder (torch pill, close, aim text) and for the
 * camera's own failure (the error words in a chip with "Zamknij"), shared by the open-box
 * dock and the idle dock, so both phones show the same sheet. `BenchCameraButton` is the
 * dock's primary button: while the bench cannot reach the system it says it is waiting
 * instead of looking tappable.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import type { UseBarcodeCameraResult } from '../hooks/use-barcode-camera';

export interface BenchCameraSheetProps {
  readonly camera: UseBarcodeCameraResult;
  /** The words for a camera that cannot start; `null` while it works. */
  readonly problem: string | null;
  /** The error chip is showing (the packer tapped the button, or the start failed). */
  readonly showProblem: boolean;
  readonly onDismissProblem: () => void;
}

export function BenchCameraSheet({
  camera,
  problem,
  showProblem,
  onDismissProblem,
}: BenchCameraSheetProps): ReactElement | null {
  const copy = useMessages('bench').parcel;
  if (!camera.active && !(showProblem && problem !== null)) return null;
  if (!camera.active && problem !== null) {
    return (
      <div className="bench-camera bench-camera--err" data-testid="bench-camera">
        <p className="bench-camera__err" data-testid="bench-dock-camera-problem">
          {problem}
        </p>
        <button type="button" className="bench-btn bench-btn--ghost" onClick={onDismissProblem}>
          {copy.mobile.closeSheet}
        </button>
      </div>
    );
  }
  return (
    <div className="bench-camera" data-testid="bench-camera">
      <div className="bench-camera__bar">
        <button
          type="button"
          className="bench-camera__round"
          aria-label={copy.mobile.scanClose}
          onClick={camera.stop}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
        {camera.torchAvailable ? (
          <button
            type="button"
            className="bench-camera__torch"
            aria-pressed={camera.torchOn}
            onClick={camera.toggleTorch}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 2L5 14h6l-1 8 8-12h-6z" /></svg>
            {copy.mobile.torch}
          </button>
        ) : null}
      </div>
      <div className="bench-camera__frame">
        {/* Muted and inline-playable, or iOS refuses to start the stream. */}
        <video ref={camera.videoRef} className="bench-camera__video" muted playsInline />
        <span className="bench-camera__reticle" aria-hidden="true" />
      </div>
      <p className="bench-camera__aim">{copy.mobile.aim}</p>
      {camera.lastValue === null ? null : (
        <p className="bench-camera__read" data-testid="bench-camera-read">
          {copy.mobile.lastRead} <code>{camera.lastValue}</code>
        </p>
      )}
      <p className="bench-camera__note">{copy.mobile.keepScanning}</p>
    </div>
  );
}

export function BenchCameraButton({
  label,
  waiting,
  onClick,
}: {
  readonly label: string;
  readonly waiting: boolean;
  readonly onClick: () => void;
}): ReactElement {
  const waitingLabel = useMessages('bench').stage.scan.waitingConn;
  return (
    <button type="button" className="bench-dock__camera" disabled={waiting} onClick={onClick}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 7h3l2-2h8l2 2h3v12H3z" /><circle cx="12" cy="13" r="3.5" /></svg>
      {waiting ? waitingLabel : label}
    </button>
  );
}
