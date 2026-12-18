/**
 * SalesDocumentsChannelPage (#4437)
 *
 * One sales channel's page of "Dokumenty sprzedaży": the market screen scoped to the connection in
 * the path.
 *
 * @module apps/web/src/pages/settings
 */
import type { ReactElement } from 'react';
import { useParams } from 'react-router-dom';
import { SalesDocumentsMarketScreen } from '../../features/sales-documents';

export function SalesDocumentsChannelPage(): ReactElement {
  const { connectionId = '' } = useParams<{ connectionId: string }>();
  return <SalesDocumentsMarketScreen scope={connectionId} />;
}
