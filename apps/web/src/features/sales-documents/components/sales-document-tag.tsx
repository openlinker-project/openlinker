/**
 * SalesDocumentTag
 *
 * A small pill beside a rule, connection or country: draft, disabled, overlaps, new field.
 *
 * @module features/sales-documents/components
 */
import type { ReactElement, ReactNode } from 'react';

export type SalesDocumentTagTone = 'manual' | 'new' | 'off' | 'err' | 'ok' | 'quiet' | 'draft';

export interface SalesDocumentTagProps {
  tone: SalesDocumentTagTone;
  children: ReactNode;
  title?: string;
}

export function SalesDocumentTag({ tone, children, title }: SalesDocumentTagProps): ReactElement {
  return (
    <span className={`sd-tag sd-tag--${tone}`} title={title}>
      {children}
    </span>
  );
}
