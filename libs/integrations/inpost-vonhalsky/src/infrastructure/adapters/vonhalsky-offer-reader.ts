/**
 * InPost Von Halsky Offer Reader
 *
 * Reads offers by id in as few calls as it can. The offer list has no filter by
 * id, but one page returns 30 full offers. So many ids are read from the list
 * when that costs fewer calls, and one by one otherwise. An offer that InPost
 * refuses to show does not stop the others.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import { VonHalskyApiException } from '../../domain/exceptions/vonhalsky-api.exception';
import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  mapVonHalskyRecords,
  readVonHalskyPageTotal,
  type VonHalskyRecords,
} from '../../domain/policies/vonhalsky-page.policy';
import type { VonHalskyOffer } from '../../domain/types/vonhalsky-offer.types';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
  type VonHalskyReadOptions,
} from '../http/vonhalsky-http-client.interface';
import { readVonHalskyOffer } from '../mappers/vonhalsky-offer.mapper';

/** InPost answers 400 above this page size. */
export const VONHALSKY_MAX_OFFER_PAGE = 30;

export interface VonHalskyOfferPage extends VonHalskyRecords<VonHalskyOffer> {
  /** Null when InPost sent no usable total. */
  readonly total: number | null;
}

export interface VonHalskyOfferLookup {
  /** Null for an offer that InPost does not have. */
  readonly found: ReadonlyMap<string, VonHalskyOffer | null>;
  /** Offers whose own read failed, with the error. */
  readonly unreadable: ReadonlyMap<string, Error>;
}

/** The fault is in this one offer or its id, so the next offer can still be read. */
function isFaultOfOneOffer(error: unknown): error is Error {
  return (
    error instanceof VonHalskyUnreadableAnswerException ||
    (error instanceof VonHalskyApiException && [400, 409, 422].includes(error.statusCode))
  );
}

export class VonHalskyOfferReader {
  constructor(
    private readonly client: IVonHalskyHttpClient,
    private readonly organizationId: string,
  ) {}

  offerPath(offerId: string): string {
    return vonHalskyOrganizationPath(this.organizationId, `/offers/${encodeURIComponent(offerId)}`);
  }

  /** Null when InPost has no such offer. */
  async read(offerId: string, options?: VonHalskyReadOptions): Promise<VonHalskyOffer | null> {
    try {
      return readVonHalskyOffer(await this.client.get(this.offerPath(offerId), undefined, options));
    } catch (error) {
      if (error instanceof VonHalskyApiException && error.statusCode === 404) {
        return null;
      }
      throw error;
    }
  }

  /**
   * One page of offers of every status, oldest first. InPost never deletes an
   * offer, so this order only grows at its end and an offset stays valid.
   */
  async readPage(offset: number, limit: number = VONHALSKY_MAX_OFFER_PAGE): Promise<VonHalskyOfferPage> {
    const page = await this.client.get(vonHalskyOrganizationPath(this.organizationId, '/offers'), {
      limit,
      offset,
      sort: 'createdAt',
    });
    return { ...mapVonHalskyRecords(page, readVonHalskyOffer), total: readVonHalskyPageTotal(page) };
  }

  /**
   * Answers for every id of `offerIds`, in `found` or in `unreadable`. An id that
   * the list did not show is always read by itself, because a page can hold a
   * row that the plugin cannot read.
   */
  async readMany(offerIds: readonly string[]): Promise<VonHalskyOfferLookup> {
    const missing = new Set(offerIds);
    const found = new Map<string, VonHalskyOffer | null>();
    const unreadable = new Map<string, Error>();
    if (missing.size > 1) {
      let offset = 0;
      let pagesLeft = 1;
      while (pagesLeft > 0 && missing.size >= pagesLeft) {
        const { records, skipped, total } = await this.readPage(offset);
        for (const offer of records) {
          if (missing.delete(offer.id)) {
            found.set(offer.id, offer);
          }
        }
        const rows = records.length + skipped.length;
        offset += rows;
        pagesLeft = rows === 0 || total === null ? 0 : Math.ceil((total - offset) / VONHALSKY_MAX_OFFER_PAGE);
      }
    }
    for (const offerId of missing) {
      try {
        found.set(offerId, await this.read(offerId));
      } catch (error) {
        if (!isFaultOfOneOffer(error)) {
          throw error;
        }
        unreadable.set(offerId, error);
      }
    }
    return { found, unreadable };
  }

  /** The whole list, or null when it has more than `maxPages` pages. */
  async readAll(maxPages: number): Promise<Map<string, VonHalskyOffer> | null> {
    const offers = new Map<string, VonHalskyOffer>();
    let offset = 0;
    for (;;) {
      const { records, skipped, total } = await this.readPage(offset);
      if (total === null || total > maxPages * VONHALSKY_MAX_OFFER_PAGE) {
        return null;
      }
      records.forEach((offer) => offers.set(offer.id, offer));
      const rows = records.length + skipped.length;
      offset += rows;
      if (rows === 0 || offset >= total) {
        return offers;
      }
    }
  }
}
