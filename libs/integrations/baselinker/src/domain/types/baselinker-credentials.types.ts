/**
 * Base Credentials Types
 *
 * @module libs/integrations/baselinker/src/domain/types
 */

/** The API token from the Base panel, sent in the `X-BLToken` header. */
export interface BaselinkerCredentials {
  readonly token: string;
}
