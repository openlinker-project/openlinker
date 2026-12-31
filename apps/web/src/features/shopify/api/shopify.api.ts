/**
 * Shopify API namespace
 *
 * The two OAuth install calls (#3974) and the store's locations for the
 * location picker of the connection edit page (#3982). Creating a connection
 * with app credentials or an access token uses the ordinary connections API.
 *
 * @module features/shopify/api
 */
import type { ApiRequest } from '../../../app/api/api-client';
import type { OrderSyncStart } from '../../connections';

export interface StartShopifyOAuthInput {
  /**
   * Store domain and app credentials are required to create a connection. A
   * re-authentication (`connectionId`) may omit them: the server reuses what is
   * stored on the connection (#4568).
   */
  storeDomain?: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri: string;
  /** An existing Shopify connection to re-authenticate in place instead of creating one (#4568). */
  connectionId?: string;
  connectionName?: string;
  locationId?: string;
  /** Capabilities the connection created on the callback enables. */
  enabledCapabilities?: string[];
  /** Where order sync starts for the new connection; absent means only new orders (#4265). */
  orderSyncStart?: OrderSyncStart;
  /** The sales space the new connection belongs to, and the item of its setup plan it completes. */
  salesSpaceId?: string;
  setupItemId?: string;
}

export interface StartShopifyOAuthResponse {
  authorizationUrl: string;
  state: string;
}

export interface ShopifyCallbackResponse {
  message: string;
  connectionId: string;
  connectionName: string;
}

export interface ShopifyLocation {
  /** Numeric location id, the value `config.locationId` stores. */
  id: string;
  name: string;
  isActive: boolean;
  /** The location OpenLinker uses when none is chosen. */
  isPrimary: boolean;
}

export interface ShopifyApi {
  startOAuth: (input: StartShopifyOAuthInput) => Promise<StartShopifyOAuthResponse>;
  handleCallback: (rawQuery: string) => Promise<ShopifyCallbackResponse>;
  listLocations: (connectionId: string) => Promise<ShopifyLocation[]>;
}

export function createShopifyApi(request: ApiRequest): ShopifyApi {
  return {
    startOAuth: (input) =>
      request<StartShopifyOAuthResponse>('/integrations/shopify/oauth/connect', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    handleCallback: (rawQuery) =>
      request<ShopifyCallbackResponse>('/integrations/shopify/oauth/callback', {
        method: 'POST',
        body: JSON.stringify({ rawQuery }),
      }),
    listLocations: async (connectionId) =>
      (
        await request<{ locations: ShopifyLocation[] }>(
          `/integrations/shopify/connections/${encodeURIComponent(connectionId)}/locations`,
        )
      ).locations,
  };
}
