/**
 * Furgonetka Credentials Types
 *
 * The credential blob stored for a Furgonetka connection, written by the OAuth
 * code exchange and rewritten on every token refresh. The refresh token is
 * single-use and rotates, so the blob carries the app's `clientId` and
 * `clientSecret` too: the refresh request authenticates with them (HTTP Basic),
 * and they must survive a change of the deployment's env vars for as long as
 * this connection's tokens were issued to that app.
 *
 * @module libs/integrations/furgonetka/src/domain/types
 */

export interface FurgonetkaCredentials {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** ISO timestamp the access token stops working at. */
  readonly expiresAt: string;
  readonly clientId: string;
  readonly clientSecret: string;
}
