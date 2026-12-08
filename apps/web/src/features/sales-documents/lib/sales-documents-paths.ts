/**
 * Sales documents per channel - paths (#4437)
 *
 * One spelling of every per-channel screen's URL, for the route modules and every link to them.
 * `*_ROUTE_PATH` is the relative pattern a route registers; the functions build absolute links.
 *
 * @module apps/web/src/features/sales-documents/lib
 */
const BASE = 'settings/sales-documents';

export const SALES_DOCUMENTS_ROUTE_PATHS = {
  channel: `${BASE}/channels/:connectionId`,
  countries: `${BASE}/countries`,
  check: `${BASE}/check`,
  connections: `${BASE}/connections`,
  connectionBatches: `${BASE}/connections/:connectionId/batches`,
  gifts: `${BASE}/gifts`,
} as const;

const enc = encodeURIComponent;

export const salesDocumentsPaths = {
  /** The market page; `country` opens that country, absent keeps the default. */
  market: (country?: string): string => `/${BASE}${country ? `?country=${enc(country)}` : ''}`,
  channel: (connectionId: string): string => `/${BASE}/channels/${enc(connectionId)}`,
  countries: (): string => `/${SALES_DOCUMENTS_ROUTE_PATHS.countries}`,
  check: (search?: URLSearchParams): string => {
    const query = search?.toString();
    return `/${SALES_DOCUMENTS_ROUTE_PATHS.check}${query ? `?${query}` : ''}`;
  },
  connections: (): string => `/${SALES_DOCUMENTS_ROUTE_PATHS.connections}`,
  connectionBatches: (connectionId: string): string => `/${BASE}/connections/${enc(connectionId)}/batches`,
  gifts: (): string => `/${SALES_DOCUMENTS_ROUTE_PATHS.gifts}`,
};
