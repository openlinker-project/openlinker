/**
 * The bench's own confirmation box (the mockup's `ConfirmBox`)
 *
 * A light-dimmed scrim, a round icon, a short title, one bold line and a few
 * points, and the SAFE choice focused. The shared `ConfirmDialog` blurs the page
 * and uses a footer bar; a packer mid-task should not lose sight of the box.
 *
 * @module apps/web/src/features/bench/components
 */
import { useEffect, useRef, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { BenchIcon } from './bench-icons';

export interface BenchConfirmProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: ReactNode;
  /** The one bold line under the title. */
  readonly description?: ReactNode;
  /** The points, as a list. */
  readonly points?: readonly ReactNode[];
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly tone?: 'default' | 'danger';
  readonly isConfirming?: boolean;
  readonly onConfirm: () => void;
}

export function BenchConfirm({
  open,
  onOpenChange,
  title,
  description,
  points,
  confirmLabel,
  cancelLabel,
  tone = 'default',
  isConfirming = false,
  onConfirm,
}: BenchConfirmProps): ReactElement | null {
  const safe = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    safe.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, onOpenChange]);
  if (!open) return null;
  const danger = tone === 'danger';
  return createPortal(
    <div
      className="bench-scrim bench-scrim--confirm"
      onClick={() => {
        onOpenChange(false);
      }}
    >
      <div
        className={`bench-dialog bench-confirm-box${danger ? ' is-danger' : ''}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="bench-confirm-title"
        aria-describedby="bench-confirm-body"
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <span className="bench-confirm-box__ic" aria-hidden="true">
          {danger ? <BenchIcon.Alert size={18} /> : <BenchIcon.Info size={18} />}
        </span>
        <div className="bench-confirm-box__txt">
          <h2 id="bench-confirm-title">{title}</h2>
          <div id="bench-confirm-body">
            {description === undefined ? null : <p>{description}</p>}
            {points === undefined ? null : (
              <ul>
                {points.map((point, index) => (
                  <li key={index}>{point}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <div className="bench-dialog__foot">
          <button
            ref={safe}
            type="button"
            className="bench-btn bench-btn--ghost"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`bench-btn ${danger ? 'bench-btn--danger' : 'bench-btn--primary'}`}
            disabled={isConfirming}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
