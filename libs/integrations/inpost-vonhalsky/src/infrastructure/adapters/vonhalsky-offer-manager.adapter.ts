/**
 * InPost Von Halsky Offer Manager Adapter
 *
 * Everything OpenLinker does with an existing offer: link it, write its stock
 * and price, and read its live status.
 *
 * Listing: the walk reads offers of every status and drops the ones that cannot
 * be linked. A status filter in the request would let an offer leave the list
 * during a scan, and the next page would then skip another one.
 *
 * Stock: see `VonHalskyStockWriter` and `VonHalskyStockReconciler`.
 *
 * Events: see `VonHalskyOfferEventFeed`. The offer events link a new or
 * changed offer between two full scans (#4765).
 *
 * Price: see `VonHalskyPriceWriter` and `VonHalskyPriceReconciler`. One price
 * goes through `updateOfferFields`, many through `updateOfferPricesBatch`
 * (#4764). The read-back pass that core runs for the stock
 * (`reconcilePendingQuantityAcks`) settles the pending prices too, so a batch
 * price needs no job of its own.
 *
 * Stock and price are never written to a closed or rejected offer. A price for
 * one is reported as frozen and not thrown: the offer stays linked, and a throw
 * would stop core before the other offers of the same product.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 * @implements {OfferManagerPort}
 */
import {
  OfferNotFoundOnMarketplaceException,
  type DescriptionFormat,
  type OfferCurrencyDeclarer,
  type OfferEventReader,
  type OfferFeedInput,
  type OfferFeedOutput,
  type OfferFieldUpdater,
  type OfferLister,
  type OfferManagerPort,
  type OfferPriceBatchUpdater,
  type OfferQuantityBatchUpdater,
  type OfferStatusReader,
  type OfferStatusReadResult,
  type OfferStockRestorer,
  type OfferStockRestoreTarget,
  type PendingQuantityAckReconcileResult,
  type PendingQuantityAckReconciler,
  type UpdateOfferFieldsCommand,
  type UpdateOfferFieldsReport,
  type UpdateOfferPricesBatchCommand,
  type UpdateOfferPricesBatchResult,
  type UpdateOfferQuantitiesBatchCommand,
  type UpdateOfferQuantitiesBatchResult,
  type UpdateOfferQuantityCommand,
} from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

import { VonHalskyOfferWriteRefusedException } from '../../domain/exceptions/vonhalsky-offer-write-refused.exception';
import {
  formatVonHalskyOfferScanCursor,
  readVonHalskyOfferScanCursor,
} from '../../domain/policies/vonhalsky-offer-scan-cursor.policy';
import { mapVonHalskyOfferStatus } from '../../domain/policies/vonhalsky-offer-status.policy';
import { VONHALSKY_CURRENCY } from '../../domain/policies/vonhalsky-offer-write.policy';
import type { VonHalskyPriceWriteRepositoryPort } from '../../domain/ports/vonhalsky-price-write-repository.port';
import type { VonHalskyStockWriteRepositoryPort } from '../../domain/ports/vonhalsky-stock-write-repository.port';
import type { VonHalskyOffer } from '../../domain/types/vonhalsky-offer.types';
import type { IVonHalskyHttpClient } from '../http/vonhalsky-http-client.interface';
import { VonHalskyOfferCommandReader } from '../http/vonhalsky-offer-command.reader';
import { readVonHalskyOfferEvent } from '../mappers/vonhalsky-event.mapper';
import { isLinkableVonHalskyOffer, toVonHalskyOfferFeedItem } from '../mappers/vonhalsky-offer.mapper';
import { VonHalskyEventReader } from './vonhalsky-event-reader';
import { VonHalskyOfferEventFeed } from './vonhalsky-offer-event-feed';
import { VONHALSKY_MAX_OFFER_PAGE, VonHalskyOfferReader } from './vonhalsky-offer-reader';
import { VonHalskyPriceReconciler } from './vonhalsky-price-reconciler';
import { VonHalskyPriceWriter } from './vonhalsky-price-writer';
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

export class VonHalskyOfferManagerAdapter
  implements
    OfferManagerPort,
    OfferLister,
    OfferEventReader,
    OfferQuantityBatchUpdater,
    PendingQuantityAckReconciler,
    OfferFieldUpdater,
    OfferPriceBatchUpdater,
    OfferCurrencyDeclarer,
    OfferStatusReader,
    OfferStockRestorer
{
  private readonly logger = new Logger(VonHalskyOfferManagerAdapter.name);
  private readonly offers: VonHalskyOfferReader;
  private readonly offerEvents: VonHalskyOfferEventFeed;
  private readonly stockWriter: VonHalskyStockWriter;
  private readonly stockReconciler: VonHalskyStockReconciler;
  private readonly priceWriter: VonHalskyPriceWriter;
  private readonly priceReconciler: VonHalskyPriceReconciler;
  private statusReads = 0;
  private statusList: Promise<Map<string, VonHalskyOffer> | null> | null = null;

  constructor(
    private readonly connectionId: string,
    organizationId: string,
    client: IVonHalskyHttpClient,
    stockWrites: VonHalskyStockWriteRepositoryPort,
    priceWrites: VonHalskyPriceWriteRepositoryPort,
  ) {
    this.offers = new VonHalskyOfferReader(client, organizationId);
    this.offerEvents = new VonHalskyOfferEventFeed(
      connectionId,
      new VonHalskyEventReader(client, organizationId, connectionId, {
        path: '/offers/events',
        name: 'offer',
        read: readVonHalskyOfferEvent,
      }),
      this.offers,
    );
    const commands = new VonHalskyOfferCommandReader(client, organizationId);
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
      commands,
      stockWrites,
    );
    this.priceWriter = new VonHalskyPriceWriter(
      client,
      organizationId,
      connectionId,
      this.offers,
      priceWrites,
    );
    this.priceReconciler = new VonHalskyPriceReconciler(
      connectionId,
      this.offers,
      commands,
      priceWrites,
    );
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

  listOfferEvents(input: OfferFeedInput): Promise<OfferFeedOutput> {
    return this.offerEvents.list(input);
  }

  async updateOfferQuantity(cmd: UpdateOfferQuantityCommand): Promise<void> {
    await this.stockWriter.writeOne(cmd.offerId, cmd.quantity);
  }

  updateOfferQuantitiesBatch(
    cmd: UpdateOfferQuantitiesBatchCommand,
  ): Promise<UpdateOfferQuantitiesBatchResult> {
    return this.stockWriter.writeMany(cmd);
  }

  /** Settles the pending stock writes, then the pending price writes, each up to `limit`. */
  async reconcilePendingQuantityAcks(limit: number): Promise<PendingQuantityAckReconcileResult> {
    const stock = await this.stockReconciler.reconcile(limit);
    const price = await this.priceReconciler.reconcile(limit);
    return {
      reconciled: stock.reconciled + price.reconciled,
      stillPending: stock.stillPending + price.stillPending,
    };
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

  async updateOfferFields(cmd: UpdateOfferFieldsCommand): Promise<UpdateOfferFieldsReport> {
    const { price, ...others } = cmd.fields;
    const unsupported = Object.entries(others)
      .filter(([, value]) => value !== undefined)
      .map(([field]) => field);
    if (unsupported.length > 0) {
      throw new VonHalskyOfferWriteRefusedException(
        'field_not_supported',
        `OpenLinker can change only the price of an InPost Von Halsky offer. ` +
          `Nothing was written. Not supported: ${unsupported.join(', ')}`,
      );
    }
    if (price === undefined) {
      return {};
    }
    return this.priceWriter.writeOne(cmd.externalOfferId, price);
  }

  updateOfferPricesBatch(cmd: UpdateOfferPricesBatchCommand): Promise<UpdateOfferPricesBatchResult> {
    return this.priceWriter.writeMany(cmd);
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
    if (offer === null) {
      throw new OfferNotFoundOnMarketplaceException(externalOfferId, this.connectionId);
    }
    return {
      ...mapVonHalskyOfferStatus(offer),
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
