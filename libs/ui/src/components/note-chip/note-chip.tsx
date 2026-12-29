/**
 * NoteChip
 *
 * A quiet note about something that is FINE but worth knowing: a small pill
 * (an icon and a few words) that opens its explanation, and any action that
 * goes with it, on hover, focus or tap. For the fact an operator may want to
 * read once and then ignore, where a full-width banner would shout (#4526).
 *
 * Built on `PopoverOnHover`, so it opens and closes like the other hover
 * panels. Pass a `PopoverCard` as children for a titled panel, or plain text.
 *
 * @module shared/ui
 */
import type { ReactElement, ReactNode } from 'react';
import { PopoverOnHover, type PopoverOnHoverPanelApi } from '../popover-on-hover/popover-on-hover';
import { SkippedIcon } from '../icons/icons';

export interface NoteChipProps {
  /** The few words on the pill. */
  label: string;
  /** The pill's icon; a dashed "left out" ring by default. */
  icon?: ReactNode;
  /** The panel content, or a function of the panel's api for content with actions. */
  children: ReactNode | ((panel: PopoverOnHoverPanelApi) => ReactNode);
  /** Names the panel for assistive technology. Defaults to the label. */
  ariaLabel?: string;
  width?: number;
  className?: string;
  'data-testid'?: string;
}

export function NoteChip({
  label,
  icon,
  children,
  ariaLabel,
  width = 340,
  className,
  'data-testid': dataTestId,
}: NoteChipProps): ReactElement {
  const classes = ['note-chip', className].filter(Boolean).join(' ');
  return (
    <PopoverOnHover
      ariaLabel={ariaLabel ?? label}
      width={width}
      align="start"
      trigger={(triggerProps) => (
        <button type="button" className={classes} data-testid={dataTestId} {...triggerProps}>
          <span className="note-chip__icon" aria-hidden="true">
            {icon ?? <SkippedIcon size={14} />}
          </span>
          <span className="note-chip__label">{label}</span>
        </button>
      )}
    >
      {children}
    </PopoverOnHover>
  );
}
