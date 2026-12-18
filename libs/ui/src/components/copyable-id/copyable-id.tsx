/**
 * CopyableId — mono-text identifier with copy-on-hover button (#775).
 *
 * For tables and detail rows where a raw internal id (UUID, ol_*) needs
 * to be visible AND grabbable. Lighter-weight than EntityLabel for the
 * cases that don't carry a human name or link.
 *
 * The trigger row (parent `<tr>` / `<.copyable-id-row>`) controls
 * visibility via the `.copyable-id__copy` rule — the copy button stays
 * hidden until hover/focus to keep dense tables clean.
 */
import { forwardRef, type ComponentPropsWithoutRef, type ReactElement } from 'react';
import { CopyButton } from '../copy-button/copy-button';

interface CopyableIdProps extends Omit<ComponentPropsWithoutRef<'span'>, 'children'> {
  /** The full identifier to copy to the clipboard. */
  id: string;
  /** Optional shorter display label. Defaults to the full id. */
  label?: string;
  /**
   * Accessible name of the copy button. Defaults to `Copy {id}`, which reads
   * as a spelled-out UUID; a caller that can resolve the id to something
   * human ("Copy connection ID for Erli Demo") should pass it (#1996).
   */
  copyLabel?: string;
  /** Accessible name once the copy succeeded. Defaults to `Copied {id}`. */
  copiedLabel?: string;
}

export const CopyableId = forwardRef<HTMLSpanElement, CopyableIdProps>(function CopyableId(
  { id, label, copyLabel, copiedLabel, className = '', ...props },
  ref,
): ReactElement {
  const classes = ['copyable-id', className].filter(Boolean).join(' ');

  return (
    <CopyButton
      ref={ref}
      className={classes}
      valueClassName="copyable-id__value"
      value={id}
      display={label ?? id}
      title={id}
      ariaLabel={copyLabel}
      copiedAriaLabel={copiedLabel}
      {...props}
    />
  );
});
