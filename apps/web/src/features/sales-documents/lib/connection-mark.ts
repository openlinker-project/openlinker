/**
 * Connection mark
 *
 * The coloured tile a connection is drawn with on the sales-documents-per-channel screens (#4437):
 * one brand hue and one or two letters per platform. A platform with no entry gets a neutral tile
 * with its own initial, so a new plugin renders without a code change here.
 *
 * @module features/sales-documents/lib
 */

/** What the screens need to draw a connection; the caller resolves the platform label. */
export interface SalesDocumentConnectionRef {
  name: string;
  platformType: string;
  platformLabel: string;
}

export interface ConnectionMark {
  /** A CSS colour, normally a `var(--channel-*)` or `var(--sd-prov-*)` token. */
  color: string;
  mark: string;
}

const MARKS: Readonly<Record<string, ConnectionMark>> = {
  allegro: { color: 'var(--channel-allegro)', mark: 'a' },
  erli: { color: 'var(--channel-erli)', mark: 'e' },
  prestashop: { color: 'var(--channel-prestashop)', mark: 'P' },
  woocommerce: { color: 'var(--channel-woocommerce)', mark: 'W' },
  shopify: { color: 'var(--channel-shopify)', mark: 'S' },
  amazon: { color: 'var(--channel-amazon)', mark: 'A' },
  'inpost-vonhalsky': { color: 'var(--channel-inpost-vonhalsky)', mark: 'I' },
  eparagony: { color: 'var(--sd-prov-eparagony)', mark: 'eP' },
  infakt: { color: 'var(--sd-prov-infakt)', mark: 'iF' },
};

const FALLBACK_COLOR = 'var(--text-secondary)';

export function connectionMark(platformType: string, platformLabel?: string): ConnectionMark {
  const known = MARKS[platformType];
  if (known) return known;
  const initial = (platformLabel ?? platformType).trim().charAt(0).toUpperCase();
  return { color: FALLBACK_COLOR, mark: initial || '?' };
}
