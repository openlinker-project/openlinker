/**
 * The scan line (#4349)
 *
 * The always-visible code field and the scanner's state beside it. Typed and
 * scanned codes take the SAME path (D20): a keyboard-wedge scanner that fires
 * into the focused field is still a scan, so key timing inside the field marks a
 * burst (more than three keys, each < 40 ms apart) and the caller only learns
 * "typed or scanned" to show "Scanner works". `Esc` clears the field, a second
 * `Esc` leaves it. Disabled, with its reason, while the bench is offline.
 *
 * @module apps/web/src/features/bench/components
 */
import { useRef, useState, type ReactElement, type RefObject } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import { BenchIcon } from './bench-icons';

export interface BenchScanLineProps {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  /** `true` when the value was typed, `false` for a scanner burst. */
  readonly onSubmit: (value: string, typed: boolean) => void;
  readonly offline: boolean;
  readonly paused?: boolean;
  /** `HH:MM` of the last scanner read, or `null` before the first. */
  readonly scannerSeen: string | null;
  /** The last three codes read. */
  readonly tape: readonly string[];
  /** Replaces "Scanner works" when nothing is open ("Scanner ready · order number"). */
  readonly idleText?: string;
  readonly compact?: boolean;
  readonly showActions?: boolean;
  readonly canConfirm?: boolean;
  readonly onConfirm?: () => void;
  readonly canUndo?: boolean;
  readonly undoing?: boolean;
  readonly onUndo?: () => void;
}

const BURST_MS = 40;

export function BenchScanLine({
  inputRef,
  onSubmit,
  offline,
  paused = false,
  scannerSeen,
  tape,
  idleText,
  compact = false,
  showActions = false,
  canConfirm = false,
  onConfirm,
  canUndo = false,
  undoing = false,
  onUndo,
}: BenchScanLineProps): ReactElement {
  const stage = useMessages('bench').stage;
  const copy = stage.scan;
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const keys = useRef<number[]>([]);

  const state = offline ? 'off' : paused ? 'stop' : 'ready';
  const status =
    state === 'off'
      ? copy.waitingConn
      : state === 'stop'
        ? copy.paused
        : scannerSeen !== null
          ? `${idleText ?? copy.works} · ${scannerSeen}`
          : copy.waitingFirst;
  const why =
    scannerSeen !== null ? interpolate(copy.whySeen, { time: scannerSeen }) : copy.whyUnseen;
  const dot = state === 'ready' ? (scannerSeen !== null ? 'ok' : 'wait') : state === 'off' ? 'err' : 'off';

  const submit = (): void => {
    const code = value.trim();
    const times = keys.current;
    const burst = times.length > 3 && times.slice(1).every((time, index) => time - times[index] < BURST_MS);
    keys.current = [];
    setValue('');
    if (code !== '') onSubmit(code, !burst);
  };

  return (
    <div className={`bench-scan bench-scan--${state}`} data-testid="bench-scan-line">
      <span className="bench-scanst" title={why}>
        <i className={`bench-dot bench-dot--${dot}`} aria-hidden="true" />
        {compact ? null : <span className="bench-scanst__t">{status}</span>}
        {tape.length > 0 ? (
          <span className="bench-tape" aria-hidden="true">
            {tape.map((code, index) => (
              <code key={`${String(index)}${code}`}>{code}</code>
            ))}
          </span>
        ) : null}
      </span>
      <form
        className={`bench-codebox${focused ? ' is-focus' : ''}${offline ? ' is-off' : ''}`}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <BenchIcon.Keyboard size={16} />
        <label className="bench-sr" htmlFor="bench-code">
          {copy.label}
        </label>
        <input
          id="bench-code"
          ref={inputRef}
          value={value}
          disabled={offline}
          title={offline ? copy.offHint : undefined}
          autoComplete="off"
          inputMode="text"
          spellCheck={false}
          placeholder={offline ? copy.offPlaceholder : copy.placeholder}
          onChange={(event) => {
            setValue(event.target.value);
            if (event.target.value === '') keys.current = [];
          }}
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              if (value !== '') {
                setValue('');
                keys.current = [];
              } else {
                inputRef.current?.blur();
              }
              return;
            }
            if (event.key.length === 1) keys.current.push(performance.now());
          }}
        />
        <kbd className="bench-codebox__k" aria-hidden="true">
          {focused ? (value === '' ? stage.keys.esc : stage.keys.enter) : '/'}
        </kbd>
      </form>
      {showActions ? (
        <span className="bench-scan__acts">
          {canConfirm && onConfirm !== undefined ? (
            <button
              type="button"
              className="bench-btn bench-btn--ghost"
              onClick={onConfirm}
              disabled={paused || offline}
              title={offline ? copy.offHint : undefined}
            >
              {copy.confirm}
              <kbd className="bench-kbd">C</kbd>
            </button>
          ) : null}
          {onUndo === undefined ? null : (
            <button
              type="button"
              className="bench-btn bench-btn--ghost"
              onClick={onUndo}
              disabled={!canUndo || undoing || offline}
              title={offline ? copy.offHint : undefined}
            >
              {undoing ? copy.undoing : copy.undo}
              <kbd className="bench-kbd">U</kbd>
            </button>
          )}
        </span>
      ) : null}
    </div>
  );
}
