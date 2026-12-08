/**
 * Last market country (#4437)
 *
 * The delivery country the market page last showed, so the "Rules" tab and a way back from the
 * countries, connections or gifts page land on that country rather than the default one. Kept in
 * session storage: it is navigation memory, not a setting, and a storage that is unavailable only
 * costs falling back to the default.
 *
 * @module features/sales-documents/lib
 */
const KEY = 'ol.salesDocuments.marketCountry';

export function readLastMarketCountry(): string | undefined {
  try {
    return window.sessionStorage.getItem(KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

/** `undefined` forgets it, for the default country. */
export function rememberMarketCountry(country: string | undefined): void {
  try {
    if (country) window.sessionStorage.setItem(KEY, country);
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // Without storage the tab falls back to the default country.
  }
}
