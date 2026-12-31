/**
 * InPost Von Halsky HTTP Client Interface
 *
 * What the adapters call. A path starts with its version
 * (`/v1/organizations/{id}/orders`); `vonHalskyOrganizationPath` builds one.
 *
 * Answers are `unknown` on purpose. Stage breaks InPost's own specification,
 * so a caller checks each field it reads instead of trusting a cast.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/http
 */

export type VonHalskyQuery = Readonly<Record<string, string | number | undefined>>;

export interface VonHalskyReadOptions {
  /** False sends the read once, for a caller that must stay short. */
  readonly retry?: boolean;
}

export interface VonHalskyWriteOptions {
  /**
   * Sending the write twice leaves the same result, for example a stock write
   * with an absolute number. Without it, a 5xx or a lost answer raises
   * `VonHalskyAmbiguousWriteException`, which no job repeats. The client itself
   * never repeats a write either way.
   */
  readonly idempotent?: boolean;
}

export interface VonHalskyPatchOptions extends VonHalskyWriteOptions {
  /** `PATCH /offers/{offerId}` takes `application/merge-patch+json`; the other patches do not. */
  readonly mergePatch?: boolean;
}

export interface IVonHalskyHttpClient {
  get(path: string, query?: VonHalskyQuery, options?: VonHalskyReadOptions): Promise<unknown>;
  post(path: string, body: unknown, options?: VonHalskyWriteOptions): Promise<unknown>;
  patch(path: string, body: unknown, options?: VonHalskyPatchOptions): Promise<unknown>;
}

/** Returns, refunds and claims live under `v2`; everything else under `v1`. */
export function vonHalskyOrganizationPath(
  organizationId: string,
  suffix: string,
  version: 'v1' | 'v2' = 'v1',
): string {
  return `/${version}/organizations/${encodeURIComponent(organizationId)}${suffix}`;
}
