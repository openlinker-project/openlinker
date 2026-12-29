/**
 * InPost Von Halsky Offer Manager Adapter
 *
 * Lists the seller's offers so that core can link them to variants, and writes
 * the stock of one offer.
 *
 * Listing: the walk reads offers of every status, oldest first, and drops the
 * ones that cannot be linked. InPost never deletes an offer, so this order only
 * grows at its end and an offset stays valid during a scan. A status filter in
 * the request would let an offer leave the list during a scan, and the next
 * page would then skip another one.
 *
 * Stock: `PATCH /offers/{offerId}` answers at once, and its 200 is the
 * confirmation. InPost refuses a quantity without a unit, so the offer is read
 * first and its own unit is sent back. The quantity is absolute, so the write
 * is safe to repeat.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 * @implements {OfferManagerPort}
 */
import type {
  OfferFeedInput,
  OfferFeedOutput,
  OfferLister,
  OfferManagerPort,
  UpdateOfferQuantityCommand,
} from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  formatVonHalskyOfferScanCursor,
  readVonHalskyOfferScanCursor,
} from '../../domain/policies/vonhalsky-offer-scan-cursor.policy';
import { mapVonHalskyRecords, readVonHalskyPageTotal } from '../../domain/policies/vonhalsky-page.policy';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
} from '../http/vonhalsky-http-client.interface';
import {
  isLinkableVonHalskyOffer,
  readVonHalskyOffer,
  toVonHalskyOfferFeedItem,
} from '../mappers/vonhalsky-offer.mapper';

/** InPost answers 400 above this page size. */
export const VONHALSKY_MAX_OFFER_PAGE = 30;

export class VonHalskyOfferManagerAdapter implements OfferManagerPort, OfferLister {
  private readonly logger = new Logger(VonHalskyOfferManagerAdapter.name);

  constructor(
    private readonly connectionId: string,
    private readonly organizationId: string,
    private readonly client: IVonHalskyHttpClient,
  ) {}

  async listOffers(input: OfferFeedInput): Promise<OfferFeedOutput> {
    const { scanId, offset } = readVonHalskyOfferScanCursor(input.cursor, Date.now());
    const limit = Math.min(Math.max(input.limit, 1), VONHALSKY_MAX_OFFER_PAGE);
    const page = await this.client.get(vonHalskyOrganizationPath(this.organizationId, '/offers'), {
      limit,
      offset,
      sort: 'createdAt',
    });

    const { records, skipped } = mapVonHalskyRecords(page, readVonHalskyOffer);
    for (const row of skipped) {
      this.logger.warn(
        `Skipped an unreadable offer in the InPost Von Halsky list ` +
          `[connectionId=${this.connectionId}, offset=${offset + row.index}]: ${row.reason}`,
      );
    }

    const rows = records.length + skipped.length;
    const total = readVonHalskyPageTotal(page);
    const nextOffset = offset + rows;
    const hasMore = rows > 0 && (total === null ? rows >= limit : nextOffset < total);
    return {
      items: records.filter(isLinkableVonHalskyOffer).map(toVonHalskyOfferFeedItem),
      nextCursor: hasMore ? formatVonHalskyOfferScanCursor({ scanId, offset: nextOffset }) : null,
    };
  }

  async updateOfferQuantity(cmd: UpdateOfferQuantityCommand): Promise<void> {
    const path = vonHalskyOrganizationPath(
      this.organizationId,
      `/offers/${encodeURIComponent(cmd.offerId)}`,
    );
    const { stockUnit } = readVonHalskyOffer(await this.client.get(path));
    if (stockUnit === null) {
      throw new VonHalskyUnreadableAnswerException(`the offer ${cmd.offerId} has no stock unit`);
    }
    await this.client.patch(
      path,
      { stock: { quantity: cmd.quantity, unit: stockUnit } },
      { mergePatch: true, idempotent: true },
    );
  }
}
