/**
 * PrestaShop Order Source Adapter
 *
 * Implements `OrderSourcePort` for PrestaShop WebService API. Provides
 * incremental order-feed ingestion (via a `(date_upd, id)` keyset cursor, #2605)
 * and full-order hydration into the neutral `IncomingOrder` shape. Enables
 * PrestaShop as an order source alongside marketplace sources (Allegro).
 *
 * **`date_upd` sort/filter fallback (#2877).** Some shops refuse `date_upd` as
 * a sort/filter field on the `orders` webservice resource - PrestaShop error
 * code 38, "Unable to filter by this field.", naming a shop-specific allowed
 * field list that omits it (verified live on 9.0.2). `listOrderFeed` detects
 * that refusal, remembers it per connection (`PrestashopOrderFeedCapabilityCache`)
 * and falls back to an id-ordered read (`id > lastOrderId`, sort `id_ASC`) for
 * every later poll on the same connection. That fallback trades away part of
 * the #2605 guarantee below: it reliably surfaces every NEW order, but an
 * UPDATE to an order whose id has already been read is not re-observed by
 * this poll, because nothing asks the shop to re-sort by `date_upd` any more.
 * The webhook path (#904) is unaffected by this and remains the primary,
 * low-latency route an update reaches OpenLinker through; poll is only ever
 * the reconciliation backstop, and on an affected shop that backstop is now
 * narrower (new orders only) rather than absent (every poll dead-lettering).
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters
 * @implements {OrderSourcePort}
 */
import type {
  BuyerMessageSender,
  BuyerThreadReader,
  RefundSourceReader,
  SourceRefundObservation,
} from '@openlinker/core/orders';
import type {
  BuyerReplyCommand,
  BuyerReplyLimits,
  BuyerReplyResult,
  BuyerThreadContents,
  BuyerThreadFeedInput,
  BuyerThreadFeedOutput,
  BuyerThreadRef,
} from '@openlinker/core/buyer-messages';
import { PrestashopBuyerMessaging } from './prestashop-buyer-messaging';
import type {
  OrderSourcePort,
  PlatformPaymentMethodClassifier,
  OrderFeedInput,
  OrderFeedOutput,
  OrderFeedItem,
  OrderFeedEventType,
  IncomingOrder,
  IncomingOrderItem,
  IncomingOrderAddress,
  OrderPickupPoint,
  OrderFeedBootstrap,
  OrderFeedDateBootstrap,
  OrderWindowReader,
  OrderWindowInput,
  OrderWindowPage,
  PaymentMethod,
  ReturnSourceReader,
} from '@openlinker/core/orders';
import type { IncomingReturn, ReturnFeedInput, ReturnFeedOutput } from '@openlinker/core/returns';
import type { IPrestashopOpenLinkerModuleClient } from '../http/prestashop-openlinker-module.client.interface';
import {
  mapPrestashopReturn,
  PRESTASHOP_TERMINAL_RETURN_STATUSES,
} from '../mappers/prestashop-return.mapper';
import {
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  readPaymentMethodMap,
  readSourceBuyerNote,
  decodeHtmlNoteText,
  readSourceBuyerTaxId,
  resolveSourcePaymentMethod,
  toCodToCollect,
  OrderSyncStartUnavailableError,
} from '@openlinker/core/orders';
import type { PrestashopConnectionConfig } from '../../domain/types/prestashop-config.types';
import type {
  PrestashopAddress,
  PrestashopCustomer,
} from '../provisioners/prestashop-provisioner.types';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';
import type { IPrestashopWebserviceClient } from '../http/prestashop-webservice.client.interface';
import type {
  IPrestashopOrderMapper,
  PrestashopOrder,
  PrestashopOrderRow,
} from '../mappers/prestashop.mapper.interface';
import {
  classifyPrestashopPaymentModule,
  readPrestashopPaymentLabel,
  readPrestashopPaymentModule,
  withCashOnDeliveryPaymentStatus,
} from '../mappers/prestashop-payment-method';
import { PrestashopOrderStateCatalog } from '../provisioners/prestashop-order-state.catalog';
import type { PrestashopOrderStateSnapshot } from '../provisioners/prestashop-order-state.catalog';
import type { PrestashopOrderCurrencyResolver } from '../provisioners/prestashop-order-currency.resolver';
import { PrestashopOrderFeedCapabilityCache } from '../provisioners/prestashop-order-feed-capability.cache';
import {
  PrestashopApiException,
  PrestashopAuthenticationException,
  PrestashopPermissionDeniedException,
  PrestashopResourceNotFoundException,
} from '@openlinker/integrations-prestashop';
import { minorUnitExponentFor } from '@openlinker/core/sales-documents';
import { readAllPrestashopResourcePages } from '../http/prestashop-paged-read';
import {
  toPrestashopRefundObservations,
  type PrestashopOrderSlip,
} from '../mappers/prestashop-order-slip.mapper';
import { sourceRowIdOfLineId, type PrestashopGiftCartRule } from '../mappers/prestashop-gift-split';
import type { PrestashopOrderFeedCursor } from '../../domain/types/prestashop-order-feed-cursor.types';
import {
  formatOrderFeedCursor,
  isAheadOf,
  isAlreadyConsumed,
  normalizeWallClock,
  parseOrderFeedCursor,
  shiftWallClockSeconds,
} from '../../domain/types/prestashop-order-feed-cursor.types';
import type { PrestashopSort } from '../http/prestashop-query.builder';
import { Logger } from '@openlinker/shared/logging';

/**
 * PrestaShop Order Source Adapter
 *
 * Read-only adapter for fetching PrestaShop orders.
 *
 * Cursor format: a keyset over `(date_upd, id_order)`, serialized as
 * `YYYY-MM-DD HH:MM:SS|<id>` - see `prestashop-order-feed-cursor.types.ts` for
 * why the id is part of the read position and why the timestamp is never
 * interpreted. `null` input means "start from the beginning".
 */
export class PrestashopOrderSourceAdapter
  implements
    OrderSourcePort,
    RefundSourceReader,
    OrderFeedBootstrap,
    OrderFeedDateBootstrap,
    OrderWindowReader,
    PlatformPaymentMethodClassifier,
    ReturnSourceReader,
    BuyerThreadReader,
    BuyerMessageSender
{
  private readonly logger = new Logger(PrestashopOrderSourceAdapter.name);

  /**
   * The shop's own order-state catalogue (#2607). Built here rather than
   * injected so the adapter's construction sites stay unchanged; it needs
   * nothing this adapter does not already hold.
   */
  private readonly orderStates: PrestashopOrderStateCatalog;

  constructor(
    private readonly httpClient: IPrestashopWebserviceClient,
    private readonly orderMapper: IPrestashopOrderMapper,
    private readonly connection: Connection,
    /**
     * Supplies `totals.currency`, which the mapper cannot (#2277) - resolving
     * an order's denomination is a WebService read and `mapOrder` is
     * synchronous by contract.
     */
    private readonly orderCurrencyResolver: PrestashopOrderCurrencyResolver,
    /**
     * Remembers, per connection, whether this shop refuses `date_upd` as an
     * `orders` sort/filter field (#2877). Defaulted rather than made a
     * required positional parameter so every existing construction site -
     * this adapter is built directly in tests, not only through the factory -
     * keeps working; the factory supplies its own process-singleton instance
     * so the answer actually survives across the adapters it builds.
     */
    private readonly orderFeedCapabilityCache: PrestashopOrderFeedCapabilityCache = new PrestashopOrderFeedCapabilityCache(),
    /**
     * Reads merchandise returns through the OpenLinker module (#4624). Absent
     * when the host cannot sign module requests; returns then read as none.
     */
    private readonly moduleClient: IPrestashopOpenLinkerModuleClient | null = null
  ) {
    this.orderStates = new PrestashopOrderStateCatalog(httpClient, connection.id);
    this.buyerMessaging = new PrestashopBuyerMessaging(connection.id, httpClient, moduleClient);
  }

  private readonly buyerMessaging: PrestashopBuyerMessaging;

  // ---- Buyer messages (#3608): delegated to PrestashopBuyerMessaging ----

  listBuyerThreads(input: BuyerThreadFeedInput): Promise<BuyerThreadFeedOutput> {
    return this.buyerMessaging.listBuyerThreads(input);
  }

  getBuyerThread(ref: BuyerThreadRef): Promise<BuyerThreadContents> {
    return this.buyerMessaging.getBuyerThread(ref);
  }

  markBuyerThreadRead(ref: BuyerThreadRef): Promise<void> {
    return this.buyerMessaging.markBuyerThreadRead(ref);
  }

  buyerReplyLimits(): BuyerReplyLimits {
    return this.buyerMessaging.buyerReplyLimits();
  }

  replyToBuyer(command: BuyerReplyCommand): Promise<BuyerReplyResult> {
    return this.buyerMessaging.replyToBuyer(command);
  }

  /**
   * Reads issued in one poll before giving up on draining a single second.
   *
   * A poll normally reads once. More is needed only when everything read was
   * already consumed - which happens when more orders than the page holds share
   * one `date_upd` second. Bounded so a pathological shop costs a fixed number
   * of requests per poll rather than an unbounded scan.
   */
  private static readonly MAX_FEED_PAGES_PER_POLL = 20;

  async listOrderFeed(input: OrderFeedInput): Promise<OrderFeedOutput> {
    this.logger.debug(
      `Listing PrestaShop order feed (connection: ${this.connection.id}, fromCursor: ${input.fromCursor ?? 'none'}, limit: ${input.limit})`
    );

    const fromCursor = parseOrderFeedCursor(input.fromCursor);
    if (fromCursor === null && (input.fromCursor ?? '').trim() !== '') {
      // Reading from the beginning after a 'new orders only' seed would import the
      // whole history without a word, and starting from now would skip orders in
      // between. A stored cursor that cannot be read is a defect to surface, not
      // one to paper over; an empty or null cursor still means 'from the beginning'.
      throw new RangeError(
        `Unreadable PrestaShop order-feed cursor "${input.fromCursor}" (connection: ${this.connection.id})`
      );
    }

    // Read before the first page, because every row's event type depends on
    // what its state MEANS. A failure here fails the poll rather than letting
    // a cancellation read as an ordinary update, which would resurrect the
    // order downstream (see `resolveFeedEventType`).
    const orderStates = await this.orderStates.load();

    const pageSize = input.limit > 0 ? input.limit : 1;

    let items: OrderFeedItem[];
    let cursor: PrestashopOrderFeedCursor | null;
    let rowsRead: number;

    if (this.orderFeedCapabilityCache.isDateUpdSortKnownUnsupported(this.connection.id)) {
      ({ items, cursor, rowsRead } = await this.fetchByIdOnly(pageSize, fromCursor, orderStates));
    } else {
      try {
        ({ items, cursor, rowsRead } = await this.fetchByDateUpdKeyset(
          pageSize,
          fromCursor,
          orderStates
        ));
      } catch (error) {
        if (!this.isDateUpdSortUnsupportedError(error)) {
          throw error;
        }
        this.orderFeedCapabilityCache.markDateUpdSortUnsupported(this.connection.id);
        this.logger.warn(
          `PrestaShop connection ${this.connection.id} refuses \`date_upd\` as a sort/filter ` +
            `field on the orders webservice resource (code 38, #2877). Falling back to an ` +
            `id-ordered read for every later poll on this connection: NEW orders are still ` +
            `reliably surfaced, but an UPDATE to an order whose id has already been read will ` +
            `NOT be re-observed by this poll any more. The webhook path (#904) is unaffected and ` +
            `remains the primary, low-latency way an update reaches OpenLinker on this shop.`
        );
        ({ items, cursor, rowsRead } = await this.fetchByIdOnly(pageSize, fromCursor, orderStates));
      }
    }

    // The cursor is emitted even when every row was filtered out by
    // `eventTypes`, so a page of non-matching events cannot be re-read for ever.
    // It is never emitted BEHIND the input, so an empty page leaves the read
    // position exactly where it was rather than rewinding it.
    const nextCursor = cursor === null ? null : formatOrderFeedCursor(cursor);

    const filtered = input.eventTypes
      ? items.filter((i) => input.eventTypes!.includes(i.eventType))
      : items;

    this.logger.debug(
      `PrestaShop order feed read ${rowsRead} row(s), emitted ${filtered.length} item(s), ` +
        `nextCursor=${nextCursor ?? 'none'} (connection: ${this.connection.id})`
    );

    // The caller's cursor is re-serialized rather than echoed (#2605 review).
    // The echo was reachable only for a cursor that could not be parsed - a
    // parsed one already round-trips through `cursor` - and echoing that back
    // poll after poll both emits a shape core cannot compare against the keyset
    // form, which switches its monotonicity guard off, and leaves the unreadable
    // value in place for ever. `null` is the honest answer: this poll read from
    // the beginning, and it says so.
    const echoedCursor = fromCursor === null ? null : formatOrderFeedCursor(fromCursor);

    return { items: filtered, nextCursor: nextCursor ?? echoedCursor };
  }

  /**
   * Cursor of the shop's newest order, so a fresh connection starts from "now"
   * (#4228). Mirrors the poll's own two read modes: `date_upd` sort, falling
   * back to `id` on a shop that refuses it. The row's `id` rides in the cursor
   * so the same value stays valid if the connection later flips read mode.
   *
   * @throws when the read fails or the newest row is unreadable - core retries
   * the poll rather than importing history.
   */
  async headCursor(): Promise<string | null> {
    let rows: PrestashopOrder[];
    if (this.orderFeedCapabilityCache.isDateUpdSortKnownUnsupported(this.connection.id)) {
      rows = await this.readNewestOrderRow(['id_DESC']);
    } else {
      try {
        rows = await this.readNewestOrderRow(['date_upd_DESC', 'id_DESC']);
      } catch (error) {
        if (!this.isDateUpdSortUnsupportedError(error)) {
          throw error;
        }
        this.orderFeedCapabilityCache.markDateUpdSortUnsupported(this.connection.id);
        rows = await this.readNewestOrderRow(['id_DESC']);
      }
    }

    const row = rows[0];
    if (!row) {
      return null;
    }

    const orderId = Number.parseInt(String(row.id), 10);
    const updatedAt = normalizeWallClock(row.date_upd);
    if (!Number.isFinite(orderId) || updatedAt === null) {
      throw new Error(
        `Cannot seed the order cursor: newest PrestaShop order ${String(row.id)} has an unreadable id/date_upd (connection: ${this.connection.id})`
      );
    }

    // Exactly at the newest order, with no lookback. The cursor is the pair
    // (date_upd, id), so an order written in the same second but with a higher id
    // is still read; a lookback would instead re-import the orders that sit just
    // before the newest one - the very history "new orders only" must leave behind.
    return formatOrderFeedCursor({ updatedAt, lastOrderId: orderId });
  }

  /**
   * Read the orders PLACED inside a day window, one id-keyset page at a time
   * (#4228). It never touches the live feed cursor: the walk position is the
   * last order id read (`id:<n>`), so the page set cannot shift or repeat while
   * orders arrive, and `date_add` (when the order was placed) bounds the window.
   *
   * A date-only bound means the whole day on the shop's wall clock, so `from`
   * starts at 00:00:00 and `to` ends at 23:59:59. The webservice offers `>` but
   * no `>=`, hence the one-second shift on the lower bound.
   *
   * Items come from {@link toFeedItem}, so their `eventKey` matches what the live
   * feed emits and a window read dedupes against it downstream. A failed read is
   * never swallowed into an empty or unfiltered page.
   */
  async listOrdersInWindow(input: OrderWindowInput): Promise<OrderWindowPage> {
    const newestFirst = input.direction === 'newest-first';
    const lastId = this.parseWindowCursor(input.cursor);

    const filters: {
      dateAddBetween?: { from?: string; to?: string };
      idAfter?: number;
      idBefore?: number;
      sort: PrestashopSort[];
    } = { sort: [newestFirst ? 'id_DESC' : 'id_ASC'] };

    // Inclusive on both ends: a bare day is the whole day in the shop's own time.
    if (input.from !== undefined || input.to !== undefined) {
      filters.dateAddBetween = {
        ...(input.from !== undefined ? { from: this.wallClockOfDay(input.from, '00:00:00') } : {}),
        ...(input.to !== undefined ? { to: this.wallClockOfDay(input.to, '23:59:59') } : {}),
      };
    }
    if (lastId !== null) {
      if (newestFirst) {
        filters.idBefore = lastId;
      } else {
        filters.idAfter = lastId;
      }
    }

    const orderStates = await this.orderStates.load();
    const rows = await this.httpClient.listResources<PrestashopOrder>(
      'orders',
      filters,
      input.limit,
      0
    );

    const items: OrderFeedItem[] = [];
    let position = lastId;
    for (const row of rows) {
      // The cursor moves by raw row id even when the row is unreadable, or a
      // page of only malformed rows would be re-read for ever.
      const rawId = Number.parseInt(String(row.id), 10);
      if (Number.isFinite(rawId)) {
        position =
          position === null
            ? rawId
            : newestFirst
              ? Math.min(position, rawId)
              : Math.max(position, rawId);
      }
      const item = this.toFeedItem(row, orderStates);
      if (item !== null) {
        items.push(item.feedItem);
      }
    }

    const done = rows.length < input.limit;
    return {
      items,
      nextCursor: done || position === null ? null : `id:${position}`,
      done,
    };
  }

  private parseWindowCursor(cursor: string | null): number | null {
    if (cursor === null) {
      return null;
    }
    const match = /^id:(\d+)$/.exec(cursor);
    if (match === null) {
      throw new Error(
        `Invalid PrestaShop order window cursor "${cursor}" (connection: ${this.connection.id})`
      );
    }
    return Number(match[1]);
  }

  /** `YYYY-MM-DD <time>` for the date part of an ISO date or instant. */
  private wallClockOfDay(value: string, time: string): string {
    const wallClock = normalizeWallClock(`${value.trim().slice(0, 10)} ${time}`);
    if (wallClock === null) {
      throw new Error(`Invalid order window date "${value}" (connection: ${this.connection.id})`);
    }
    return wallClock;
  }

  /**
   * Cursor at 00:00:00 (the shop's wall clock) of `date`, so a connection the
   * operator created "from {date}" imports only orders updated since then
   * (#4228). A full ISO instant is reduced to its date: the shop's zone is not
   * known here, and "from the start of that day" is what an operator picking a
   * day means.
   *
   * A shop that refuses `date_upd` as a filter (#2877) reads by `id` only, where
   * a date cursor would resume at id 0 and silently import the whole history.
   * That is exactly what a dated start must never do, so this THROWS there, and
   * a probing read finds the refusal on a shop that has not hit it yet.
   *
   * @throws when the shop cannot filter by `date_upd`, or the read fails.
   */
  async cursorForDate(date: string): Promise<string> {
    const wallClock = normalizeWallClock(`${date.trim().slice(0, 10)} 00:00:00`);
    if (wallClock === null) {
      throw new OrderSyncStartUnavailableError(
        `Cannot start the order feed from "${date}": expected an ISO date (connection: ${this.connection.id})`
      );
    }
    // Typed so the poll job reports a business failure: a shop that refuses the
    // filter will refuse it on every retry.
    const unsupported = new OrderSyncStartUnavailableError(
      `This PrestaShop shop does not allow filtering orders by \`date_upd\`, so the order feed cannot start from a date. Use "from now" or "all orders" instead (connection: ${this.connection.id})`
    );
    if (this.orderFeedCapabilityCache.isDateUpdSortKnownUnsupported(this.connection.id)) {
      throw unsupported;
    }
    try {
      await this.httpClient.listResources<PrestashopOrder>(
        'orders',
        { updatedAfter: wallClock, sort: ['date_upd_ASC', 'id_ASC'] },
        1,
        0
      );
    } catch (error) {
      if (this.isDateUpdSortUnsupportedError(error)) {
        this.orderFeedCapabilityCache.markDateUpdSortUnsupported(this.connection.id);
        throw unsupported;
      }
      throw error;
    }
    return formatOrderFeedCursor({ updatedAt: wallClock, lastOrderId: 0 });
  }

  private readNewestOrderRow(sort: PrestashopSort[]): Promise<PrestashopOrder[]> {
    return this.httpClient.listResources<PrestashopOrder>('orders', { sort }, 1, 0);
  }

  /**
   * One page of the order feed, read (or resumed) via a `(date_upd, id)`
   * keyset (#2605) - the shop's default, primary read path.
   *
   * @throws whatever `httpClient.listResources` throws, including the
   * webservice's own refusal to sort/filter by `date_upd` (#2877) - the
   * caller decides whether to fall back on that specific refusal.
   */
  private async fetchByDateUpdKeyset(
    pageSize: number,
    fromCursor: PrestashopOrderFeedCursor | null,
    orderStates: PrestashopOrderStateSnapshot
  ): Promise<{
    items: OrderFeedItem[];
    cursor: PrestashopOrderFeedCursor | null;
    rowsRead: number;
  }> {
    const items: OrderFeedItem[] = [];
    let cursor: PrestashopOrderFeedCursor | null = fromCursor;
    let rowsRead = 0;

    for (let page = 0; page < PrestashopOrderSourceAdapter.MAX_FEED_PAGES_PER_POLL; page += 1) {
      // The window GROWS from the start of the result set; it does not walk
      // forward on an offset (#2605 review). Under offset paging a row whose
      // `date_upd` was bumped while the drain was in progress leaves the result
      // set, every later row shifts down one position, and the row that was on
      // the page boundary is never returned - and because the cursor then
      // advances past it, it is dropped for good. Re-reading from the start
      // cannot skip a row that way: a row can only shift TOWARDS the window,
      // and a bumped row is now ahead of the cursor, so a later poll reads it.
      //
      // The cost is re-examining rows already seen. That is bounded and cheap:
      // the loop only runs a second time when everything read was already
      // consumed, so the re-examined rows are all dropped again by the keyset,
      // and the last read of a pathological drain is
      // `MAX_FEED_PAGES_PER_POLL * limit` rows in one response.
      const windowSize = pageSize * (page + 1);
      const rows = await this.httpClient.listResources<PrestashopOrder>(
        'orders',
        {
          // Exclusive `>` is the only lower-bound operator the WebService has, so
          // the bound is moved back one second to keep the cursor's own second in
          // range. Everything already consumed in it is dropped by the keyset
          // below, so nothing is emitted twice within a poll.
          ...(fromCursor ? { updatedAfter: shiftWallClockSeconds(fromCursor.updatedAt, -1) } : {}),
          // Paging is only sound when the pages are ordered by the cursor's own
          // key. `id` breaks ties inside a second so the keyset has something to
          // resume from (#2605).
          sort: ['date_upd_ASC', 'id_ASC'],
        },
        windowSize,
        0
      );

      // Assigned, not accumulated: the window is cumulative, so each read
      // already contains everything the previous one did.
      rowsRead = rows.length;

      for (const row of rows) {
        const item = this.toFeedItem(row, orderStates);
        if (item === null) {
          continue;
        }
        if (fromCursor && isAlreadyConsumed(fromCursor, item.updatedAt, item.orderId)) {
          continue;
        }
        items.push(item.feedItem);
        const observed: PrestashopOrderFeedCursor = {
          updatedAt: item.updatedAt,
          lastOrderId: item.orderId,
        };
        // Rows arrive sorted, but the read position is still advanced by
        // comparison rather than by assignment: a shop that ignores the sort
        // must not be able to drag the watermark backwards.
        if (cursor === null || isAheadOf(observed, cursor)) {
          cursor = observed;
        }
      }

      // A short read ends the collection: there is nothing beyond the window.
      // A full window whose rows all turned out to be already consumed means the
      // poll has not made progress yet, so a wider window is read within this
      // same poll - otherwise a second holding more orders than one page would
      // return an empty feed for ever.
      if (rows.length < windowSize || items.length > 0) {
        break;
      }
    }

    if (
      items.length === 0 &&
      rowsRead >= pageSize * PrestashopOrderSourceAdapter.MAX_FEED_PAGES_PER_POLL
    ) {
      this.logger.warn(
        `PrestaShop order feed made no progress after ${rowsRead} row(s) on connection ` +
          `${this.connection.id}: more orders share one \`date_upd\` second than this poll can ` +
          `drain. Raise the poll limit; the read position is unchanged, so nothing is lost.`
      );
    }

    return { items, cursor, rowsRead };
  }

  /**
   * One page of the order feed, read purely by `id` (#2877) - the fallback
   * path for a shop that refuses `date_upd` as an `orders` sort/filter field.
   *
   * Unlike the keyset path, no growing-window trick is needed: `id` is a
   * unique, strictly increasing primary key, so an exclusive `id >` filter
   * combined with `sort: ['id_ASC']` can never produce the same-second ties
   * `fetchByDateUpdKeyset` widens its window to resolve, and a row can never
   * shift across the `id`-ordered boundary the way a `date_upd` bump can. One
   * page per poll is therefore enough to make monotonic progress.
   *
   * **This is where the #2605 reconciliation guarantee narrows.** Every row
   * this filter returns is, by construction, one whose id this connection has
   * not read before - so a brand-new order is always surfaced. An UPDATE to an
   * order whose id was already read is not: nothing here ever revisits an id
   * once it is behind the cursor, because there is no `date_upd` filter left
   * to notice the row changed. See the adapter's own header comment.
   *
   * **A malformed row still advances the read position.** `toFeedItem`
   * returns `null` for a row it cannot project (an unreadable `date_upd`),
   * and on the keyset path that row is genuinely lost - there is no other
   * axis left to notice it changed. Here `id` is unaffected by whatever made
   * `date_upd` unusable, so this loop advances the cursor's `lastOrderId` off
   * the raw row id even when the row is otherwise dropped. Without that, a
   * page holding only malformed rows would leave the cursor exactly where it
   * started, and the identical `id > N` page would be re-read on every later
   * poll for ever (#2877 review) - a stall, not merely a lost row.
   */
  private async fetchByIdOnly(
    pageSize: number,
    fromCursor: PrestashopOrderFeedCursor | null,
    orderStates: PrestashopOrderStateSnapshot
  ): Promise<{
    items: OrderFeedItem[];
    cursor: PrestashopOrderFeedCursor | null;
    rowsRead: number;
  }> {
    const rows = await this.httpClient.listResources<PrestashopOrder>(
      'orders',
      {
        ...(fromCursor ? { idAfter: fromCursor.lastOrderId } : {}),
        sort: ['id_ASC'],
      },
      pageSize,
      0
    );

    const items: OrderFeedItem[] = [];
    // The `date_upd` half of the cursor is still carried forward - the wire
    // format never changes across a fallback (#2605) - it is just no longer
    // what advances the read position; `id` alone does that here.
    let cursor: PrestashopOrderFeedCursor | null = fromCursor;

    for (const row of rows) {
      const item = this.toFeedItem(row, orderStates);
      if (item === null) {
        // `toFeedItem` already logged this row at `error` and warned that it
        // will not be re-read - true for the keyset path, where the row drops
        // out of a `date_upd`-ordered result and nothing else advances past
        // it. It is NOT true here: `id` is available even when `date_upd` is
        // not (a code-38 refusal is about the sort/filter field, not the row
        // data), so the read position can still move past a malformed row by
        // id alone - a page of such rows must not wedge this fallback into
        // re-reading the identical `id > N` page on every later poll (#2877
        // review). Only done once a real `updatedAt` already exists to carry
        // forward (from `fromCursor` or an earlier good row in this page) -
        // there is nothing honest to put in that slot for a connection whose
        // very first-ever page opens on a malformed row, and that double
        // defect (id-only fallback AND unparseable `date_upd`, both on row 1)
        // is left to resolve itself once any later row succeeds.
        const rawOrderId = Number.parseInt(String(row.id), 10);
        if (cursor !== null && Number.isFinite(rawOrderId) && rawOrderId > cursor.lastOrderId) {
          cursor = { updatedAt: cursor.updatedAt, lastOrderId: rawOrderId };
        }
        continue;
      }
      items.push(item.feedItem);
      cursor = { updatedAt: item.updatedAt, lastOrderId: item.orderId };
    }

    if (
      items.length === 0 &&
      rows.length >= pageSize &&
      (cursor === null || cursor === fromCursor)
    ) {
      this.logger.warn(
        `PrestaShop id-ordered order feed made no progress after ${rows.length} row(s) on ` +
          `connection ${this.connection.id}: a full page returned nothing usable. Nothing was ` +
          `lost - the read position is unchanged - but the next poll will read the identical page ` +
          `again until this is investigated in the shop's own order data.`
      );
    }

    return { items, cursor, rowsRead: rows.length };
  }

  /**
   * PrestaShop's own error code for "this field is not on the shop's
   * filterable/sortable field list for this resource" (#2877, verified live
   * on 9.0.2 - the response body names the rejected field plus the shop's own
   * allowed list). The only field this adapter ever sorts or filters `orders`
   * by that a shop could plausibly refuse is `date_upd` (`sort` and
   * `updatedAfter`) - `id` is always accepted, per PrestaShop's own webservice
   * implementation - so a code-38 refusal on the request `fetchByDateUpdKeyset`
   * issues can only be about `date_upd`.
   */
  private static readonly UNSUPPORTED_SORT_FILTER_FIELD_ERROR_CODE = 38;

  private isDateUpdSortUnsupportedError(error: unknown): boolean {
    if (!(error instanceof PrestashopApiException) || !error.responseBody) {
      return false;
    }
    let parsed: { errors?: Array<{ code?: number }> };
    try {
      parsed = JSON.parse(error.responseBody) as { errors?: Array<{ code?: number }> };
    } catch {
      // Not a JSON body - not the webservice's own structured error response,
      // so it cannot be the refusal we are looking for.
      return false;
    }
    return (
      Array.isArray(parsed.errors) &&
      parsed.errors.some(
        (e) => e?.code === PrestashopOrderSourceAdapter.UNSUPPORTED_SORT_FILTER_FIELD_ERROR_CODE
      )
    );
  }

  /**
   * Project one order row onto a feed item plus its keyset coordinates.
   *
   * Returns `null` for a row that carries no usable `date_upd`. There is no
   * substitute for it: the worker's own clock would place the order at a
   * position the shop never wrote, moving the watermark past orders that were
   * really updated earlier.
   *
   * **Such a row is lost, and the log says so** (#2627 review). It previously
   * claimed the row would be re-read on the next poll; it will not. The loop
   * continues, later rows in the same page advance the cursor, and the next
   * poll's `updatedSince` is already past this row's window. Holding the cursor
   * back instead would be worse rather than better - the same unreadable row
   * would block every subsequent poll for ever, so one lost order becomes the
   * whole feed. It is logged at `error` because it needs a person: the fix is in
   * the shop's own data, and nothing in OpenLinker can recover it.
   */
  private toFeedItem(
    order: PrestashopOrder,
    orderStates: PrestashopOrderStateSnapshot
  ): { feedItem: OrderFeedItem; updatedAt: string; orderId: number } | null {
    const externalOrderId = String(order.id);
    const orderId = Number.parseInt(externalOrderId, 10);
    const occurredAt = normalizeWallClock(order.date_upd);

    if (occurredAt === null || !Number.isFinite(orderId)) {
      this.logger.error(
        `Skipping PrestaShop order ${externalOrderId}: unusable id/date_upd ` +
          `(connection: ${this.connection.id}). This order is NOT re-read on the next poll - the ` +
          `feed's read position advances past it with the rest of this page - so it will not be ` +
          `ingested until its date_upd is repaired in the shop and the order is touched again.`
      );
      return null;
    }

    const createdAt = normalizeWallClock(order.date_add) ?? occurredAt;
    const eventType = this.resolveFeedEventType(order, createdAt, occurredAt, orderStates);

    return {
      updatedAt: occurredAt,
      orderId,
      feedItem: {
        externalOrderId,
        eventType,
        occurredAt,
        // PrestaShop has no event journal; a composite key gives us dedupe-safe ingestion.
        eventKey: `${externalOrderId}:${occurredAt}:${eventType}`,
      },
    };
  }

  /**
   * What PrestaShop itself says a payment module means (#3774): `ps_cashondelivery`
   * and `ps_wirepayment`, `unknown` for every other module. The discovery read
   * uses it to tell which modules an operator may map, and `getOrder` resolves
   * through the same classification, so the two cannot disagree.
   */
  classifyPlatformPaymentMethod(sourcePaymentMethod: string): PaymentMethod {
    return classifyPrestashopPaymentModule(sourcePaymentMethod);
  }

  /**
   * Derive the feed event type for a PrestaShop order row.
   *
   * Cancellation is checked **first**, with precedence over created/updated.
   * This ordering is load-bearing, not cosmetic: an order that stays cancelled
   * but gets re-touched at the source (admin note, status-history write - any
   * `date_upd` bump) must keep emitting `cancelled`. If it ever flipped to
   * `updated`, `OrderIngestionService.syncOrderFromSource` would re-enter the
   * create/update path and resurrect a cancelled order as active (#1161). A
   * still-cancelled order therefore re-emits `cancelled` (an idempotent no-op
   * at the lifecycle relay) on every re-read - never `updated`.
   *
   * Cancellation is read from the shop's own state catalogue (#2607). This used
   * to key on the default-install id 6, so a shop that renumbered or added its
   * own states never emitted `cancelled` at all - and the order kept selling.
   * An unknown `current_state` is not a cancellation: it is a state this shop
   * does not have, and inferring cancellation from an id we cannot read would
   * cancel live orders.
   */
  private resolveFeedEventType(
    order: PrestashopOrder,
    createdAt: string,
    occurredAt: string,
    orderStates: PrestashopOrderStateSnapshot
  ): OrderFeedEventType {
    if (orderStates.statusOf(order.current_state) === 'cancelled') {
      return 'cancelled';
    }
    return createdAt === occurredAt ? 'created' : 'updated';
  }

  /** Return states after which PrestaShop does nothing more (#4624). */
  readonly terminalRawStatuses: readonly string[] = PRESTASHOP_TERMINAL_RETURN_STATUSES;

  /**
   * Merchandise returns in id order (#4624). The cursor is the last return id
   * read. A shop whose module predates 1.12.0 has no `returns` endpoint, so the
   * read fails and the poll retries; updating the module fixes it.
   */
  async listReturnFeed(input: ReturnFeedInput): Promise<ReturnFeedOutput> {
    if (this.moduleClient === null) {
      return { items: [], nextCursor: input.fromCursor };
    }
    const sinceId = Number(input.fromCursor ?? '0');
    const returns = await this.moduleClient.readReturns({
      sinceId: Number.isFinite(sinceId) ? sinceId : 0,
      limit: input.limit,
    });
    const last = returns[returns.length - 1];
    return {
      items: returns.map((ret) => ({
        externalReturnId: String(ret.id),
        externalOrderId: ret.idOrder > 0 ? String(ret.idOrder) : null,
        occurredAt: mapPrestashopReturn(ret).createdAt,
        eventKey: String(ret.id),
      })),
      nextCursor: last === undefined ? input.fromCursor : String(last.id),
    };
  }

  async getReturn(input: { externalReturnId: string }): Promise<IncomingReturn> {
    if (this.moduleClient === null) {
      throw new Error(
        `PrestaShop connection ${this.connection.id} cannot read returns: module client unavailable`
      );
    }
    const [ret] = await this.moduleClient.readReturns({ id: Number(input.externalReturnId) });
    if (ret === undefined) {
      throw Object.assign(new Error(`PrestaShop return ${input.externalReturnId} not found`), {
        statusCode: 404,
      });
    }
    return mapPrestashopReturn(ret);
  }

  async getOrder(input: { externalOrderId: string }): Promise<IncomingOrder> {
    const { externalOrderId } = input;
    this.logger.debug(
      `Fetching PrestaShop order: ${externalOrderId} (connection: ${this.connection.id})`
    );

    let prestashopOrder: PrestashopOrder;
    try {
      prestashopOrder = await this.httpClient.getResource<PrestashopOrder>(
        'orders',
        externalOrderId
      );
    } catch (error) {
      // Only translate 404 to ResourceNotFound. Transport / auth / 5xx errors
      // propagate unchanged so upstream retry + incident handling can tell the
      // difference between a genuinely-missing order and a platform outage.
      if (error instanceof PrestashopApiException && error.statusCode === 404) {
        throw new PrestashopResourceNotFoundException(
          `Order not found: ${externalOrderId} on connection ${this.connection.id}`,
          CORE_ENTITY_TYPE.Order,
          externalOrderId,
          this.connection.id
        );
      }
      throw error;
    }

    const orderRows = await this.fetchOrderRows(externalOrderId);
    const giftCartRules = await this.fetchGiftCartRules(prestashopOrder);
    // Resolved before mapping because the gift split rounds in the order's own
    // minor unit; the unresolvable-currency refusal it can raise is the same one
    // the later position of this read raised, so nothing new can fail here.
    const currency = await this.orderCurrencyResolver.resolveOrderCurrencyIso({
      connectionId: this.connection.id,
      client: this.httpClient,
      idCurrency: prestashopOrder.id_currency,
      orderRef: String(prestashopOrder.reference ?? '') || externalOrderId,
    });
    const mapped = this.orderMapper.mapOrder(
      prestashopOrder,
      orderRows,
      giftCartRules,
      minorUnitExponentFor(currency)
    );

    // The mapper cannot answer this (#2607): what `current_state` means is a row
    // on the shop's own state table. An id this shop does not have reads
    // `pending`, which is what an order OpenLinker knows nothing about is - the
    // difference from the removed 1-7 table is that a custom shipped, paid or
    // cancelled state is no longer swept into it.
    const orderStates = await this.orderStates.load();
    const status = orderStates.statusOf(prestashopOrder.current_state) ?? 'pending';
    // Read from the SAME state row (#3365). Before this the adapter reported no
    // payment status at all, and an `auto-on-paid` connection reads exactly
    // that field - so a PrestaShop sale never issued a document, never produced
    // a warehouse release, and never moved stock, with nothing anywhere saying
    // why. An unknown state id stays `undefined` rather than claiming
    // `'awaiting'`: a missing row is not evidence about somebody's money.
    const stateStatus = orderStates.paymentStatusOf(prestashopOrder.current_state) ?? undefined;
    // How the buyer pays (#3294), from the order's payment module. Only the two
    // modules PrestaShop ships are evidence on their own; for any other module
    // the operator's own map (#3774) may say what it means, and a module
    // PrestaShop defines is never overridden by it. The module name is also
    // reported verbatim as the identifier an operator maps.
    const sourcePaymentMethod = readPrestashopPaymentModule(prestashopOrder);
    const sourcePaymentMethodLabel = readPrestashopPaymentLabel(prestashopOrder);
    const { method: paymentMethod } = resolveSourcePaymentMethod({
      platformMethod:
        sourcePaymentMethod === undefined
          ? PAYMENT_METHOD.Unknown
          : classifyPrestashopPaymentModule(sourcePaymentMethod),
      sourcePaymentMethod,
      map: readPaymentMethodMap(this.connection.config),
    });
    // The state row is silent about an unpaid order; for a core COD module that
    // silence would leave the courier label with no COD amount, so it is filled
    // - and only it, never a state that already says paid.
    const paymentStatus = withCashOnDeliveryPaymentStatus(stateStatus, paymentMethod, status);
    const config = this.connection.config as unknown as PrestashopConnectionConfig;

    // The currency was resolved above, before the gift split, for the same
    // reason it must precede the hydration reads: it can refuse the order (#2277).

    // Started before the pickup-point / address awaits so the extra customer
    // read overlaps them rather than lengthening the hydration chain (#1928).
    // `hydrateCustomerEmail` never rejects, so the pending promise is safe to
    // hold across the awaits below.
    const customerEmailPromise = this.hydrateCustomerEmail(prestashopOrder.id_customer);

    const pickupPoint = await this.resolvePickupPoint(prestashopOrder, config);

    // The order JSON carries only address IDs, so the mapper cannot populate
    // billing/shipping bodies. Hydrate them from the address resources so
    // downstream consumers (e.g. invoicing buyer-profile derivation) have a
    // real address, incl. the B2B `company` field.
    const billingAddress =
      (mapped.billingAddress as IncomingOrderAddress | undefined) ??
      (await this.hydrateAddress(
        prestashopOrder.id_address_invoice as string | number | undefined
      ));
    const shippingAddress =
      (mapped.shippingAddress as IncomingOrderAddress | undefined) ??
      (await this.hydrateAddress(prestashopOrder.id_address_delivery)) ??
      billingAddress;

    const items: IncomingOrderItem[] = mapped.items.map((item, index) => {
      // By row id, not position: a split gift line sits beside its source row.
      const sourceRowId = sourceRowIdOfLineId(item.id);
      const row =
        orderRows.find((candidate) => String(candidate.id) === sourceRowId) ?? orderRows[index];
      const externalId =
        row?.product_attribute_id && String(row.product_attribute_id) !== '0'
          ? String(row.product_attribute_id)
          : row?.product_id
            ? String(row.product_id)
            : item.sku ?? item.productId ?? `${externalOrderId}-item-${index}`;
      const refType: 'variant' | 'product' | 'sku' =
        row?.product_attribute_id && String(row.product_attribute_id) !== '0'
          ? 'variant'
          : row?.product_id
            ? 'product'
            : 'sku';
      return {
        id: item.id,
        productRef: { type: refType, externalId },
        quantity: item.quantity,
        price: item.price,
        sku: item.sku,
        // Carry the mapper's gross unit price onto the neutral shape. This
        // hop is 1:1 and positional (see the mapper's own note), so dropping
        // the field here would silently un-do the mapper's read - which is
        // exactly how it went missing for as long as it did.
        ...(item.unitPriceGross !== undefined ? { unitPriceGross: item.unitPriceGross } : {}),
        ...(item.gift !== undefined ? { gift: item.gift } : {}),
      };
    });

    const createdAtIso =
      typeof prestashopOrder.date_add === 'string'
        ? prestashopOrder.date_add
        : mapped.createdAt.toISOString();
    const updatedAtIso =
      typeof prestashopOrder.date_upd === 'string'
        ? prestashopOrder.date_upd
        : mapped.updatedAt.toISOString();
    // PrestaShop `date_add` is when the customer placed the order - the
    // buyer-placed time (#926). Undefined when the source row omits it.
    const placedAtIso =
      typeof prestashopOrder.date_add === 'string' ? prestashopOrder.date_add : undefined;

    const codToCollect =
      paymentStatus === PAYMENT_STATUS.Cod
        ? toCodToCollect(mapped.totals.total, currency)
        : undefined;

    // Read last, after everything the order cannot do without: it is the one
    // optional hydration, and an unreadable thread resource must not cost the
    // order its other fields.
    const buyerNote = await this.fetchBuyerNote(externalOrderId, placedAtIso);

    return {
      externalOrderId,
      orderNumber: mapped.orderNumber,
      status,
      ...(paymentStatus !== undefined && { paymentStatus }),
      paymentMethod,
      // Checkout message (#3538): `undefined` = the shop's thread resource could
      // not be read (unknown), `null` = read and the buyer wrote nothing.
      ...(buyerNote !== undefined && { buyerNote }),
      ...(sourcePaymentMethod !== undefined && { sourcePaymentMethod }),
      ...(sourcePaymentMethodLabel !== undefined && { sourcePaymentMethodLabel }),
      // The courier collects the whole order on delivery: nothing is paid in
      // advance on a COD order and PrestaShop states no separate amount, so it
      // is the order's gross total. Only while the order is reported `cod`.
      ...(codToCollect === undefined ? {} : { codToCollect }),
      customerExternalId:
        prestashopOrder.id_customer !== undefined ? String(prestashopOrder.id_customer) : undefined,
      customerEmail: await customerEmailPromise,
      items,
      totals: { ...mapped.totals, currency },
      shippingAddress,
      billingAddress,
      placedAt: placedAtIso,
      createdAt: createdAtIso,
      updatedAt: updatedAtIso,
      pickupPoint,
    };
  }

  /**
   * Paczkomat code format: three uppercase letters + two to four digits + optional trailing letter
   * (e.g. POZ08A, WAW124, KRK05). Case-insensitive match; result is uppercased.
   */
  private static readonly PACZKOMAT_CODE_RE = /^[A-Z]{3}\d{2,4}[A-Z]?$/i;

  /**
   * Returns pickupPoint when the connection declares official_inpost module and
   * the delivery address carries a recognisable paczkomat code in address2.
   * Returns undefined in all other cases (wrong config, no address, no address2,
   * address2 not a locker code, fetch error).
   */
  private async resolvePickupPoint(
    order: PrestashopOrder,
    config: PrestashopConnectionConfig
  ): Promise<OrderPickupPoint | undefined> {
    if (config.inpostPsModuleType !== 'official_inpost') {
      return undefined;
    }
    const addressId = order.id_address_delivery;
    if (!addressId) {
      return undefined;
    }
    let address: PrestashopAddress;
    try {
      address = await this.httpClient.getResource<PrestashopAddress>(
        'addresses',
        String(addressId)
      );
    } catch (err) {
      this.logger.warn(
        `Failed to fetch delivery address ${String(addressId)} for paczkomat read on order ${String(order.id)}: ${(err as Error).message}`
      );
      return undefined;
    }
    const raw = address.address2;
    if (!raw || !PrestashopOrderSourceAdapter.PACZKOMAT_CODE_RE.test(raw)) {
      return undefined;
    }
    return { id: raw.toUpperCase() };
  }

  private readonly countryIso2Cache = new Map<string, string>();

  /**
   * Resolve a country's ISO-3166 alpha-2 code from its PrestaShop id_country,
   * cached per adapter instance. Returns '' on failure (callers default).
   */
  private async resolveCountryIso2(idCountry: string | number | undefined): Promise<string> {
    if (idCountry === undefined || idCountry === null) return '';
    const key = String(idCountry);
    const cached = this.countryIso2Cache.get(key);
    if (cached !== undefined) return cached;
    try {
      const country = await this.httpClient.getResource<{ iso_code?: string }>('countries', key);
      const iso = (country.iso_code ?? '').toUpperCase();
      this.countryIso2Cache.set(key, iso);
      return iso;
    } catch (error) {
      this.logger.warn(`Failed to resolve country ${key}: ${(error as Error).message}`);
      // Do not cache failures - a transient error must not suppress the country
      // for the lifetime of the adapter. The next order for the same country retries.
      return '';
    }
  }

  /**
   * Fetch a PrestaShop address resource by id and map it to the neutral
   * IncomingOrderAddress (incl. the B2B `company` field and the buyer tax id).
   * Returns undefined when the id is absent or the fetch fails.
   *
   * `vat_number` is PrestaShop's own buyer tax field on `ps_address` (#2599).
   * It is carried verbatim - no national format is applied, because the
   * invoicing domain is country-agnostic and the provider adapter owns the
   * regime. The three states matter, and BOTH empty shapes read as unknown:
   * the resource not carrying the key at all (an older PrestaShop, or a
   * webservice role without the field) and a returned blank say the same
   * thing, because `vat_number` is optional and empty on essentially every
   * consumer order. Reading a blank as "the buyer has no tax id" would make a
   * routing rule testing that fire on almost every B2C order.
   * `readSourceBuyerTaxId` owns that decision so every source agrees.
   *
   * A failed fetch yields no address at all, which reads downstream as
   * unknown - correct, since a transport error says nothing about the buyer.
   */
  private async hydrateAddress(
    addressId: string | number | undefined
  ): Promise<IncomingOrderAddress | undefined> {
    if (!addressId) return undefined;
    try {
      const a = await this.httpClient.getResource<
        PrestashopAddress & { company?: string; vat_number?: string | null }
      >('addresses', String(addressId));
      return {
        firstName: a.firstname,
        lastName: a.lastname,
        company: a.company,
        taxId: readSourceBuyerTaxId(a.vat_number),
        address1: a.address1 ?? '',
        address2: a.address2,
        city: a.city ?? '',
        postalCode: a.postcode ?? '',
        country: await this.resolveCountryIso2(a.id_country),
        phone: a.phone,
      };
    } catch (error) {
      this.logger.warn(
        `Failed to hydrate address ${String(addressId)}: ${(error as Error).message}`
      );
      return undefined;
    }
  }

  /**
   * Fetch the buyer's e-mail from the PrestaShop `customers` resource (#1928).
   *
   * The `orders` resource carries only `id_customer`, so the e-mail needs its
   * own read - the same reason the outbound provisioner queries `customers`
   * separately. Without it `IncomingOrder.customerEmail` stays undefined for
   * every PrestaShop-sourced order, which both empties the order snapshot's
   * label recipient and makes `OrderIngestionService.resolveCustomerId` skip
   * customer-identity resolution entirely (no `customer_projections` row).
   *
   * Best-effort, mirroring `hydrateAddress`: a revoked `customers` WS
   * permission, a purged customer, or a transport error warns and yields
   * undefined rather than failing ingestion of an otherwise-valid order.
   */
  private async hydrateCustomerEmail(
    customerId: string | number | undefined
  ): Promise<string | undefined> {
    if (!customerId) return undefined;
    try {
      const customer = await this.httpClient.getResource<PrestashopCustomer>(
        'customers',
        String(customerId)
      );
      const email = customer.email?.trim();
      return email ? email : undefined;
    } catch (error) {
      this.logger.warn(
        `Failed to hydrate customer e-mail for customer ${String(customerId)}: ${(error as Error).message}`
      );
      return undefined;
    }
  }

  /**
   * The buyer's checkout message (#3538): the first buyer-authored message of the
   * order's `customer_threads`.
   *
   * PrestaShop stores the checkout message as a `customer_message` on a
   * `customer_thread` pointing at the order, and the same thread also carries
   * staff replies, so only rows with `id_employee = 0` are the buyer's words.
   * That filter is applied by the shop (and re-checked here); a staff reply must
   * never reach the packer as if the buyer had said it.
   *
   * Three outcomes, never conflated: a resource the webservice key may not read
   * is `undefined` (unknown, never "no note" - an unread field asserts nothing),
   * a readable resource with no thread or no buyer message is `null`, and
   * otherwise the text. Any other failure (5xx, timeout, network) is ALSO
   * unknown: a note read must never block order ingestion, since a shop whose
   * thread endpoint is broken would otherwise never deliver the order at all.
   * An unknown read never wipes a stored note and the next sync re-reads.
   *
   * ONLY the earliest buyer-authored message is the checkout note: PrestaShop
   * stores it as the first customer message of the order's thread, and later
   * buyer messages ("where is my parcel?") are deliberately ignored - #3538
   * covers the checkout note, not the order thread.
   *
   * Two requests per order at most: threads by `id_order`, then every message of
   * those threads in one pipe-joined OR read.
   */
  private async fetchBuyerNote(
    orderId: string | number,
    orderDateAdd?: string
  ): Promise<string | null | undefined> {
    try {
      const threads = await readAllPrestashopResourcePages<PrestashopCustomerThread>(
        this.httpClient,
        'customer_threads',
        { custom: { id_order: orderId } },
        { connectionId: this.connection.id, detail: `id_order=${String(orderId)}` }
      );
      if (!Array.isArray(threads)) {
        return undefined;
      }
      const threadIds = threads.map((thread) => String(thread.id)).filter((id) => id !== '');
      if (threadIds.length === 0) {
        return null;
      }
      const messages = await readAllPrestashopResourcePages<PrestashopCustomerMessage>(
        this.httpClient,
        'customer_messages',
        { custom: { id_customer_thread: threadIds, id_employee: 0 } },
        { connectionId: this.connection.id, detail: `id_order=${String(orderId)}` }
      );
      if (!Array.isArray(messages)) {
        return undefined;
      }
      const [first] = messages
        .filter((message) => Number(message.id_employee ?? 0) === 0)
        .sort(
          (a, b) =>
            String(a.date_add ?? '').localeCompare(String(b.date_add ?? '')) ||
            Number(a.id) - Number(b.id)
        );
      if (first === undefined) {
        return null;
      }
      // B-6: a buyer who left nothing at checkout can still contact the shop
      // later, and that message lands on the same thread. Only a message written
      // within CHECKOUT_NOTE_WINDOW_MS of the order's own `date_add` is the
      // checkout note; anything later is a contact message, so the checkout
      // note is asserted none. When the order's date cannot be read the two
      // cannot be told apart and the earliest message stays the answer.
      if (!isWithinCheckoutWindow(first.date_add, orderDateAdd)) {
        return null;
      }
      return readSourceBuyerNote(decodeHtmlNoteText(first.message ?? '')) ?? null;
    } catch (error) {
      if (isThreadResourceInaccessible(error)) {
        this.logger.warn(
          `PrestaShop customer threads are not readable on connection ${this.connection.id}; ` +
            `buyer note for order ${String(orderId)} stays unknown: ${(error as Error).message}`
        );
        return undefined;
      }
      this.logger.warn(
        `PrestaShop buyer note read failed on connection ${this.connection.id}; ` +
          `note for order ${String(orderId)} stays unknown so the order still imports: ${(error as Error).message}`
      );
      return undefined;
    }
  }

  /**
   * The cart rules applied to this order that hand out a free product (#3937).
   *
   * Skipped without a request when the order reports no discount: a gift rule
   * always books one, so an ordinary order pays nothing extra for this. Best
   * effort by design, unlike the order lines: a key without `order_cart_rules`
   * / `cart_rules` permission only means the gift stays merged into its line
   * (today's behaviour), and refusing the whole order for that would turn a
   * missing optional grant into a blocked sale.
   */
  private async fetchGiftCartRules(order: PrestashopOrder): Promise<PrestashopGiftCartRule[]> {
    const discount = Number(order.total_discounts_tax_incl ?? 0);
    if (!Number.isFinite(discount) || discount <= 0) {
      return [];
    }
    try {
      const applied = await readAllPrestashopResourcePages<{
        id_cart_rule?: string | number;
        value?: string | number;
        free_shipping?: string | number | boolean;
      }>(
        this.httpClient,
        'order_cart_rules',
        { custom: { id_order: order.id } },
        {
          connectionId: this.connection.id,
          detail: `id_order=${String(order.id)}`,
        }
      );
      // Order-time facts (what the buyer was actually credited) come from
      // `order_cart_rules`; only the gift product id has no order-time home and
      // is read from the live rule, one rule at a time, so a rule deleted after
      // its campaign costs only its own split instead of every rule's.
      const byId = new Map<string, { value?: number; freeShipping: boolean }>();
      for (const row of applied) {
        const id = String(row.id_cart_rule ?? '');
        if (id === '' || id === '0' || byId.has(id)) continue;
        const value = Number(row.value);
        byId.set(id, {
          ...(row.value !== undefined && row.value !== '' && Number.isFinite(value)
            ? { value }
            : {}),
          freeShipping: String(row.free_shipping ?? '0') === '1' || row.free_shipping === true,
        });
      }
      const shippingGross = Number(order.total_shipping_tax_incl);
      const rules: PrestashopGiftCartRule[] = [];
      for (const [id, booked] of byId) {
        try {
          const rule = await this.httpClient.getResource<{
            gift_product?: string | number;
            gift_product_attribute?: string | number;
          }>('cart_rules', id);
          const giftProduct = String(rule.gift_product ?? '0');
          if (giftProduct !== '' && giftProduct !== '0') {
            rules.push({
              idCartRule: id,
              giftProductId: giftProduct,
              giftProductAttributeId: String(rule.gift_product_attribute ?? '0'),
              ...(booked.value !== undefined ? { valueTaxIncl: booked.value } : {}),
              freeShipping: booked.freeShipping,
              ...(Number.isFinite(shippingGross) ? { shippingGross } : {}),
            });
          }
        } catch (error) {
          this.logger.warn(
            `Cart rule ${id} of PrestaShop order ${String(order.id)} could not be read on connection ` +
              `${this.connection.id}; a gift it handed out stays merged into its product line: ` +
              `${(error as Error).message}`
          );
        }
      }
      return rules;
    } catch (error) {
      this.logger.warn(
        `Gift cart rules of PrestaShop order ${String(order.id)} could not be read on connection ` +
          `${this.connection.id}; any gift stays merged into its product line: ${(error as Error).message}`
      );
      return [];
    }
  }

  /**
   * #4624 E7: the credit slips the order holds - a refund made on the
   * PrestaShop order page writes one. The webservice key needs read access to
   * `order_slip`; without it the read fails and the observation is skipped.
   */
  async listRefunds(input: { externalOrderId: string }): Promise<SourceRefundObservation[]> {
    const order = await this.httpClient.getResource<PrestashopOrder>(
      'orders',
      input.externalOrderId
    );
    const currency = await this.orderCurrencyResolver.resolveOrderCurrencyIso({
      connectionId: this.connection.id,
      client: this.httpClient,
      idCurrency: order.id_currency,
      orderRef: String(order.reference ?? '') || input.externalOrderId,
    });
    const slips = await readAllPrestashopResourcePages<PrestashopOrderSlip>(
      this.httpClient,
      'order_slip',
      { custom: { id_order: input.externalOrderId } },
      { connectionId: this.connection.id, detail: `id_order=${input.externalOrderId}` }
    );
    return toPrestashopRefundObservations(slips, currency);
  }

  /**
   * The order's lines.
   *
   * **Nothing here is caught.** An order with no lines mirrors as an order with
   * nothing bought - the destination shop receives an empty order and analytics
   * records no units - so an empty array must only ever be the shop's own
   * answer, never our substitute for one we could not read. #2608 applied that
   * reasoning to a truncated read and then left every OTHER failure on the
   * `return []` path: a webservice key without `order_details` permission
   * answers 403, and the order mirrored empty behind one warn line (#2627
   * review). A failed order sync retries and is visible; a silently empty order
   * is neither.
   */
  private async fetchOrderRows(orderId: string | number): Promise<PrestashopOrderRow[]> {
    // PrestaShop 9.x renamed the `order_rows` webservice resource to
    // `order_details`; the row field shape (product_id/quantity/price/
    // reference) is unchanged, so the existing PrestashopOrderRow mapping
    // still applies.
    // Paged: a wholesale order runs past one page, and one page of lines is
    // indistinguishable from all of them (#2608).
    return readAllPrestashopResourcePages<PrestashopOrderRow>(
      this.httpClient,
      'order_details',
      { custom: { id_order: orderId } },
      {
        connectionId: this.connection.id,
        detail: `id_order=${String(orderId)}`,
      }
    );
  }
}

/**
 * How long after the order's `date_add` a buyer message still counts as the
 * checkout note. PrestaShop writes the order and its checkout message in the
 * same request, so they land seconds apart; ten minutes tolerates clock and
 * transaction skew while staying far short of a genuine follow-up message.
 */
const CHECKOUT_NOTE_WINDOW_MS = 10 * 60 * 1000;

function parseShopTimestamp(value: string | undefined): number | undefined {
  if (typeof value !== 'string' || value.trim() === '') {
    return undefined;
  }
  // Both stamps come from the same shop in its own timezone; reading both as
  // UTC keeps their difference exact whatever that timezone is.
  const parsed = Date.parse(`${value.trim().replace(' ', 'T')}Z`);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function isWithinCheckoutWindow(
  messageDateAdd: string | undefined,
  orderDateAdd: string | undefined
): boolean {
  const orderAt = parseShopTimestamp(orderDateAdd);
  if (orderAt === undefined) {
    return true;
  }
  const messageAt = parseShopTimestamp(messageDateAdd);
  return messageAt !== undefined && messageAt <= orderAt + CHECKOUT_NOTE_WINDOW_MS;
}

/** The slice of a `customer_threads` row this adapter reads. */
interface PrestashopCustomerThread {
  id: string | number;
  id_order?: string | number;
}

/** The slice of a `customer_messages` row this adapter reads. */
interface PrestashopCustomerMessage {
  id: string | number;
  id_customer_thread?: string | number;
  /** `0` / empty for a message written by the buyer, an employee id otherwise. */
  id_employee?: string | number | null;
  message?: string;
  date_add?: string;
}

/**
 * Is this failure "the webservice key may not read the thread resources"?
 * PrestaShop answers a resource a key has no permission for with 401 (surfaced
 * as a permission-denied exception since #4459) or 403; a shop without the resource answers
 * 404. All three mean "cannot say", not "no note".
 */
function isThreadResourceInaccessible(error: unknown): boolean {
  if (
    error instanceof PrestashopAuthenticationException ||
    error instanceof PrestashopPermissionDeniedException
  ) {
    return true;
  }
  if (error instanceof PrestashopResourceNotFoundException) {
    return true;
  }
  return error instanceof PrestashopApiException && error.statusCode === 403;
}
