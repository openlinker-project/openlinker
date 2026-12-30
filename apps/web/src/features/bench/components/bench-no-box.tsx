/**
 * No parcel open (#4350, ADR-088)
 *
 * The stage with nothing on it: "You have no open parcel", the code field, and
 * the answer row. A scanned (or typed) order number offers to open the one
 * parcel it names - nothing is sent to the server until "Open" - several matches
 * narrow the queue, none says so. Only an order reference opens; a waybill never
 * does.
 *
 * @module apps/web/src/features/bench/components
 */
import { useRef, useState, type ReactElement } from 'react';
import { useApiClient } from '../../../app/api/api-client-provider';

import { usePermission } from '../../../shared/auth/use-permission';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { BenchWork } from '../api/bench-work.types';
import { useBenchInteractive } from '../hooks/use-bench-interactive';
import { useBenchKeymap } from '../hooks/use-bench-keymap';
import { useBenchReachabilityContext } from '../hooks/bench-reachability-context';
import { useBenchWorkQuery } from '../hooks/use-bench-work-query';
import { useScannerInput } from '../hooks/use-scanner-input';
import { describeBenchParcel } from '../lib/bench-parcel-label';
import { makeAnswer, type BenchAnswer } from '../lib/bench-answer';
import { findParcelsByCode } from '../lib/bench-open-by-scan';
import { BenchChannelChip } from './bench-channel-chip';
import { describeQueueDeadline } from '../lib/bench-queue-deadline';
import { playScanSound } from '../lib/bench-scan-sound';
import { hasNothingToPack } from '../lib/bench-work-presentation';
import { useBenchStationLayout } from '../hooks/use-bench-layout';
import { useBarcodeCamera } from '../hooks/use-barcode-camera';
import { BenchCameraButton, BenchCameraSheet } from './bench-camera-sheet';
import { BenchWorkEmpty } from './bench-work-empty';
import { BenchAnswerRow } from './bench-answer-row';
import { BenchIcon } from './bench-icons';
import { BenchScanLine } from './bench-scan-line';

export interface BenchNoBoxProps {
  readonly onOpenParcel: (workId: string) => void;
  /** Narrow the queue's search to this text (several parcels matched). */
  readonly onNarrow: (search: string) => void;
}

export function BenchNoBox({ onOpenParcel, onNarrow }: BenchNoBoxProps): ReactElement {
  const copy = useMessages('bench').stage;
  const parcelRefCopy = useMessages('bench').parcelRef;
  const apiClient = useApiClient();
  const workQuery = useBenchWorkQuery();
  const works: readonly BenchWork[] = workQuery.data?.works ?? [];
  // Nothing to pack at all: the centre says so, instead of inviting a scan (#4372, mock `empty`).
  const staff = usePermission('orders:write');
  const queueEmpty = workQuery.data !== undefined && hasNothingToPack(workQuery.data.works, staff);
  const interactive = useBenchInteractive();
  const offline = useBenchReachabilityContext()?.unreachable ?? false;
  const [answer, setAnswer] = useState<BenchAnswer | null>(null);
  const [pick, setPick] = useState<{ work: BenchWork; code: string } | null>(null);
  // The scanner's closing Enter lands on the Open button this very scan just focused,
  // and would open the parcel before the packer saw the question.
  const pickedAt = useRef(0);
  const [tape, setTape] = useState<readonly string[]>([]);
  const [seen, setSeen] = useState<string | null>(null);
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const phone = useBenchStationLayout() === 'phone';
  const [camProblem, setCamProblem] = useState(false);

  const read = (value: string, viaScanner: boolean): void => {
    if (viaScanner) {
      const now = new Date();
      setSeen(
        `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
      );
    }
    setTape((current) => [value.trim(), ...current].slice(0, 3));
    const result = findParcelsByCode(works, value);
    if (result.kind === 'one') {
      pickedAt.current = Date.now();
      setPick({ work: result.work, code: result.code });
      setAnswer(null);
      playScanSound('confirm');
      return;
    }
    setPick(null);
    playScanSound('failed');
    if (result.kind === 'many') {
      onNarrow(result.code);
      setAnswer(
        makeAnswer(
          'info',
          'Search',
          interpolate(copy.nobox.manyTitle, { code: result.code }),
          copy.nobox.manySub
        )
      );
    } else if (result.kind === 'empty') {
      setAnswer(
        makeAnswer(
          'warn',
          'Search',
          interpolate(copy.nobox.emptyTitle, { code: result.code }),
          copy.nobox.emptySub
        )
      );
    } else {
      const notRecognised = makeAnswer(
        'warn',
        'Search',
        interpolate(copy.nobox.noneTitle, { code: result.code }),
        copy.nobox.noneSub
      );
      setAnswer(notRecognised);
      // A tracking number is not an order reference, but it is not "unknown"
      // either (ADR-088 D11): ask once, and replace the answer only if it is
      // still the one this scan raised. A failed lookup keeps "not recognised".
      void apiClient.bench
        .classifyScan(result.code)
        .then(({ kind }) => {
          if (kind !== 'waybill' && kind !== 'other-sales-space') return;
          setAnswer((current) =>
            current?.key === notRecognised.key
              ? kind === 'waybill'
                ? makeAnswer('info', 'Label', copy.nobox.waybillTitle, copy.nobox.waybillSub)
                : makeAnswer('warn', 'Lock', copy.nobox.otherSpaceTitle, copy.nobox.otherSpaceSub)
              : current
          );
        })
        .catch(() => undefined);
    }
  };

  useScannerInput({
    enabled: interactive && !offline,
    onScan: (gesture) => {
      read(gesture.value, true);
    },
  });
  useBenchKeymap(
    {
      '/': () => {
        fieldRef.current?.focus();
      },
      Escape: () => {
        setPick(null);
      },
    },
    interactive
  );

  const open = (): void => {
    if (pick !== null && Date.now() - pickedAt.current > 400) onOpenParcel(pick.work.workId);
  };
  const due = pick === null ? null : describeQueueDeadline(pick.work.dispatchByAt, new Date());

  const pickNode =
    pick === null ? null : (
      <div
        className="bench-pick"
        role="alertdialog"
        aria-labelledby="bench-pick-title"
        data-testid="bench-open-prompt"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            setPick(null);
          }
        }}
      >
        <p className="bench-eyebrow">{interpolate(copy.nobox.found, { code: pick.code })}</p>
        <h2 id="bench-pick-title">
          {interpolate(copy.nobox.openQ, {
            parcel: describeBenchParcel(
              parcelRefCopy,
              pick.work.orderReference,
              pick.work.buyerName,
              { object: true }
            ),
          })}
        </h2>
        <p className="bench-pick__row">
          {pick.work.channel == null ? null : (
            <BenchChannelChip channel={pick.work.channel} />
          )}
          {pick.work.buyerName === null ? null : <>{pick.work.buyerName} · </>}
          {interpolate(copy.nobox.units, { n: pick.work.unitsToVerify })}
          {due === null || due.at === '' ? null : (
            <> · {interpolate(copy.shipBy, { time: due.at })}</>
          )}
        </p>
        <span className="bench-pick__acts">
          <button
            type="button"
            className="bench-btn bench-btn--primary bench-btn--lg"
            autoFocus
            onClick={open}
          >
            {copy.nobox.open}
            <kbd className="bench-kbd">{copy.keys.enter}</kbd>
          </button>
          <button
            type="button"
            className="bench-btn bench-btn--ghost"
            onClick={() => {
              setPick(null);
            }}
          >
            {copy.nobox.cancel}
            <kbd className="bench-kbd">{copy.keys.esc}</kbd>
          </button>
        </span>
      </div>
    );

  // Nothing to pack: the card says so and offers no scan field, since there is nothing to open.
  if (pick === null && queueEmpty && workQuery.data !== undefined) {
    return (
      <BenchWorkEmpty
        routingReady={workQuery.data.routing.ready}
        reason={workQuery.data.routing.reason ?? null}
      >
        <BenchAnswerRow answer={answer} pending={0} />
      </BenchWorkEmpty>
    );
  }

  return (
    <>
      <section
        className="bench-stage bench-nobox"
        aria-labelledby="bench-nobox-title"
        data-testid="bench-no-box"
      >
        {pick === null ? (
          <>
            <span className="bench-block__ic">
              <BenchIcon.Scan size={26} />
            </span>
            <h2 id="bench-nobox-title">{copy.nobox.title}</h2>
            <p className="bench-nobox__p">{copy.nobox.body}</p>
          </>
        ) : (
          pickNode
        )}
        <BenchAnswerRow answer={answer} pending={0} />
        <BenchScanLine
          inputRef={fieldRef}
          onSubmit={(value, typed) => {
            read(value, !typed);
          }}
          offline={offline}
          scannerSeen={seen}
          tape={tape}
          idleText={copy.nobox.idle}
        />
      </section>
      {/* Outside the card, so the dock spans the bar like the mockup's rather than shrinking to its content. */}
      {phone ? (
        <IdleDock
          offline={offline}
          onRead={(value) => {
            read(value, false);
          }}
          problemOpen={camProblem}
          setProblemOpen={setCamProblem}
        />
      ) : null}
    </>
  );
}

/** Phone, nothing open: the dock is one button - scan a number or a waybill to open a parcel (#4362). */
function IdleDock({
  offline,
  onRead,
  problemOpen,
  setProblemOpen,
}: {
  readonly offline: boolean;
  readonly onRead: (value: string) => void;
  readonly problemOpen: boolean;
  readonly setProblemOpen: (open: boolean) => void;
}): ReactElement {
  const mobile = useMessages('bench').parcel.mobile;
  const camera = useBarcodeCamera({ onRead });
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
  return (
    <>
      <BenchCameraSheet
        camera={camera}
        problem={problem}
        showProblem={problem !== null && (problemOpen || camera.error !== null)}
        onDismissProblem={() => {
          setProblemOpen(false);
        }}
      />
      <div className="bench-dock bench-dock--idle" data-testid="bench-dock-idle">
        <BenchCameraButton
          label={mobile.scanIdle}
          waiting={offline}
          onClick={() => {
            if (camera.support === 'ready') {
              setProblemOpen(false);
              camera.start();
            } else {
              setProblemOpen(true);
            }
          }}
        />
      </div>
    </>
  );
}
