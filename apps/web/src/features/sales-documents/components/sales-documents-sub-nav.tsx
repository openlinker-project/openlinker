/**
 * SalesDocumentsSubNav
 *
 * The four places of the sales-documents settings: rules, countries, connections, gifts. The page
 * says which one it is, rather than the link matching the URL, because the rules place spans the
 * market page, a channel's page and the order check. The rules tab returns to the country the
 * market page last showed.
 *
 * @module features/sales-documents/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { useMessages } from '../../../shared/i18n';
import { readLastMarketCountry } from '../lib/last-market-country';
import { salesDocumentsPaths } from '../lib/sales-documents-paths';

export const SALES_DOCUMENTS_SUB_NAV_VALUES = ['rules', 'countries', 'connections', 'gifts'] as const;
export type SalesDocumentsSubNavId = (typeof SALES_DOCUMENTS_SUB_NAV_VALUES)[number];

const HREF: Record<SalesDocumentsSubNavId, () => string> = {
  rules: () => salesDocumentsPaths.market(readLastMarketCountry()),
  countries: salesDocumentsPaths.countries,
  connections: salesDocumentsPaths.connections,
  gifts: salesDocumentsPaths.gifts,
};

export interface SalesDocumentsSubNavProps {
  current: SalesDocumentsSubNavId;
}

export function SalesDocumentsSubNav({ current }: SalesDocumentsSubNavProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel.subNav;
  return (
    <nav className="sd-subnav" aria-label={copy.label}>
      {SALES_DOCUMENTS_SUB_NAV_VALUES.map((id) => (
        <Link key={id} to={HREF[id]()} aria-current={current === id ? 'page' : undefined}>
          {copy[id]}
        </Link>
      ))}
    </nav>
  );
}
