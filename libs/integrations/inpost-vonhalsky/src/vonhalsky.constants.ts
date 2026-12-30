/**
 * InPost Von Halsky Constants
 *
 * The plugin's names, the two environments and the login scopes. The name
 * `inpost` belongs to the ShipX shipping plugin, a different InPost product.
 *
 * @module libs/integrations/inpost-vonhalsky/src
 */
import type { VonHalskyEnvironment } from './domain/types/vonhalsky-config.types';

export const VONHALSKY_ADAPTER_KEY = 'inpost.vonhalsky.v1';
export const VONHALSKY_PLATFORM_TYPE = 'inpost-vonhalsky';
export const VONHALSKY_BRAND = 'InPost Von Halsky';

export interface VonHalskyEndpoints {
  /** API root. It carries a path prefix, so `new URL(path, apiBaseUrl)` would drop it. */
  readonly apiBaseUrl: string;
  readonly tokenUrl: string;
}

export const VONHALSKY_ENDPOINTS: Readonly<Record<VonHalskyEnvironment, VonHalskyEndpoints>> = {
  stage: {
    apiBaseUrl: 'https://stage-api.inpost-group.com/inpsa',
    tokenUrl: 'https://stage-account.inpost-group.com/oauth2/token',
  },
  production: {
    apiBaseUrl: 'https://api.inpost-group.com/inpsa',
    tokenUrl: 'https://account.inpost-group.com/oauth2/token',
  },
};

/**
 * Sent with every login. Without `scope` the token service still issues a
 * token, and every API call then answers 403.
 */
export const VONHALSKY_SCOPES = [
  'api:categories:read',
  'api:offers:read',
  'api:offers:write',
  'api:orders:read',
  'api:orders:write',
] as const;

export type VonHalskyScope = (typeof VONHALSKY_SCOPES)[number];
