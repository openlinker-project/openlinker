/**
 * The bench's bottom bar on a phone or tablet (#3401, #4362)
 *
 * Three things within thumb reach, as in the mockup: how much is in the box (tap to jump to
 * the list), the camera, and undo. The reading matter and the scan field scroll above it;
 * everything the packer needs to confirm a unit by hand lives on the stage. While the bench
 * cannot reach the system the camera button says it is waiting and is disabled.
 *
 * The camera sheet and its failure chip are `BenchCameraSheet`, shared with the idle dock.
 *
 * @module apps/web/src/features/bench/components
 */
import { useEffect, useState, type ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import { BenchCameraButton, BenchCameraSheet } from './bench-camera-sheet';
import { useBarcodeCamera } from '../hooks/use-barcode-camera';
import { BenchIcon } from './bench-icons';

export interface BenchScanDockProps {
  readonly packed: number;
  readonly total: number;
  /** The box may take units (not closed, not refused). */
  readonly open: boolean;
  /** The box is closed: the dock offers the camera for the NEXT parcel's number instead of the count. */
  readonly closed?: boolean;
  /** H1 - a bench that cannot reach OpenLinker must not look as if it can. */
  readonly unreachable: boolean;
  readonly onScanValue: (value: string) => void;
  readonly onUndo?: () => void;
  readonly undoing?: boolean;
  readonly onShowBox: () => void;
}

export function BenchScanDock({
  packed,
  total,
  open,
  closed = false,
  unreachable,
  onScanValue,
  onUndo,
  undoing = false,
  onShowBox,
}: BenchScanDockProps): ReactElement {
  const copy = useMessages('bench').parcel;
  const [problemOpen, setProblemOpen] = useState(false);
  const camera = useBarcodeCamera({ onRead: onScanValue });

  // A closed or refused box takes no units, so a camera left running on one is a light
  // pointed at nothing and a battery spent for no reason.
  useEffect(() => {
    if (!open && camera.active) camera.stop();
  }, [open, camera]);

  const problem =
    camera.error === 'permission-denied'
      ? copy.mobile.cameraDenied
      : camera.error === 'no-device' || camera.support === 'no-camera'
        ? copy.mobile.cameraNoDevice
        : camera.error === 'failed'
          ? copy.mobile.cameraFailed
          : camera.support === 'no-detector'
            ? copy.mobile.cameraUnsupported
            : null;
  const showProblem = problem !== null && (problemOpen || camera.error !== null);

  return (
    <>
      <BenchCameraSheet
        camera={camera}
        problem={problem}
        showProblem={showProblem}
        onDismissProblem={() => {
          setProblemOpen(false);
        }}
      />
      <div className="bench-dock" data-testid="bench-dock">
        {closed ? null : (
          <button type="button" className="bench-dock__box" onClick={onShowBox}>
            <b>
              {packed}/{total}
            </b>
            <small>{copy.mobile.inBoxShort}</small>
          </button>
        )}
        {open || closed ? (
          <BenchCameraButton
            label={closed ? copy.mobile.scanIdle : copy.mobile.scanAction}
            waiting={unreachable}
            onClick={() => {
              if (camera.support === 'ready') {
                setProblemOpen(false);
                camera.start();
              } else {
                setProblemOpen(true);
              }
            }}
          />
        ) : (
          <span className="bench-dock__sp" />
        )}
        {onUndo === undefined || closed ? null : (
          <button
            type="button"
            className="bench-dock__undo"
            aria-label={copy.undo.action}
            disabled={undoing || unreachable || packed === 0}
            onClick={onUndo}
          >
            <BenchIcon.Undo size={20} />
          </button>
        )}
      </div>
    </>
  );
}
