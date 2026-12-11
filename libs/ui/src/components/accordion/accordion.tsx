/**
 * Accordion
 *
 * A titled section that opens and closes in place, with an optional count in
 * its header (#4530). The body's height eases open and closed - the same
 * grid-rows technique `Fold` uses, so it animates in every browser and needs
 * no script - and nothing animates under reduced motion.
 *
 * The body stays mounted and is `inert` while closed, so a closed section
 * takes no tab stops and whatever state lives inside it survives a close.
 * Unlike `Fold` (a settings group with a description and a summary value),
 * this is the compact list section: a one-line header and a count.
 *
 * @module shared/ui
 */
import { useId, useState, type ReactElement, type ReactNode } from 'react';

export interface AccordionProps {
  title: ReactNode;
  /** Shown as a small pill after the title, e.g. how many items are inside. */
  count?: ReactNode;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  children: ReactNode;
}

export function Accordion({
  title,
  count,
  defaultOpen = false,
  onOpenChange,
  className,
  children,
}: AccordionProps): ReactElement {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  const toggle = (): void => {
    setOpen(!open);
    onOpenChange?.(!open);
  };
  return (
    <div className={['overflow-accordion', className].filter(Boolean).join(' ')} data-open={open}>
      <button
        type="button"
        className="overflow-accordion__summary"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={toggle}
      >
        <span className="overflow-accordion__chevron" aria-hidden="true" />
        <span className="overflow-accordion__title">{title}</span>
        {count === undefined ? null : <span className="overflow-accordion__count">{count}</span>}
      </button>
      <div className="overflow-accordion__body" id={bodyId} data-open={open} inert={!open}>
        <div className="overflow-accordion__content">{children}</div>
      </div>
    </div>
  );
}
