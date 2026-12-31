/**
 * InPost Von Halsky Credentials Types
 *
 * The keys of the application the merchant creates in the InPost Merchant
 * Portal with the login method "Client credentials".
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */
export interface VonHalskyCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
}
