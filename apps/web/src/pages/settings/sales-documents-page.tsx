/**
 * Sales Documents Page (#2159, redrawn by #4437)
 *
 * The market page of "Dokumenty sprzedaży": who issues the receipt and the invoice for one delivery
 * country, across every sales channel. The route path keeps its original `/settings/sales-documents`
 * spelling: it is a persisted link target.
 *
 * Not admin-gated as a page: an operator and a viewer read it with the write controls locked, the
 * way the #4437 mockup draws it. Whether they may read the rules at all is the API's answer.
 *
 * @module apps/web/src/pages/settings
 */
import type { ReactElement } from 'react';
import { SalesDocumentsMarketScreen } from '../../features/sales-documents';

export function SalesDocumentsPage(): ReactElement {
  return <SalesDocumentsMarketScreen scope={null} />;
}
