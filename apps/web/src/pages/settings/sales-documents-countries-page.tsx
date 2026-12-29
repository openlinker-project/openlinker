/**
 * SalesDocumentsCountriesPage (#4437)
 *
 * The "countries" place of "Dokumenty sprzedaży"; the screen lives in the sales-documents feature.
 *
 * @module apps/web/src/pages/settings
 */
import type { ReactElement } from 'react';
import { SalesDocumentsCountriesScreen } from '../../features/sales-documents';

export function SalesDocumentsCountriesPage(): ReactElement {
  return <SalesDocumentsCountriesScreen />;
}
