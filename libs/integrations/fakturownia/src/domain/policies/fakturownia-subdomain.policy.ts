/**
 * Fakturownia Subdomain Policy
 *
 * Every account lives on its own `https://{subdomain}.fakturownia.pl` host and
 * the API token works only there (live check 2026-12-11). This is the one place
 * that turns what the operator typed into a host, so no other host is reachable
 * whatever the config holds.
 *
 * @module libs/integrations/fakturownia/src/domain/policies
 */
const FAKTUROWNIA_HOST_SUFFIX = '.fakturownia.pl';
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** One DNS label, or a pasted account URL reduced to it; `null` for anything else. */
export function parseFakturowniaSubdomain(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  let value = input.trim().toLowerCase();
  if (value.includes('/') || value.includes('.')) {
    try {
      const { hostname } = new URL(value.includes('://') ? value : `https://${value}`);
      if (!hostname.endsWith(FAKTUROWNIA_HOST_SUFFIX)) return null;
      value = hostname.slice(0, -FAKTUROWNIA_HOST_SUFFIX.length);
    } catch {
      return null;
    }
  }
  return DNS_LABEL.test(value) ? value : null;
}

export function fakturowniaBaseUrl(subdomain: string): string {
  return `https://${subdomain}${FAKTUROWNIA_HOST_SUFFIX}`;
}
