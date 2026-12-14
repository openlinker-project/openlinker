/**
 * Shopify Scopes Policy
 *
 * Whether a granted scope set covers a scope, and which required scopes the
 * OAuth code exchange (the scopes a merchant just granted) did not get. The
 * connection tester applies the same grant rule per capability.
 *
 * @module libs/integrations/shopify/src/domain/policies
 */
import {
  SHOPIFY_OPTIONAL_SCOPES,
  SHOPIFY_PUBLISHER_SCOPES,
  SHOPIFY_REQUIRED_SCOPES,
} from '../../shopify.constants';

/** True when `scope` is granted; a granted `write_*` scope implies its `read_*` scope on Shopify. */
export function isShopifyScopeGranted(scope: string, granted: ReadonlySet<string>): boolean {
  return granted.has(scope) || granted.has(scope.replace(/^read_/, 'write_'));
}

/** Required scopes not granted. */
export function findMissingShopifyScopes(granted: ReadonlySet<string>): string[] {
  return SHOPIFY_REQUIRED_SCOPES.filter((scope) => !isShopifyScopeGranted(scope, granted));
}

/** What an install asks the merchant for: the required scopes, the publisher ones, then the optional ones. */
export const SHOPIFY_REQUESTED_SCOPES: readonly string[] = [
  ...SHOPIFY_REQUIRED_SCOPES,
  ...SHOPIFY_PUBLISHER_SCOPES,
  ...SHOPIFY_OPTIONAL_SCOPES,
];
