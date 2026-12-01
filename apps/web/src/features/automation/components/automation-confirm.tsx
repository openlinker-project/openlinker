/**
 * Automation confirm dialog
 *
 * The pack bench v7 design confirm: an icon tile, a bold one-line statement, an
 * optional list of what will happen, and a flat footer with the safe choice first.
 * It composes the shared `Dialog` primitives (focus trap, escape, scrim) and only
 * restyles the card, so the generic `ConfirmDialog` used elsewhere is unchanged.
 *
 * @module apps/web/src/features/automation/components
 */
import { useRef, type ReactElement } from 'react';
import { Button } from '../../../shared/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../../shared/ui/dialog';
import { AutoIcon } from './automation-icons';

export interface AutomationConfirmProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** The one statement that is always read; also the dialog's accessible description. */
  description: string;
  points?: readonly string[];
  confirmLabel: string;
  cancelLabel: string;
  tone?: 'default' | 'danger';
  onConfirm: () => void;
}

export function AutomationConfirm({
  open,
  onOpenChange,
  title,
  description,
  points,
  confirmLabel,
  cancelLabel,
  tone = 'default',
  onConfirm,
}: AutomationConfirmProps): ReactElement {
  // The safe choice has focus, so Enter on a reflex does nothing harmful.
  const cancelRef = useRef<HTMLButtonElement>(null);
  const danger = tone === 'danger';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={danger ? 'auto-confirm auto-confirm--danger' : 'auto-confirm'}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancelRef.current?.focus();
        }}
      >
        <span className="auto-confirm__ic" aria-hidden="true">
          {danger ? <AutoIcon.Alert size={18} /> : <AutoIcon.Info size={18} />}
        </span>
        <div className="auto-confirm__txt">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
          {points && points.length > 0 ? (
            <ul>
              {points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="auto-confirm__foot">
          <Button ref={cancelRef} tone="ghost" onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button tone={danger ? 'danger' : 'primary'} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
