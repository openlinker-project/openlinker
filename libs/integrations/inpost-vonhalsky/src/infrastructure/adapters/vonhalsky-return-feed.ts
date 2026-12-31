/**
 * InPost Von Halsky Return Feed
 *
 * `listReturnFeed` for core's return poll. InPost has no return event of its
 * own: `RETURN_CREATED` is an order event, and it carries only the order id.
 *
 * Each read:
 *   - reads the `RETURN_CREATED` events since the cursor, and then all returns
 *     of each order that they name;
 *   - every 15 minutes, also reads the whole list of returns that wait for a
 *     decision. This list is the backstop. It finds a return that the events
 *     missed while the return still waits for a decision.
 *
 * The full list also runs when the events cannot be read, when the cursor is
 * missing, cannot be read or is older than the 72 hours that InPost keeps
 * events, and when more events came than one read takes. A cursor like that is
 * not paged through: the feed starts from the newest event.
 *
 * Each item has the return id as its key, so a return found by both reads is
 * synced once.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { ReturnFeedInput, ReturnFeedItem, ReturnFeedOutput } from '@openlinker/core/returns';
import { Logger } from '@openlinker/shared/logging';

import {
  advanceVonHalskyEventPosition,
  isVonHalskyEventPositionExpired,
  refreshIdleVonHalskyEventPosition,
  takeVonHalskyEvents,
} from '../../domain/policies/vonhalsky-event-feed.policy';
import {
  formatVonHalskyReturnFeedCursor,
  isVonHalskyReturnListDue,
  readVonHalskyReturnFeedCursor,
} from '../../domain/policies/vonhalsky-return-feed.policy';
import type { VonHalskyEventPosition } from '../../domain/types/vonhalsky-event.types';
import type { VonHalskyEventReader, VonHalskyNewEvents } from './vonhalsky-event-reader';
import type { VonHalskyReturnReader } from './vonhalsky-return-reader';

/** The only order event that this feed asks for. */
export const VONHALSKY_RETURN_CREATED_EVENT = 'RETURN_CREATED';

/** 1 000 events. A store with more returns between two reads leaves the oldest ones to the full list. */
const MAX_EVENT_PAGES = 10;

interface EventRead {
  readonly position: VonHalskyEventPosition;
  /** False when some returns of the events were not read. */
  readonly complete: boolean;
  readonly items: readonly ReturnFeedItem[];
}

export class VonHalskyReturnFeed {
  private readonly logger = new Logger(VonHalskyReturnFeed.name);

  constructor(
    private readonly connectionId: string,
    private readonly events: VonHalskyEventReader,
    private readonly returns: VonHalskyReturnReader,
    private readonly now: () => Date = (): Date => new Date(),
  ) {}

  async list(input: ReturnFeedInput): Promise<ReturnFeedOutput> {
    const now = this.now();
    const saved = readVonHalskyReturnFeedCursor(input.fromCursor);

    let read: EventRead;
    if (saved === null) {
      if (input.fromCursor != null && input.fromCursor.trim().length > 0) {
        this.logger.warn(
          `The saved InPost Von Halsky return position "${input.fromCursor}" cannot be read. ` +
            `Reading starts from the newest return event, and the full list of returns runs now ` +
            `[connectionId=${this.connectionId}]`,
        );
      }
      read = await this.startFromNewest(now);
    } else if (isVonHalskyEventPositionExpired(saved.position, now)) {
      this.logger.warn(
        `The InPost Von Halsky return event position is from ${saved.position.at}, older than the ` +
          `72 hours that InPost keeps events. Reading starts from the newest event, and the full ` +
          `list of returns runs now [connectionId=${this.connectionId}]`,
      );
      read = await this.startFromNewest(now);
    } else {
      read = await this.readEvents(saved.position, Math.max(Math.trunc(input.limit), 1), now);
    }

    const items = new Map(read.items.map((item) => [item.externalReturnId, item]));
    const listNow = !read.complete || saved === null || isVonHalskyReturnListDue(saved.listedAt, now);
    if (listNow) {
      for (const item of await this.returns.listWaiting()) {
        items.set(item.externalReturnId, item);
      }
    }
    const listedAt = listNow || saved === null ? now.toISOString() : saved.listedAt;
    return {
      items: [...items.values()],
      nextCursor: formatVonHalskyReturnFeedCursor({ position: read.position, listedAt }),
    };
  }

  /** Read before the full list, so that a return created during the list has a newer event. */
  private async startFromNewest(now: Date): Promise<EventRead> {
    const newest = await this.events.readNewest();
    const position =
      newest === null
        ? { at: now.toISOString(), eventId: null }
        : advanceVonHalskyEventPosition(null, newest, now);
    return { position, complete: false, items: [] };
  }

  private async readEvents(
    position: VonHalskyEventPosition,
    maxOrders: number,
    now: Date,
  ): Promise<EventRead> {
    let read: VonHalskyNewEvents;
    try {
      read = await this.events.readSince(position, MAX_EVENT_PAGES);
    } catch (error) {
      this.logger.warn(
        `The InPost Von Halsky return events cannot be read, so the full list of returns runs ` +
          `now [connectionId=${this.connectionId}]: ${(error as Error).message}`,
      );
      return { position, complete: false, items: [] };
    }
    if (!read.complete) {
      this.logger.warn(
        `More InPost Von Halsky return events came since ${position.at} than one read takes. ` +
          `The ${read.events.length} newest are read, and the full list of returns runs now ` +
          `[connectionId=${this.connectionId}]`,
      );
    }
    if (read.events.length === 0) {
      return {
        position: refreshIdleVonHalskyEventPosition(position, now),
        complete: read.complete,
        items: [],
      };
    }

    const { latest, last } = takeVonHalskyEvents(read.events, maxOrders);
    let complete = read.complete;
    const items: ReturnFeedItem[] = [];
    for (const orderId of latest.keys()) {
      try {
        items.push(...(await this.returns.listForOrder(orderId)));
      } catch (error) {
        complete = false;
        this.logger.warn(
          `The returns of the InPost Von Halsky order ${orderId} cannot be read, so the full list ` +
            `of returns runs now [connectionId=${this.connectionId}]: ${(error as Error).message}`,
        );
      }
    }
    return {
      position: last === null ? position : advanceVonHalskyEventPosition(position, last, now),
      complete,
      items,
    };
  }
}
