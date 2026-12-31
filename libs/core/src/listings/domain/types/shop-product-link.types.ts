/**
 * Shop Product Link Types (#4729)
 *
 * Products that are in a shop already, next to the catalogue variants they match.
 *
 * @module libs/core/src/listings/domain/types
 */
import type { ShopProductListItem } from './shop-product-list.types';

/** What the work on one shop is doing. `ready` is the only state an operator can act in. */
export const ShopProductLinkPhaseValues = ['reading', 'comparing', 'linking', 'ready'] as const;
export type ShopProductLinkPhase = (typeof ShopProductLinkPhaseValues)[number];

/** One check of one shop. A new check replaces the one before. */
export interface ShopProductLinkCheck {
  connectionId: string;
  checkId: string;
  phase: ShopProductLinkPhase;
  /** Where the phase continues. The shop's own cursor while reading, a row id after. */
  cursor: string | null;
  /** Number of jobs this check used. Makes the key of the next one. */
  step: number;
  readCount: number;
  /** Who asked to link every clear pair. */
  approvedByUserId: string | null;
  startedAt: Date;
  /** When the comparison ended. */
  finishedAt: Date | null;
  /** The last job failed. Its retry clears this, and so does an operator who continues. */
  failedAt: Date | null;
  updatedAt: Date;
}

export const ShopProductLinkStatusValues = [
  'pending',
  'suggested',
  'unclear',
  'unmatched',
  'linked',
] as const;
/**
 * - `pending`: read from the shop, not compared yet.
 * - `suggested`: one shop product, one catalogue variant. Waits for an approval.
 * - `unclear`: it matches, and linking it could be wrong. `reason` says why.
 * - `unmatched`: no code in common with the catalogue.
 * - `linked`: a mapping exists.
 */
export type ShopProductLinkStatus = (typeof ShopProductLinkStatusValues)[number];

export const ShopProductLinkReasonValues = [
  'several-in-catalogue',
  'several-in-shop',
  'different-variants',
  'linked-elsewhere',
] as const;
/**
 * - `several-in-catalogue`: the code is on more than one catalogue variant.
 * - `several-in-shop`: the code, or the variant, is on more than one shop product.
 * - `different-variants`: the shop and the catalogue group the choices differently, so
 *   the next publish would add a second product instead of updating this one.
 * - `linked-elsewhere`: one side is already linked to something else.
 */
export type ShopProductLinkReason = (typeof ShopProductLinkReasonValues)[number];

/** The two reasons an operator can settle by picking one of the candidates. */
export const PICKABLE_LINK_REASONS: readonly ShopProductLinkReason[] = [
  'several-in-catalogue',
  'several-in-shop',
];

export const ShopProductLinkMethodValues = ['sku', 'barcode'] as const;
export type ShopProductLinkMethod = (typeof ShopProductLinkMethodValues)[number];

/** What was decided about one shop product. */
export interface ShopProductLinkDecision {
  status: Exclude<ShopProductLinkStatus, 'pending'>;
  reason: ShopProductLinkReason | null;
  method: ShopProductLinkMethod | null;
  variantId: string | null;
  /** The variants it could be, for `unclear`. */
  candidateVariantIds: string[];
}

export interface ShopProductLink extends ShopProductListItem, ShopProductLinkDecision {
  id: string;
  connectionId: string;
  status: Exclude<ShopProductLinkStatus, 'pending'>;
  /** Set when an operator approved the link. A published product is linked without it. */
  approvedAt: Date | null;
}

/** A shop product before the comparison, with what the shop and OpenLinker know of it. */
export interface UncomparedShopProduct {
  id: string;
  externalProductId: string;
  sku: string | null;
  barcode: string | null;
  /** The variant this shop product is mapped to already. */
  mappedVariantId: string | null;
  /** It is mapped, and not to a variant. */
  mappedToOther: boolean;
  /** Products of this shop with the same SKU, this one included. */
  sameSkuInShop: number;
  sameBarcodeInShop: number;
}

/** The codes of one live variant of the catalogue. */
export interface LinkableVariant {
  variantId: string;
  sku: string | null;
  ean: string | null;
  gtin: string | null;
}

/** A catalogue variant as an operator recognises it. */
export interface ShopProductLinkVariant {
  variantId: string;
  productId: string;
  productName: string;
  attributes: Record<string, string> | null;
  sku: string | null;
  barcode: string | null;
}

export interface ShopProductLinkView {
  link: ShopProductLink;
  /** The suggested, linked or possible variants. A deleted one is left out. */
  variants: ShopProductLinkVariant[];
}

export type ShopProductLinkCounts = Record<ShopProductLink['status'], number>;

export const ShopProductLinkBlockerValues = ['shop-not-supported', 'no-master-catalogue'] as const;
/** Why products of this shop cannot be linked at all. */
export type ShopProductLinkBlocker = (typeof ShopProductLinkBlockerValues)[number];

export interface ShopProductLinkOverview {
  blocker: ShopProductLinkBlocker | null;
  /** `null` until the shop was checked for the first time. */
  check: ShopProductLinkCheck | null;
  counts: ShopProductLinkCounts;
}

/** A finished check with pairs that wait for an approval. */
export interface ShopProductLinkAttention {
  connectionId: string;
  connectionName: string;
  checkId: string;
  suggested: number;
}

export interface ShopProductLinkFilter {
  status?: ShopProductLink['status'];
  limit: number;
  offset: number;
}

/** An operator's decision about one row. `variantId` picks a candidate of an unclear one. */
export interface ShopProductLinkApproval {
  linkId: string;
  variantId?: string;
}

export interface ShopProductLinkApprovalResult {
  linked: number;
  /** Pairs that could no longer be linked. Their row now says why. */
  refused: number;
}
