/**
 * Furgonetka Connection Config Types
 *
 * The shape of `Connection.config` for a Furgonetka connection. Only
 * `environment` is required; the rest is read by the shipping capability
 * (sender address, COD account, default carrier services) and by the HTTP
 * client (`companyId`, sent as `X-Company-Id` when the user acts for a company
 * other than the one Furgonetka marks as current).
 *
 * @module libs/integrations/furgonetka/src/domain/types
 */

export const FurgonetkaEnvironmentValues = ['sandbox', 'production'] as const;
export type FurgonetkaEnvironment = (typeof FurgonetkaEnvironmentValues)[number];

export interface FurgonetkaSenderAddress {
  readonly name?: string;
  readonly company?: string;
  readonly street: string;
  readonly postcode: string;
  readonly city: string;
  readonly countryCode: string;
  readonly email: string;
  readonly phone: string;
}

export interface FurgonetkaDefaultServices {
  readonly kurier?: string | null;
  readonly pickup?: string | null;
}

export interface FurgonetkaConnectionConfig {
  readonly environment: FurgonetkaEnvironment;
  readonly companyId?: number | null;
  readonly senderAddress?: FurgonetkaSenderAddress | null;
  readonly codIban?: string | null;
  readonly defaultServices?: FurgonetkaDefaultServices | null;
}
