/**
 * Scan with the phone camera: the button and its sheet (#4362, extracted for #831)
 *
 * The camera hook, the words for a camera that cannot start, the sheet and the
 * button that opens it, as one piece. The bench's idle dock and the courier
 * handover panel both render it, so a phone shows the same camera everywhere.
 *
 * The caller owns what a read MEANS and must show its answer on screen; this
 * component only reads codes.
 *
 * @module apps/web/src/features/bench/components
 */
import { useState, type ReactElement, type ReactNode } from 'react';

import { useMessages } from '../../../shared/i18n';
import { useBarcodeCamera } from '../hooks/use-barcode-camera';
import { BenchCameraButton, BenchCameraSheet } from './bench-camera-sheet';

export interface CameraScanProps {
  readonly onRead: (value: string) => void;
  readonly label: string;
  /** The system is unreachable: the button says it is waiting instead of looking tappable. */
  readonly waiting?: boolean;
  /** Wraps the button (not the sheet), e.g. in the bench's bottom dock. */
  readonly wrap?: (button: ReactElement) => ReactElement;
  /**
   * `explain-on-tap` (bench): the button is always there and a tap shows why the camera
   * cannot work. `show-reason`: no button, the reason is shown in its place.
   * `hide`: nothing at all, for a screen where typing or a USB scanner is the
   * ordinary way in and a camera is only a bonus (a desktop browser).
   */
  readonly whenUnsupported?: 'explain-on-tap' | 'show-reason' | 'hide';
  /** Replaces the sheet's "keep scanning" note, e.g. with the answer to the last read. */
  readonly note?: ReactNode;
}

export function CameraScan({
  onRead,
  label,
  waiting = false,
  wrap = (button: ReactElement): ReactElement => button,
  whenUnsupported = 'explain-on-tap',
  note,
}: CameraScanProps): ReactElement {
  const mobile = useMessages('bench').parcel.mobile;
  const camera = useBarcodeCamera({ onRead });
  const [problemOpen, setProblemOpen] = useState(false);
  const problem =
    camera.error === 'permission-denied'
      ? mobile.cameraDenied
      : camera.error === 'no-device' || camera.support === 'no-camera'
        ? mobile.cameraNoDevice
        : camera.error === 'failed'
          ? mobile.cameraFailed
          : camera.support === 'no-detector'
            ? mobile.cameraUnsupported
            : null;
  if (whenUnsupported === 'hide' && camera.support !== 'ready') {
    return <></>;
  }
  if (whenUnsupported === 'show-reason' && camera.support !== 'ready') {
    return (
      <p className="camera-scan__reason" data-testid="camera-scan-reason">
        {problem}
      </p>
    );
  }
  return (
    <>
      <BenchCameraSheet
        camera={camera}
        problem={problem}
        showProblem={problem !== null && (problemOpen || camera.error !== null)}
        onDismissProblem={() => {
          setProblemOpen(false);
        }}
        note={note}
      />
      {wrap(
        <BenchCameraButton
          label={label}
          waiting={waiting}
          onClick={() => {
            if (camera.support === 'ready') {
              setProblemOpen(false);
              camera.start();
            } else {
              setProblemOpen(true);
            }
          }}
        />
      )}
    </>
  );
}
