/**
 * Product Publish Enqueue Types
 *
 * I/O contract for `ProductPublishEnqueueService` (#1044) — the pre-enqueue half
 * of the shop-publish flow (the shop-side sibling of `offer-creation-enqueue.types.ts`).
 * The single per-child primitive both the single-publish controller and the bulk
 * submit service fan out through.
 *
 * @module libs/core/src/listings/application/types
 */

import type { OfferDescriptionTone } from '@openlinker/core/sync';

import type { OfferParameter } from '../../domain/types/offer-parameter.types';
import type {
  PublishProductCommerce,
  PublishProductContent,
  PublishProductStatus,
} from '../../domain/types/product-publish.types';
import type { ListingCreationRecord } from '../../domain/entities/listing-creation-record.entity';

export interface EnqueueProductPublishInput {
  /** Target shop connection id. */
  connectionId: string;
  /** OL internal variant id to publish. */
  internalVariantId: string;
  /** Target publication state (draft vs published). */
  status: PublishProductStatus;
  /**
   * Stock quantity to expose on the shop. Absent only together with `keepShopState`:
   * the builder then asks the master for the quantity a new shop product opens with.
   */
  stock?: number;
  /**
   * `true` makes `stock` and `status` opening values, written only on a shop record
   * this publish creates (#4710). See `PublishProductCommand.keepShopState`.
   */
  keepShopState?: boolean;
  /** Optional explicit price; when omitted the builder falls back to the master product. */
  price?: { amount: number; currency: string };
  /** Optional owned-record content overrides (title, description, images, SEO). */
  content?: PublishProductContent;
  /** Optional operator-supplied commerce fields (sale price, dimensions, tax). */
  commerce?: PublishProductCommerce;
  /**
   * Optional per-item destination category override (#1831). Present ⇒ the
   * builder skips server-side provisioning and uses these ids; omitted ⇒ the
   * builder provisions category placement as today.
   */
  destinationCategoryIds?: string[];
  /**
   * Optional per-item neutral category parameters override (#1831). Present ⇒
   * the builder skips attribute projection and uses these; omitted ⇒ the builder
   * projects the variant's attributes as today.
   */
  parameters?: OfferParameter[];
  /** Optional idempotency key; defaults to `shop-publish:{recordId}` (single) / a batch-scoped key (bulk). */
  idempotencyKey?: string;
  /**
   * AI flag (#1840): when `true`, the worker handler generates the product
   * description via the `offer.description.suggest` prompt template and fills
   * `content.description` (unless an explicit operator description override is
   * already present). Omitted / `false` ⇒ no AI call.
   */
  generateDescription?: boolean;
  /** Optional AI tone hint forwarded on the payload; ignored when `generateDescription` is not `true`. */
  descriptionTone?: OfferDescriptionTone;
  /**
   * Parent bulk-batch id when this enqueue is part of a bulk submission (#1044).
   * Present ⇒ the V2 payload is emitted and the child record carries the batch id
   * so the worker can advance the shared progress counter.
   */
  bulkBatchId?: string;
}

export interface EnqueueProductPublishResult {
  /** Enqueued sync-job id (Redis Streams message id). */
  jobId: string;
  /** Pre-created listing-creation record (status `pending`); id is poll-able immediately. */
  listingCreationRecord: ListingCreationRecord;
}
