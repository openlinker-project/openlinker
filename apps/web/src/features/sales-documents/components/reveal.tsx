/**
 * Reveal
 *
 * Height-animated disclosure. The content stays mounted so the animation has something to grow,
 * and is `inert` while closed so a hidden field cannot take focus.
 *
 * @module features/sales-documents/components
 */
import type { ReactElement, ReactNode } from 'react';

export interface RevealProps {
  open: boolean;
  children: ReactNode;
}

export function Reveal({ open, children }: RevealProps): ReactElement {
  return (
    <div className={['sd-reveal', open ? 'is-open' : ''].filter(Boolean).join(' ')}>
      <div inert={!open}>{children}</div>
    </div>
  );
}
