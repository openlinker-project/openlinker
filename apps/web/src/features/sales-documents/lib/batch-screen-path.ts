/**
 * Batch screen path (#3584)
 *
 * One spelling of the batch-issuing screen's URL for the route and every link
 * to it.
 *
 * @module apps/web/src/features/sales-documents/lib
 */
import { salesDocumentsPaths } from './sales-documents-paths';

export const BATCH_SCREEN_ROUTE_PATH = 'settings/sales-documents/batches/:connectionId';

/** The old URL redirects; links go straight to the connection's batches page (#4437). */
export function batchScreenPath(connectionId: string): string {
  return salesDocumentsPaths.connectionBatches(connectionId);
}
