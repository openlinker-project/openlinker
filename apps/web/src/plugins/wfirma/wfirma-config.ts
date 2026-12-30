/**
 * wFirma config vocabulary
 *
 * Mirrors the backend's closed values and its company ID rule
 * (`libs/integrations/wfirma/src/domain`). The browser cannot import that
 * package, and the server checks everything again on save.
 *
 * @module plugins/wfirma
 */
export const WFIRMA_ADAPTER_KEY = 'wfirma.api2.v1';
export const WFIRMA_PAYMENT_METHODS = ['transfer', 'cash', 'payment_card'] as const;
export const WFIRMA_KEYS = ['accessKey', 'secretKey', 'appKey'] as const;

export function isCompanyId(input: string): boolean {
  return /^[1-9]\d{0,18}$/.test(input.trim());
}
