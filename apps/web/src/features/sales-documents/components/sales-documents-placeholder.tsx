/**
 * SalesDocumentsPlaceholder
 *
 * The frame a per-channel screen renders before its content lands (#4437 S5): the `sd-root` scope
 * the stylesheet hangs off, the page, the sub-navigation, and a plain "being built" state. S6 and
 * S7 replace the body, not the frame.
 *
 * @module features/sales-documents/components
 */
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import { EmptyState } from '../../../shared/ui/feedback-state';
import { SalesDocumentsSubNav, type SalesDocumentsSubNavId } from './sales-documents-sub-nav';

export interface SalesDocumentsPlaceholderProps {
  current: SalesDocumentsSubNavId;
  title: string;
}

export function SalesDocumentsPlaceholder({ current, title }: SalesDocumentsPlaceholderProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel.placeholder;
  return (
    <div className="sd-root">
      <main className="sd-page">
        <SalesDocumentsSubNav current={current} />
        <h1>{title}</h1>
        <EmptyState title={copy.title} message={copy.body} liveRegion="off" />
      </main>
    </div>
  );
}
