/**
 * Order technical section (#4379)
 *
 * The "Dane techniczne" block at the bottom of the History tab: sync status per
 * destination, parse warnings and the raw snapshot. Closed until asked for, so
 * support data stays out of the operator's way, and it opens by itself when the
 * page is sent to something inside it (`#order-raw-snapshot`, or the legacy
 * `?tab=technical`).
 *
 * @module apps/web/src/features/orders/components
 */
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';

export const ORDER_TECHNICAL_SECTION_ID = 'order-technical';

export function OrderTechnicalSection({
  title,
  forceOpen,
  children,
}: {
  title: string;
  /** True while the page targets something inside the section. */
  forceOpen: boolean;
  children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState(forceOpen);
  // Only ever opens by itself: a target the operator already collapsed again is not re-opened until it changes.
  useEffect(() => {
    if (forceOpen) setOpen(true);
  }, [forceOpen]);
  return (
    <details
      id={ORDER_TECHNICAL_SECTION_ID}
      className="order-technical"
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary className="order-technical__summary">{title}</summary>
      <div className="order-technical__body">{children}</div>
    </details>
  );
}
