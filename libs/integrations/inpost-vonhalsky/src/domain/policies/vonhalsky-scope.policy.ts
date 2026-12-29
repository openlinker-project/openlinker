/**
 * InPost Von Halsky Scope Policy
 *
 * A 403 does not name the scope it misses, so the plugin names it from the
 * endpoint. The rule matches every scope the API documents: categories have
 * their own read scope, price programs belong to offers, and returns, refunds,
 * claims and dictionaries belong to orders.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { VonHalskyScope } from '../../vonhalsky.constants';

export function requiredVonHalskyScope(method: string, path: string): VonHalskyScope {
  const reads = method === 'GET';
  if (path.includes('/categories')) {
    return 'api:categories:read';
  }
  if (path.includes('/offers') || path.includes('/campaigns')) {
    return reads ? 'api:offers:read' : 'api:offers:write';
  }
  return reads ? 'api:orders:read' : 'api:orders:write';
}
