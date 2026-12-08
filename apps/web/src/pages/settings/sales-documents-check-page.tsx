/**
 * SalesDocumentsCheckPage (#4437 S7)
 *
 * "Check orders": what real orders get under today's sales-document rules, and why.
 *
 * @module apps/web/src/pages/settings
 */
import type { ReactElement } from 'react';
import { SalesDocumentOrderCheck } from '../../features/sales-documents';

export function SalesDocumentsCheckPage(): ReactElement {
  return <SalesDocumentOrderCheck />;
}
