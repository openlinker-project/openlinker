/**
 * InPost Von Halsky EAN Policy
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */

/** One GTIN can come with and without its leading zeros. */
export function isSameVonHalskyEan(a: string, b: string): boolean {
  return a.replace(/^0+/, '') === b.replace(/^0+/, '');
}
