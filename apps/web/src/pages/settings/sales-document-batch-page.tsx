/**
 * Sales Document Batch Page (#3584, moved by #4437)
 *
 * The old batch URL, `settings/sales-documents/batches/:connectionId`, is a persisted link target;
 * it now sends the operator to the connection's batches page under "Połączenia".
 *
 * @module apps/web/src/pages/settings
 */
import type { ReactElement } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { salesDocumentsPaths } from '../../features/sales-documents';

export function SalesDocumentBatchPage(): ReactElement {
  const { connectionId = '' } = useParams<{ connectionId: string }>();
  return <Navigate replace to={salesDocumentsPaths.connectionBatches(connectionId)} />;
}
