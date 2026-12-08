/**
 * Fold
 *
 * A titled settings group that collapses to one header line: title, one
 * sentence of context and a short summary on the right (a value, a count or a
 * status badge). Used for settings most operators never need to change, so the
 * page stays short while the current value is still visible (#4451).
 *
 * The open state is controlled: a caller opens the fold itself when something
 * inside needs attention, so a problem is never hidden behind a closed header.
 * The body stays mounted and is made `inert` while closed, so form state
 * survives and a closed fold takes no tab stops. Unlike `InlineDisclosure`
 * (one value with a Change affordance), a fold holds a whole group of fields.
 *
 * @module shared/ui
 */
import { motion } from 'motion/react';
import { useId, type ReactElement, type ReactNode } from 'react';
import { ChevronRightIcon } from '../icons/icons';
import { THUMB_SPRING } from '../motion-presets/motion-presets';

export interface FoldProps {
  title: string;
  description?: ReactNode;
  /** Shown on the right of the header: the current value, a count or a badge. */
  summary?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Tints the border so a fold that opened itself reads as needing attention. */
  attention?: boolean;
  className?: string;
  children: ReactNode;
}

export function Fold({
  title,
  description,
  summary,
  open,
  onOpenChange,
  attention = false,
  className,
  children,
}: FoldProps): ReactElement {
  const bodyId = useId();
  const classes = ['fold', open ? 'fold--open' : '', attention ? 'fold--attention' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={classes}>
      <button
        type="button"
        className="fold__head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => onOpenChange(!open)}
      >
        <span className="fold__text">
          <span className="fold__title">{title}</span>
          {description ? <span className="fold__description">{description}</span> : null}
        </span>
        <span className="fold__meta">
          {summary}
          <motion.span
            className="fold__chevron"
            aria-hidden="true"
            animate={{ rotate: open ? 90 : 0 }}
            transition={THUMB_SPRING}
          >
            <ChevronRightIcon size={16} />
          </motion.span>
        </span>
      </button>
      <div className="fold__body" id={bodyId} data-open={open} inert={!open}>
        <div className="fold__inner">{children}</div>
      </div>
    </div>
  );
}
