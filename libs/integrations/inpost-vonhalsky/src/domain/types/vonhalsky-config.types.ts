/**
 * InPost Von Halsky Config Types
 *
 * The non-secret `Connection.config` of a Von Halsky connection.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */

/** The only source of the host. A connection cannot name a host itself. */
export const VonHalskyEnvironmentValues = ['stage', 'production'] as const;
export type VonHalskyEnvironment = (typeof VonHalskyEnvironmentValues)[number];

export interface VonHalskyConnectionConfig {
  readonly environment: VonHalskyEnvironment;
  /** The "Organization ID" from Integrations -> API in the Merchant Portal (the brand's id). */
  readonly organizationId: string;
  /** The product catalogue offers are built from; null when not chosen. */
  readonly masterCatalogConnectionId: string | null;
  /**
   * When true, confirming a refund in OpenLinker pays the buyer through InPost.
   * Off by default: OpenLinker only records the refund, and the seller makes it
   * in the Merchant Portal.
   */
  readonly refundsThroughInpost: boolean;
}
