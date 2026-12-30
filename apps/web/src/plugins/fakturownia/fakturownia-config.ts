/**
 * Fakturownia config vocabulary
 *
 * Mirrors the backend's closed values and its subdomain rule
 * (`libs/integrations/fakturownia/src/domain`). The browser cannot import that
 * package, and the server checks everything again on save.
 *
 * @module plugins/fakturownia
 */
export const FAKTUROWNIA_ADAPTER_KEY = 'fakturownia.api.v1';
export const FAKTUROWNIA_PAYMENT_METHODS = ['transfer', 'cash', 'card'] as const;
export const FAKTUROWNIA_NP_TAX_KINDS = ['export_service', 'export_service_eu'] as const;
export const FAKTUROWNIA_EXEMPTION_KINDS = ['statute', 'directive', 'other'] as const;

const HOST_SUFFIX = '.fakturownia.pl';

/** The account subdomain, from a bare name or a pasted account URL; `null` when it is neither. */
export function parseSubdomain(input: string): string | null {
  let value = input.trim().toLowerCase();
  if (value.includes('/') || value.includes('.')) {
    try {
      const { hostname } = new URL(value.includes('://') ? value : `https://${value}`);
      if (!hostname.endsWith(HOST_SUFFIX)) return null;
      value = hostname.slice(0, -HOST_SUFFIX.length);
    } catch {
      return null;
    }
  }
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value) ? value : null;
}
