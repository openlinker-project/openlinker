/**
 * InPost Von Halsky Category Types
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */

/**
 * Brand and manufacturer number are fields of the InPost product, not category
 * attributes. The plugin adds them to the parameters of every category, so the
 * operator can fill them in the wizard or with an attribute rule. These ids
 * never go to InPost.
 */
export const VONHALSKY_BRAND_PARAMETER_ID = 'product.brand';
export const VONHALSKY_MPN_PARAMETER_ID = 'product.manufacturerProductNumber';

export interface VonHalskyCategory {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly leaf: boolean;
}
