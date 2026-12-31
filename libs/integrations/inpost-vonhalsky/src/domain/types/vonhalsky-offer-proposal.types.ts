/**
 * InPost Von Halsky Offer Proposal Types
 *
 * The body of an offer create, as far as this plugin fills it.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */
export interface VonHalskyAttributeValue {
  readonly id: string;
  readonly values: readonly string[];
}

export interface VonHalskyProductProposal {
  readonly name: string;
  readonly description: string;
  readonly brand: string;
  readonly categoryId: string;
  readonly ean?: string;
  readonly manufacturerProductNumber?: string;
  readonly attributes?: readonly VonHalskyAttributeValue[];
}

export interface VonHalskyOfferProposal {
  readonly externalId: string;
  readonly product: VonHalskyProductProposal;
  readonly stock: { readonly quantity: number; readonly unit: string };
  readonly price: {
    readonly grossPrice: { readonly amount: number; readonly currency: string };
    readonly taxRateInfo: string;
  };
  readonly images: ReadonlyArray<{
    readonly fileName: string;
    readonly fileUrl: string;
    readonly priority: number;
  }>;
  readonly gpsr?: Readonly<Record<string, unknown>>;
}
