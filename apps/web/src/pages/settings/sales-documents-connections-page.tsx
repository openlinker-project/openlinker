/**
 * SalesDocumentsConnectionsPage (#4437 S5)
 *
 * Route skeleton for a sales-documents-per-channel screen; the screen itself lands in a later
 * sub-issue of the epic.
 *
 * @module apps/web/src/pages/settings
 */
import type { ReactElement } from 'react';
import { useMessages } from '../../shared/i18n';
import { SalesDocumentsPlaceholder } from '../../features/sales-documents';

export function SalesDocumentsConnectionsPage(): ReactElement {
  const pages = useMessages('app').pages;
  return <SalesDocumentsPlaceholder current="connections" title={pages.salesDocumentsConnections} />;
}
