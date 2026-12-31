/**
 * InPost Von Halsky Offer Event Feed
 *
 * `listOfferEvents` for core's offer sync. It links an offer that was created
 * or changed since the last read, so that the offer does not wait for the
 * full scan.
 *
 * Every offer that an event names is read, because an event carries only the
 * offer id and its `externalId`. An offer that InPost does not show yet (for
 * about 2 minutes after a create) is linked by the `externalId` of its event,
 * unless its newest event closed or rejected it.
 *
 * A cursor older than 72 hours is not paged through: InPost can have dropped
 * the events after it. The feed starts from the newest event and leaves the
 * rest to the full scan. A first read does the same.
 *
 * Core links offers only. The status, price and stock that OpenLinker shows
 * come from the status sync.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { OfferFeedInput, OfferFeedItem, OfferFeedOutput } from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

import {
  advanceVonHalskyEventPosition,
  formatVonHalskyEventCursor,
  isVonHalskyEventPositionExpired,
  readVonHalskyEventCursor,
  refreshIdleVonHalskyEventPosition,
  takeVonHalskyEvents,
} from '../../domain/policies/vonhalsky-event-feed.policy';
import {
  VonHalskyUnlinkableOfferEventTypeValues,
  type VonHalskyEvent,
} from '../../domain/types/vonhalsky-event.types';
import { isLinkableVonHalskyOffer, toVonHalskyOfferFeedItem } from '../mappers/vonhalsky-offer.mapper';
import type { VonHalskyEventReader } from './vonhalsky-event-reader';
import type { VonHalskyOfferReader } from './vonhalsky-offer-reader';

/** 1 000 events. A store with more changes between two reads leaves the oldest ones to the full scan. */
const MAX_EVENT_PAGES = 10;

const UNLINKABLE_EVENT_TYPES: ReadonlySet<string> = new Set(VonHalskyUnlinkableOfferEventTypeValues);

export class VonHalskyOfferEventFeed {
  private readonly logger = new Logger(VonHalskyOfferEventFeed.name);

  constructor(
    private readonly connectionId: string,
    private readonly events: VonHalskyEventReader,
    private readonly offers: VonHalskyOfferReader,
    private readonly now: () => Date = (): Date => new Date(),
  ) {}

  async list(input: OfferFeedInput): Promise<OfferFeedOutput> {
    const now = this.now();
    const position = readVonHalskyEventCursor(input.cursor);
    if (position === null) {
      if (input.cursor != null && input.cursor.trim().length > 0) {
        this.logger.warn(
          `The saved InPost Von Halsky offer event position "${input.cursor}" cannot be read. ` +
            `Reading starts from the newest event, and the full scan finds the offers before it ` +
            `[connectionId=${this.connectionId}]`,
        );
      }
      return this.startFromNewest(now);
    }
    if (isVonHalskyEventPositionExpired(position, now)) {
      this.logger.warn(
        `The InPost Von Halsky offer event position is from ${position.at}, older than the 72 hours ` +
          `that InPost keeps events. Reading starts from the newest event, and the full scan finds ` +
          `the offers that changed before it [connectionId=${this.connectionId}]`,
      );
      return this.startFromNewest(now);
    }

    const { events, complete } = await this.events.readSince(position, MAX_EVENT_PAGES);
    if (!complete) {
      this.logger.warn(
        `More InPost Von Halsky offer events came since ${position.at} than one read takes. ` +
          `The ${events.length} newest are read, and the full scan finds the offers of the older ` +
          `ones [connectionId=${this.connectionId}]`,
      );
    }
    if (events.length === 0) {
      return {
        items: [],
        nextCursor: formatVonHalskyEventCursor(refreshIdleVonHalskyEventPosition(position, now)),
      };
    }

    const { latest, last } = takeVonHalskyEvents(events, Math.max(Math.trunc(input.limit), 1));
    const items = await this.toFeedItems(latest);
    return {
      items,
      nextCursor:
        last === null
          ? formatVonHalskyEventCursor(position)
          : formatVonHalskyEventCursor(advanceVonHalskyEventPosition(position, last, now)),
    };
  }

  private async startFromNewest(now: Date): Promise<OfferFeedOutput> {
    const newest = await this.events.readNewest();
    const position =
      newest === null
        ? { at: now.toISOString(), eventId: null }
        : advanceVonHalskyEventPosition(null, newest, now);
    return { items: [], nextCursor: formatVonHalskyEventCursor(position) };
  }

  private async toFeedItems(latest: ReadonlyMap<string, VonHalskyEvent>): Promise<OfferFeedItem[]> {
    const { found, unreadable } = await this.offers.readMany([...latest.keys()]);
    const items: OfferFeedItem[] = [];
    for (const [offerId, event] of latest) {
      const offer = found.get(offerId);
      if (offer) {
        if (isLinkableVonHalskyOffer(offer)) {
          items.push(toVonHalskyOfferFeedItem(offer));
        }
        continue;
      }
      const error = unreadable.get(offerId);
      if (error !== undefined) {
        this.logger.warn(
          `The InPost Von Halsky offer ${offerId} of an event cannot be read, so its event is used ` +
            `[connectionId=${this.connectionId}]: ${error.message}`,
        );
      }
      if (!UNLINKABLE_EVENT_TYPES.has(event.type) && event.subjectExternalId !== null) {
        items.push({ offerId, externalRef: event.subjectExternalId });
      }
    }
    return items;
  }
}
