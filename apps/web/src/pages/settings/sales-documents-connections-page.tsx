/**
 * SalesDocumentsConnectionsPage (#4437)
 *
 * The "connections" place of "Dokumenty sprzedaży"; the screen lives in the sales-documents feature.
 *
 * @module apps/web/src/pages/settings
 */
import type { ReactElement } from 'react';
import { SalesDocumentsConnectionsScreen } from '../../features/sales-documents';

export function SalesDocumentsConnectionsPage(): ReactElement {
  return <SalesDocumentsConnectionsScreen />;
}
