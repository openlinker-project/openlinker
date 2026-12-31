/**
 * InPost Von Halsky Event Reader
 *
 * Reads an InPost event stream from the newest event back to a position. The
 * stream lists the newest event first, and `untilId` asks for the events
 * before one event.
 *
 * The specification allows 1 000 events per page. The InPost plugin for
 * WooCommerce asks for 100, so this reader does too.
 *
 * A row that cannot be read is logged and left out: the feed is only a faster
 * way in, and the full scan still finds what it names.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import { Logger } from '@openlinker/shared/logging';

import { isVonHalskyEventTaken } from '../../domain/policies/vonhalsky-event-feed.policy';
import { mapVonHalskyRecords, type VonHalskyRecords } from '../../domain/policies/vonhalsky-page.policy';
import type { VonHalskyEvent, VonHalskyEventPosition } from '../../domain/types/vonhalsky-event.types';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
  type VonHalskyQuery,
} from '../http/vonhalsky-http-client.interface';

export const VONHALSKY_EVENT_PAGE = 100;

export interface VonHalskyEventStream {
  /** For example `/offers/events`. */
  readonly path: string;
  /** For the log, for example `offer`. */
  readonly name: string;
  readonly read: (row: unknown) => VonHalskyEvent;
  /** Sent with every page, for example `{ eventType: 'RETURN_CREATED' }`. */
  readonly query?: VonHalskyQuery;
}

export interface VonHalskyNewEvents {
  /** Newest first. Each one is newer than the position. */
  readonly events: readonly VonHalskyEvent[];
  /** False when the read stopped before the position, so older new events were not read. */
  readonly complete: boolean;
}

export class VonHalskyEventReader {
  private readonly logger = new Logger(VonHalskyEventReader.name);

  constructor(
    private readonly client: IVonHalskyHttpClient,
    private readonly organizationId: string,
    private readonly connectionId: string,
    private readonly stream: VonHalskyEventStream,
  ) {}

  /** The newest readable event, or null when the stream has none. */
  async readNewest(): Promise<VonHalskyEvent | null> {
    const { records } = await this.readPage(1, undefined);
    return records[0] ?? null;
  }

  async readSince(position: VonHalskyEventPosition, maxPages: number): Promise<VonHalskyNewEvents> {
    const events: VonHalskyEvent[] = [];
    let untilId: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const { records, skipped } = await this.readPage(VONHALSKY_EVENT_PAGE, untilId);
      for (const event of records) {
        if (isVonHalskyEventTaken(event, position)) {
          return { events, complete: true };
        }
        events.push(event);
      }
      const rows = records.length + skipped.length;
      // The stream keeps 72 hours, and a position that old is never paged to.
      // So its end means that every newer event was read.
      if (rows < VONHALSKY_EVENT_PAGE) {
        return { events, complete: true };
      }
      const oldestId = skipped.find(({ index }) => index === rows - 1)?.id ?? records.at(-1)?.id ?? null;
      if (oldestId === null || oldestId === untilId) {
        return { events, complete: false };
      }
      untilId = oldestId;
    }
    return { events, complete: false };
  }

  private async readPage(
    limit: number,
    untilId: string | undefined,
  ): Promise<VonHalskyRecords<VonHalskyEvent>> {
    const page = await this.client.get(
      vonHalskyOrganizationPath(this.organizationId, this.stream.path),
      { ...this.stream.query, limit, untilId },
    );
    const records = mapVonHalskyRecords(page, this.stream.read);
    for (const row of records.skipped) {
      this.logger.warn(
        `Skipped an unreadable InPost Von Halsky ${this.stream.name} event ` +
          `[connectionId=${this.connectionId}, eventId=${row.id ?? 'unknown'}]: ${row.reason}`,
      );
    }
    return records;
  }
}
