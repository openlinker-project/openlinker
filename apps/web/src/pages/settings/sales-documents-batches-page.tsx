/**
 * SalesDocumentsBatchesPage (#4437)
 *
 * One connection's batches under "Dokumenty sprzedaży > Połączenia": the next batch, the schedule
 * and the run history, for the connection in the path.
 *
 * @module apps/web/src/pages/settings
 */
import type { ReactElement } from 'react';
import { useParams } from 'react-router-dom';
import { SalesDocumentsBatchesScreen } from '../../features/sales-documents';

export function SalesDocumentsBatchesPage(): ReactElement {
  const { connectionId = '' } = useParams<{ connectionId: string }>();
  return <SalesDocumentsBatchesScreen connectionId={connectionId} />;
}
