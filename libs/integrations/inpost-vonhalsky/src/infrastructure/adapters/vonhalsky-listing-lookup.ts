/**
 * InPost Von Halsky Listing Lookup
 *
 * Answers "does this variant already have an offer?" before a create. After a
 * lost answer, the offer events come first, because they name an offer that the
 * list may not show yet. The whole list comes second.
 *
 * Any failure throws, so an unanswered look-up never leads to a second offer.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { VonHalskyListingAttempt } from '../../domain/entities/vonhalsky-listing-attempt.entity';
import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  readJsonInstant,
  readJsonObject,
  readJsonText,
} from '../../domain/policies/vonhalsky-json.policy';
import { mapVonHalskyRecords, readVonHalskyPageTotal } from '../../domain/policies/vonhalsky-page.policy';
import type { VonHalskyOffer } from '../../domain/types/vonhalsky-offer.types';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
} from '../http/vonhalsky-http-client.interface';
import type {
  VonHalskyOfferDirectory,
  VonHalskyOfferReference,
  VonHalskyOfferReferencePage,
} from './vonhalsky-offer-directory';
import { VONHALSKY_MAX_OFFER_PAGE, type VonHalskyOfferReader } from './vonhalsky-offer-reader';

const EVENT_PAGE = 1_000;
/** The clocks of OpenLinker and InPost can differ. */
const CLOCK_TOLERANCE_MS = 5 * 60_000;

export interface VonHalskyFoundOffers {
  readonly offers: readonly VonHalskyOffer[];
  /** Offers that InPost named, but that it does not show yet. */
  readonly hiddenOfferIds: readonly string[];
}

interface OfferEvent {
  readonly id: string;
  readonly offerId: string;
  readonly externalId: string | null;
  readonly occurredAt: string | null;
}

export class VonHalskyListingLookup {
  constructor(
    private readonly client: IVonHalskyHttpClient,
    private readonly organizationId: string,
    private readonly offers: VonHalskyOfferReader,
    private readonly directory: VonHalskyOfferDirectory,
  ) {}

  async find(externalId: string, attempt: VonHalskyListingAttempt | null): Promise<VonHalskyFoundOffers> {
    const ids = new Set<string>();
    if (attempt !== null && attempt.offerId !== null) {
      ids.add(attempt.offerId);
    } else if (attempt !== null) {
      (await this.findInEvents(externalId, attempt.attemptedAt)).forEach((id) => ids.add(id));
    }
    const listed = await this.directory.find(externalId, (offset) => this.readReferences(offset));
    listed.forEach((id) => ids.add(id));

    const offers: VonHalskyOffer[] = [];
    const hiddenOfferIds: string[] = [];
    for (const id of ids) {
      const offer = await this.offers.read(id);
      if (offer === null) {
        hiddenOfferIds.push(id);
      } else {
        offers.push(offer);
      }
    }
    return { offers, hiddenOfferIds };
  }

  /** Throws when a row has no id, because that offer could be the one of this variant. */
  private async readReferences(offset: number): Promise<VonHalskyOfferReferencePage> {
    const page = await this.client.get(vonHalskyOrganizationPath(this.organizationId, '/offers'), {
      limit: VONHALSKY_MAX_OFFER_PAGE,
      offset,
      sort: 'createdAt',
    });
    const { records, skipped } = mapVonHalskyRecords(page, toReference);
    if (skipped.length > 0) {
      throw new VonHalskyUnreadableAnswerException(`the offer list has ${skipped[0].reason}`);
    }
    return { references: records, total: readVonHalskyPageTotal(page) };
  }

  /** Newest first, back to the attempt. InPost keeps events for 72 hours. */
  private async findInEvents(externalId: string, since: Date): Promise<string[]> {
    const from = since.getTime() - CLOCK_TOLERANCE_MS;
    const found = new Set<string>();
    let untilId: string | undefined;
    for (;;) {
      const page = await this.client.get(
        vonHalskyOrganizationPath(this.organizationId, '/offers/events'),
        { limit: EVENT_PAGE, untilId },
      );
      const { records, skipped } = mapVonHalskyRecords(page, toOfferEvent);
      if (skipped.length > 0) {
        throw new VonHalskyUnreadableAnswerException(`an offer event cannot be read: ${skipped[0].reason}`);
      }
      records.filter((event) => event.externalId === externalId).forEach(({ offerId }) => found.add(offerId));
      const oldest = records.at(-1);
      const reachedAttempt =
        oldest?.occurredAt != null && new Date(oldest.occurredAt).getTime() < from;
      if (oldest === undefined || oldest.id === untilId || records.length < EVENT_PAGE || reachedAttempt) {
        return [...found];
      }
      untilId = oldest.id;
    }
  }
}

function toOfferEvent(row: unknown): OfferEvent {
  const event = readJsonObject(row);
  const offer = readJsonObject(event?.offer);
  const id = readJsonText(event?.id);
  const offerId = readJsonText(offer?.id);
  if (id === null || offerId === null) {
    throw new VonHalskyUnreadableAnswerException('it has no id');
  }
  return {
    id,
    offerId,
    externalId: readJsonText(offer?.externalId),
    occurredAt: readJsonInstant(event?.occurredAt),
  };
}

function toReference(row: unknown): VonHalskyOfferReference {
  const offer = readJsonObject(readJsonObject(row)?.offer);
  const id = readJsonText(offer?.id);
  if (id === null) {
    throw new VonHalskyUnreadableAnswerException('an offer without an id');
  }
  return { id, externalId: readJsonText(offer?.externalId) };
}
