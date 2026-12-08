/**
 * DHL Parcel Polska Credentials Types
 *
 * The secret half of a DHL connection - the DHL24 WebAPI v2 key pair sent in
 * every call's `authData`. `username` is the API key NAME from the DHL24 panel
 * (case-sensitive), not the panel login. Resolved via the host
 * `CredentialsResolverPort`; never logged or returned in responses.
 *
 * @module libs/integrations/dhl-parcel/src/domain/types
 */

export interface DhlCredentials {
  username: string;
  password: string;
}
