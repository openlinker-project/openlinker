/**
 * InPost Von Halsky Offer Manager Adapter
 *
 * Everything OpenLinker does with an offer: put it on sale, link it, write its
 * stock, price and content, and read its live status.
 *
 * New offers: see `VonHalskyOfferLister`.
 *
 * Offer list: the walk reads offers of every status and drops the ones that cannot
 * be linked. A status filter in the request would let an offer leave the list
 * during a scan, and the next page would then skip another one.
 *
 * Stock: see `VonHalskyStockWriter` and `VonHalskyStockReconciler`.
 *
 * Price and content: see `VonHalskyOfferFieldWriter`.
 *
 * Nothing is written to a closed or rejected offer, except by a new listing,
 * which reopens a closed one.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 * @implements {OfferManagerPort}
 */
import {
  OfferNotFoundOnMarketplaceException,
  type BatchCategoryByEanInput,
  type CatalogProduct,
  type CatalogProductMatchResult,
  type CatalogProductReader,
  type CategoryBrowser,
  type CategoryParameter,
  type CategoryParametersReader,
  type CategoryPathReader,
  type CategoryPathSegment,
  type CreateOfferCommand,
  type CreateOfferResult,
  type DescriptionFormat,
  type EanCategoryMatcher,
  type EanMatchResult,
  type FindProductsByBarcodeInput,
  type OfferCategory,
  type OfferCreator,
  type OfferCurrencyDeclarer,
  type OfferFeedInput,
  type OfferFeedOutput,
  type OfferFieldUpdater,
  type OfferLister,
  type OfferManagerPort,
  type OfferQuantityBatchUpdater,
  type OfferStatusReader,
  type OfferStatusReadResult,
  type OfferStockRestorer,
  type OfferStockRestoreTarget,
  type PendingQuantityAckReconcileResult,
  type PendingQuantityAckReconciler,
  type TaxonomyIdentityProvider,
  type TaxonomyOwner,
  type UpdateOfferFieldsCommand,
  type UpdateOfferFieldsReport,
  type UpdateOfferQuantitiesBatchCommand,
  type UpdateOfferQuantitiesBatchResult,
  type UpdateOfferQuantityCommand,
} from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

import {
  formatVonHalskyOfferScanCursor,
  readVonHalskyOfferScanCursor,
} from '../../domain/policies/vonhalsky-offer-scan-cursor.policy';
import { mapVonHalskyOfferStatus } from '../../domain/policies/vonhalsky-offer-status.policy';
import { VONHALSKY_CURRENCY } from '../../domain/policies/vonhalsky-offer-write.policy';
import type { VonHalskyListingAttemptRepositoryPort } from '../../domain/ports/vonhalsky-listing-attempt-repository.port';
import type { VonHalskyStockWriteRepositoryPort } from '../../domain/ports/vonhalsky-stock-write-repository.port';
import type { VonHalskyEnvironment } from '../../domain/types/vonhalsky-config.types';
import type { VonHalskyOffer } from '../../domain/types/vonhalsky-offer.types';
import type { IVonHalskyHttpClient } from '../http/vonhalsky-http-client.interface';
import { VonHalskyOfferCommandReader } from '../http/vonhalsky-offer-command.reader';
import { isLinkableVonHalskyOffer, toVonHalskyOfferFeedItem } from '../mappers/vonhalsky-offer.mapper';
import type { VonHalskyCategoryCatalog } from './vonhalsky-category-catalog';
import { VonHalskyListingLookup } from './vonhalsky-listing-lookup';
import type { VonHalskyOfferDirectory } from './vonhalsky-offer-directory';
import { VonHalskyOfferFieldWriter } from './vonhalsky-offer-field-writer';
import { VonHalskyOfferLister } from './vonhalsky-offer-lister';
import { VONHALSKY_MAX_OFFER_PAGE, VonHalskyOfferReader } from './vonhalsky-offer-reader';
import { VonHalskyProductHints } from './vonhalsky-product-hints';
import { VonHalskyRetryClassifierAdapter } from './vonhalsky-retry-classifier.adapter';
import { VonHalskyStockReconciler } from './vonhalsky-stock-reconciler';
import { VonHalskyStockWriter } from './vonhalsky-stock-writer';

/**
 * The status sync asks for one offer at a time. A list of up to this many pages
 * (300 offers) is read once and answers every question of the pass. The status
 * of an offer in a longer list costs one call each.
 */
const MAX_STATUS_LIST_PAGES = 10;

/**
 * InPost documents the description as text of at most 100 000 characters and
 * names no HTML. The cap counts bytes, so it is never the looser one.
 */
const VONHALSKY_DESCRIPTION_FORMAT: DescriptionFormat = {
  shape: 'plain-text',
  allowedTags: [],
  maxBytes: 100_000,
};

/** What a listing needs beside the client. The plugin builds it. */
export interface VonHalskyListingDeps {
  readonly environment: VonHalskyEnvironment;
  readonly attempts: VonHalskyListingAttemptRepositoryPort;
  /** Shared by every adapter of the organization in this process. */
  readonly directory: VonHalskyOfferDirectory;
  readonly categories: VonHalskyCategoryCatalog;
}

export class VonHalskyOfferManagerAdapter
  implements
    OfferManagerPort,
    OfferLister,
    OfferQuantityBatchUpdater,
    PendingQuantityAckReconciler,
    OfferFieldUpdater,
    OfferCurrencyDeclarer,
    OfferStatusReader,
    OfferStockRestorer,
    OfferCreator,
    CategoryBrowser,
    CategoryPathReader,
    CategoryParametersReader,
    TaxonomyIdentityProvider,
    EanCategoryMatcher,
    CatalogProductReader
{
  private readonly logger = new Logger(VonHalskyOfferManagerAdapter.name);
  private readonly offers: VonHalskyOfferReader;
  private readonly lister: VonHalskyOfferLister;
  private readonly fieldWriter: VonHalskyOfferFieldWriter;
  private readonly hints: VonHalskyProductHints;
  private readonly stockWriter: VonHalskyStockWriter;
  private readonly stockReconciler: VonHalskyStockReconciler;
  private statusReads = 0;
  private statusList: Promise<Map<string, VonHalskyOffer> | null> | null = null;

  constructor(
    private readonly connectionId: string,
    organizationId: string,
    client: IVonHalskyHttpClient,
    stockWrites: VonHalskyStockWriteRepositoryPort,
    private readonly listing: VonHalskyListingDeps,
  ) {
    this.offers = new VonHalskyOfferReader(client, organizationId);
    this.lister = new VonHalskyOfferLister(
      connectionId,
      organizationId,
      client,
      this.offers,
      new VonHalskyListingLookup(client, organizationId, this.offers, listing.directory),
      new VonHalskyOfferCommandReader(client, organizationId),
      listing.attempts,
    );
    this.fieldWriter = new VonHalskyOfferFieldWriter(connectionId, client, this.offers);
    this.hints = new VonHalskyProductHints(connectionId, organizationId, client);
    this.stockWriter = new VonHalskyStockWriter(
      client,
      organizationId,
      connectionId,
      this.offers,
      stockWrites,
    );
    this.stockReconciler = new VonHalskyStockReconciler(
      connectionId,
      this.offers,
      new VonHalskyOfferCommandReader(client, organizationId),
      stockWrites,
    );
  }

  createOffer(cmd: CreateOfferCommand): Promise<CreateOfferResult> {
    return this.lister.create(cmd);
  }

  fetchCategories(parentId?: string): Promise<OfferCategory[]> {
    return this.listing.categories.listChildren(parentId ?? null);
  }

  fetchCategoryPath(categoryId: string): Promise<CategoryPathSegment[]> {
    return this.listing.categories.readPath(categoryId);
  }

  fetchCategoryParameters({ categoryId }: { categoryId: string }): Promise<CategoryParameter[]> {
    return this.listing.categories.readParameters(categoryId);
  }

  /** Stage and production have different category ids, so each one is its own tree. */
  getTaxonomyIdentity(): TaxonomyOwner {
    return this.listing.environment === 'stage' ? 'inpost-vonhalsky:stage' : 'inpost-vonhalsky';
  }

  resolveCategoriesForBatchByEan(input: BatchCategoryByEanInput): Promise<Map<string, EanMatchResult>> {
    return this.hints.matchCategories(input);
  }

  findProductsByBarcode({ barcode }: FindProductsByBarcodeInput): Promise<CatalogProductMatchResult> {
    return this.hints.findProducts(barcode);
  }

  getProduct({ productId }: { productId: string }): Promise<CatalogProduct> {
    return this.hints.getProduct(productId);
  }

  async listOffers(input: OfferFeedInput): Promise<OfferFeedOutput> {
    const { scanId, offset } = readVonHalskyOfferScanCursor(input.cursor, Date.now());
    const limit = Math.min(Math.max(input.limit, 1), VONHALSKY_MAX_OFFER_PAGE);
    const { records, skipped, total } = await this.offers.readPage(offset, limit);
    for (const row of skipped) {
      this.logger.warn(
        `Skipped an unreadable offer in the InPost Von Halsky list ` +
          `[connectionId=${this.connectionId}, offset=${offset + row.index}]: ${row.reason}`,
      );
    }

    const rows = records.length + skipped.length;
    const nextOffset = offset + rows;
    const hasMore = rows > 0 && (total === null ? rows >= limit : nextOffset < total);
    return {
      items: records.filter(isLinkableVonHalskyOffer).map(toVonHalskyOfferFeedItem),
      nextCursor: hasMore ? formatVonHalskyOfferScanCursor({ scanId, offset: nextOffset }) : null,
    };
  }

  async updateOfferQuantity(cmd: UpdateOfferQuantityCommand): Promise<void> {
    await this.stockWriter.writeOne(cmd.offerId, cmd.quantity);
  }

  updateOfferQuantitiesBatch(
    cmd: UpdateOfferQuantitiesBatchCommand,
  ): Promise<UpdateOfferQuantitiesBatchResult> {
    return this.stockWriter.writeMany(cmd);
  }

  reconcilePendingQuantityAcks(limit: number): Promise<PendingQuantityAckReconcileResult> {
    return this.stockReconciler.reconcile(limit);
  }

  /**
   * A failure of one offer does not stop the others. The thrown error names every
   * failed offer. Its cause is a failure that a retry can fix when there is one, so
   * a closed offer never ends the job for the offer beside it.
   */
  async restoreStockOnCancellation(targets: readonly OfferStockRestoreTarget[]): Promise<void> {
    const { failed } = await this.stockWriter.writeMany({
      items: targets.map(({ externalOfferId, quantity }) => ({ offerId: externalOfferId, quantity })),
    });
    if (failed.length === 0) {
      return;
    }
    const classifier = new VonHalskyRetryClassifierAdapter();
    const causes = failed.map(({ cause, message }) => cause ?? new Error(message));
    const cause = causes.find((candidate) => !classifier.isNonRetryable(candidate)) ?? causes[0];
    throw new Error(
      `The stock of ${failed.length} of ${targets.length} InPost Von Halsky offers was not restored: ` +
        failed.map(({ offerId, message }) => `${offerId}: ${message}`).join('; '),
      { cause },
    );
  }

  updateOfferFields(cmd: UpdateOfferFieldsCommand): Promise<UpdateOfferFieldsReport> {
    return this.fieldWriter.write(cmd);
  }

  getDescriptionFormat(): DescriptionFormat {
    return VONHALSKY_DESCRIPTION_FORMAT;
  }

  /** InPost Von Halsky sells in PLN only. */
  getDestinationCurrency(): string {
    return VONHALSKY_CURRENCY;
  }

  async getOfferStatus(externalOfferId: string): Promise<OfferStatusReadResult> {
    const offer = await this.readOfferForStatus(externalOfferId);
    const progress = await this.lister.readProgress(externalOfferId, offer);
    if (offer === null) {
      if (progress !== null) {
        return { ...progress, commercial: { price: null, availableQuantity: null } };
      }
      throw new OfferNotFoundOnMarketplaceException(externalOfferId, this.connectionId);
    }
    return {
      ...mapVonHalskyOfferStatus(offer),
      ...progress,
      commercial: {
        price:
          offer.price === null
            ? null
            : { amount: offer.price.grossAmount.toFixed(2), currency: offer.price.currency },
        availableQuantity: offer.stockQuantity,
      },
    };
  }

  /**
   * The first question reads the offer itself, because a manual refresh asks
   * only one. A second question means a status sync, so the list is read then.
   * The host builds a new adapter for each job, so the list never gets old.
   */
  private async readOfferForStatus(offerId: string): Promise<VonHalskyOffer | null> {
    this.statusReads += 1;
    if (this.statusReads > 1) {
      this.statusList ??= this.offers.readAll(MAX_STATUS_LIST_PAGES);
      const listed = (await this.statusList)?.get(offerId);
      if (listed !== undefined) {
        return listed;
      }
    }
    return this.offers.read(offerId);
  }
}
