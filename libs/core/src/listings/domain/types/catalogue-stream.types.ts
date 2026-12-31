/**
 * Catalogue Stream Types (#4710)
 *
 * The rule of the stream, as pure functions beside the types they belong to: what the
 * content of a variant is (`fingerprintCatalogueContent`) and what to do with a variant
 * on one pass (`decideCatalogueStreamAction`).
 *
 * @module libs/core/src/listings/domain/types
 */
import { createHash } from 'node:crypto';

import type { PricingRule } from '@openlinker/core/identifier-mapping';

import type { ListingCreationError, ListingCreationStatus } from './listing-creation-record.types';

/** What OpenLinker's own catalogue holds about one variant and its product. */
export interface CatalogueContent {
  name: string;
  description: string | null;
  images: readonly string[] | null;
  variantImages: readonly string[] | null;
  /** The variant's own price, else the product's. */
  price: number | null;
  currency: string | null;
  sku: string | null;
  barcode: string | null;
  attributes: Readonly<Record<string, string>> | null;
  features: readonly { name: string; value: string }[] | null;
  category: readonly { id: string; name: string }[] | null;
  taxRate: string | null;
}

/** Shop settings that change what is sent, so changing one counts as a change of content. */
export interface CatalogueContentSettings {
  pricingRule: PricingRule | null;
  sendUnmappedAttributes: boolean;
}

/** What the stream last did with a variant on one shop connection. */
export interface CatalogueStreamItem {
  /** Fingerprint of the content last sent, or taken as the starting point. */
  fingerprint: string;
  /** When a publish was asked for. `null` when the product was in the shop before the stream. */
  requestedAt: Date | null;
  listingCreationRecordId: string | null;
}

/** One live variant of the master catalogue, with what the shop already has of it. */
export interface CatalogueStreamCandidate {
  productId: string;
  variantId: string;
  content: CatalogueContent;
  /** The shop has this variant: a `ShopProduct` mapping exists on the connection. */
  inShop: boolean;
  item: CatalogueStreamItem | null;
  /** Status of the publish `item` asked for. `null` when there is no record. */
  recordStatus: ListingCreationStatus | null;
}

/** Position of the pass: the last variant it handled. Products are walked whole. */
export interface CatalogueStreamCursor {
  productId: string;
  variantId: string;
}

export const CatalogueStreamActionValues = ['publish', 'adopt', 'skip'] as const;
/**
 * - `publish`: send the variant (create it, or update it in the shop).
 * - `adopt`: it was in the shop before the stream. Take its content as the starting
 *   point and send nothing, so an operator's own edits survive until the master changes.
 * - `skip`: nothing changed, the shop refused this same content, or a publish is running.
 */
export type CatalogueStreamAction = (typeof CatalogueStreamActionValues)[number];

/**
 * How long a publish may stay unanswered before the variant is sent again. Longer than
 * the job retry ladder (about 2 days), so a second job never runs beside a live first one.
 */
export const CATALOGUE_STREAM_UNANSWERED_MS = 3 * 24 * 60 * 60 * 1000;

/** A request with no record is a run that died between the two writes. */
export const CATALOGUE_STREAM_UNRECORDED_MS = 15 * 60 * 1000;

export function decideCatalogueStreamAction(
  candidate: CatalogueStreamCandidate,
  fingerprint: string,
  now: Date
): CatalogueStreamAction {
  const { item, recordStatus, inShop } = candidate;
  if (item === null) {
    return inShop ? 'adopt' : 'publish';
  }
  if (item.requestedAt !== null && (recordStatus === null || recordStatus === 'pending')) {
    const age = now.getTime() - item.requestedAt.getTime();
    const limit =
      item.listingCreationRecordId === null
        ? CATALOGUE_STREAM_UNRECORDED_MS
        : CATALOGUE_STREAM_UNANSWERED_MS;
    return age < limit ? 'skip' : 'publish';
  }
  return item.fingerprint === fingerprint ? 'skip' : 'publish';
}

/** SHA-256 over the content and the settings, independent of object key order. */
export function fingerprintCatalogueContent(
  content: CatalogueContent,
  settings: CatalogueContentSettings
): string {
  return createHash('sha256').update(canonicalJson({ content, settings })).digest('hex');
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    typeof entry === 'object' && entry !== null && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        )
      : entry
  );
}

/** `total = sent + waiting + refused`, counted in live variants of the master catalogue. */
export interface CatalogueStreamCounts {
  total: number;
  sent: number;
  waiting: number;
  refused: number;
}

export interface CatalogueStreamRefusal {
  productId: string;
  variantId: string;
  productName: string;
  sku: string | null;
  errors: ListingCreationError[];
  refusedAt: Date;
}

export const CatalogueStreamBlockerValues = ['shop-not-supported', 'no-master-catalogue'] as const;
/** Why the stream cannot run on a connection, whatever the setting says. */
export type CatalogueStreamBlocker = (typeof CatalogueStreamBlockerValues)[number];

export interface CatalogueStreamOverview {
  enabled: boolean;
  status: 'draft' | 'published';
  blocker: CatalogueStreamBlocker | null;
  counts: CatalogueStreamCounts;
  refusals: CatalogueStreamRefusal[];
}

export interface CatalogueStreamRefusalSummary {
  connectionId: string;
  refused: number;
  lastRefusedAt: Date;
}

/** A shop the stream is on for and that refused at least one variant. */
export interface CatalogueStreamAttention extends CatalogueStreamRefusalSummary {
  connectionName: string;
}

export interface CatalogueStreamRunInput {
  cursor: CatalogueStreamCursor | null;
  /** Most publishes this run may start. */
  budget: number;
  /** Most variants this run may read. */
  scanLimit: number;
}

export interface CatalogueStreamRunResult {
  outcome: 'ran' | 'off' | CatalogueStreamBlocker;
  scanned: number;
  published: number;
  adopted: number;
  /** Where the next run continues. `null` when the whole catalogue was walked. */
  nextCursor: CatalogueStreamCursor | null;
}
