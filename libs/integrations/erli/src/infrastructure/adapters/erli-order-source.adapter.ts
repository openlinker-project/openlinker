/**
 * Erli Order Source Adapter
 *
 * Implements `OrderSourcePort` for Erli (#993). Drives order ingestion off
 * Erli's INBOX event journal:
 *   - `listOrderFeed` reads the unread inbox (≤500), filters the two order
 *     event literals, dedupes per order, maps to neutral `OrderFeedItem`s, and
 *     derives a `nextCursor` from the newest read inbox message id.
 *   - `getOrder` fetches the full order resource, VALIDATES the wire shape, and
 *     translates to `IncomingOrder` via the #994 mapper.
 *
 * ## Ack-on-next-read (the order-loss-safe design — see ADR-025 §1)
 *
 * The inbox is "≤500 UNREAD" — a read-marked (acked) message never returns from
 * a re-read. So acking a message BEFORE its `marketplace.order.sync` job is
 * enqueued would be catastrophic (a crash after the ack but before enqueue loses
 * the order forever). This adapter therefore NEVER acks the messages a
 * `listOrderFeed` call returns. Instead, at the START of each call it marks-read
 * only messages with id `<= input.fromCursor` — those are confirmed BEHIND the
 * last committed cursor, hence already enqueued in a prior poll (core commits the
 * cursor only after a successful enqueue). The current wave is acked by the NEXT
 * poll, once core has committed it into `fromCursor`. Guarantee: at-least-once —
 * a crash between enqueue and the next-poll ack causes a harmless re-read +
 * re-enqueue, deduped downstream by `syncOrderFromSource`'s externalOrderId-keyed
 * upsert. Acking is what bounds the unread window below the 500 cap.
 *
 * ## No PII in logs
 *
 * The inbox/order payloads carry buyer PII. This adapter NEVER logs a payload at
 * any level (no `JSON.stringify(response.data)`); error logs use
 * `(error as Error).message` only, and the per-item skip / ack-failure warns log
 * the inbox message ID only. A malformed wire order raises `ErliApiException`
 * with a FIELD-LEVEL reason and NEVER the raw body in `responseBody`.
 *
 * ## Lifecycle writeback — `OrderStatusWriteback.write` (Half A of #997)
 *
 * Implements the platform-neutral `OrderStatusWriteback` capability (#1157 /
 * #1168 / ADR-027): the lifecycle relay dispatches an {@link OrderLifecycleEvent}
 * through the single `write(event)` contract via `isOrderStatusWriteback`, with
 * no platform-type branching. Mirrors `AllegroOrderSourceAdapter.write`. Each
 * event maps onto Erli's API and reports its per-participant outcome via
 * {@link OrderWritebackResult} — `write` never throws.
 *
 * - **`dispatched`** — mark the order dispatched via
 *   `PATCH /orders/{id}/status { status: 'sent' }` (the enum has no `dispatched`;
 *   `sent` is the dispatch state), then register an external shipment via
 *   `POST /shipping/external` ONLY when a waybill is present.
 * - **`cancelled`** — absolute stock-restore (#1198 / #997 Half A): fetches the
 *   cancelled order, resolves master-authoritative stock per offer from
 *   `IInventoryQueryService.getAvailabilityByVariantIds`, and delegates
 *   absolute-set writes to `ErliOfferManagerAdapter.restoreStockOnCancellation`
 *   (which calls `updateOfferQuantity` and honours the frozen-stock cache).
 *   Reports `unsupported` when either `offerManager` or `inventoryQuery` was not
 *   wired (pre-#1198 callers / tests that don't provide those deps).
 *
 * #992 RELEASE GATE (#1086 review): the endpoint/verb/status token are
 * #992-PROVISIONAL (`erli-fulfillment.types.ts`). To avoid writing to an
 * unconfirmed endpoint on a live order, the `dispatched` write is **opt-in /
 * default OFF** — it reports `unsupported` (surfaced, not silent) unless
 * `OL_ERLI_DISPATCH_WRITEBACK_ENABLED=true`. Enable only once the sandbox
 * confirms the wire shapes (same posture as offer-status-sync, #1063).
 *
 * Tracking inversion (omit-on-absence, §5.4): attach `trackingNumber` ⇔ it is
 * present (a non-Erli carrier with a real waybill); OMIT it when absent (an
 * Erli-managed / `omp_fulfilled` shipment produces no OL-side waybill — Erli
 * generates and owns it server-side). NO `carrier.platformType === 'erli'`
 * guard: the hint is the SHIPPING carrier's type (inpost/dpd/…), never `'erli'`.
 *
 * Identity resolution stays downstream in core (`OrderIngestionService`, #995):
 * this adapter emits RAW external ids only and holds no `IdentifierMappingPort`,
 * exactly as `AllegroOrderSourceAdapter` does.
 *
 * @module libs/integrations/erli/src/infrastructure/adapters
 * @implements {OrderSourcePort}
 * @implements {OrderStatusWriteback}
 * @implements {SourceOptionsReader}
 */
import type {
  DispatchCarrierHint,
  EmbeddedReturnsReader,
  IncomingOrder,
  MappingOption,
  OrderDispatchWindow,
  OrderFeedBootstrap,
  OrderFeedEventType,
  OrderFeedInput,
  OrderFeedItem,
  OrderFeedOutput,
  OrderLifecycleEvent,
  OrderSourcePort,
  OrderStatusWriteback,
  OrderWritebackResult,
  PaymentMethod,
  PlatformPaymentMethodClassifier,
  ReturnSourceReader,
  SourceOptionsReader,
  BuyerReturnCommentReader,
} from '@openlinker/core/orders';
import type { IncomingReturn, ReturnFeedInput, ReturnFeedOutput } from '@openlinker/core/returns';
import { erliReturnKeysOf, mapErliReturn, parseErliReturnKey } from './erli-return.mapper';
import type { BuyerReturnComment } from '@openlinker/core/buyer-messages';
import type { IInventoryQueryService } from '@openlinker/core/inventory';
import type {
  OfferManagerPort,
  OfferStockRestorer,
  OfferStockRestoreTarget,
} from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';
import { addWorkingDays } from '@openlinker/shared/date';
import type { ErliDispatchTime } from '../../domain/types/erli-connection.types';
import type { ErliProductResource } from './erli-product.types';
import {
  classifyErliPaymentMethodCode,
  erliPaymentPath,
  type ErliPaymentRecord,
} from './erli-payment-method';
import { ERLI_PRODUCT_ID_PATTERN, erliProductPath } from '../../erli.constants';
import { ErliApiException } from '../../domain/exceptions/erli-api.exception';
import { ErliOrderDispatchRejectedException } from '../../domain/exceptions/erli-order-dispatch-rejected.exception';
import {
  ERLI_EXTERNAL_SHIPPING_PATH,
  ERLI_VENDORS_REQUIRING_STATUS,
  resolveErliVendor,
  ERLI_OL_TO_ORDER_STATUS,
  erliOrderStatusPath,
  type ErliExternalShipmentBody,
  type ErliOrderStatusBody,
} from './erli-fulfillment.types';
import type { IErliHttpClient } from '../http/erli-http-client.interface';
import type { ErliHttpResponse } from '../http/erli-http-client.types';
import { mapErliOrderToIncomingOrder } from './erli-order.mapper';
import type { ErliOrder, ErliOrderStatus } from './erli-order.types';
import {
  ERLI_INBOX_MARK_READ_PATH,
  ERLI_INBOX_ORDER_CREATED,
  ERLI_INBOX_ORDER_STATUS_CHANGED,
  ERLI_INBOX_PATH,
  erliOrderPath,
  type ErliInboxMarkReadRequest,
  type ErliInboxMessage,
} from './erli-inbox.types';
import {
  ERLI_DELIVERY_METHODS_DICT_PATH,
  ERLI_PRICE_LISTS_DETAILS_PATH,
  type ErliDeliveryMethodDictEntry,
  type ErliPriceListDetails,
} from './erli-delivery.types';

/** The two order-relevant inbox event literals (#992 / Q-INBOX-3). */
const ERLI_ORDER_EVENT_TYPES: ReadonlySet<string> = new Set([
  ERLI_INBOX_ORDER_CREATED,
  ERLI_INBOX_ORDER_STATUS_CHANGED,
]);

const ERLI_ORDER_STATUSES: ReadonlySet<ErliOrderStatus> = new Set<ErliOrderStatus>([
  'pending',
  'purchased',
  'cancelled',
  'returned',
]);

/** Operator-facing labels for the Erli order-status enum (SourceOptionsReader). */
const ERLI_ORDER_STATUS_LABELS: ReadonlyArray<{ value: ErliOrderStatus; label: string }> = [
  { value: 'pending', label: 'Pending' },
  { value: 'purchased', label: 'Purchased' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'returned', label: 'Returned' },
];

export class ErliOrderSourceAdapter
  implements
    OrderSourcePort,
    OrderStatusWriteback,
    SourceOptionsReader,
    OrderFeedBootstrap,
    ReturnSourceReader,
    EmbeddedReturnsReader,
    PlatformPaymentMethodClassifier,
    BuyerReturnCommentReader
{
  private readonly logger = new Logger(ErliOrderSourceAdapter.name);

  /**
   * Shares the per-connection `ErliHttpClient` with the sibling
   * `ErliOfferManagerAdapter` (both built by `ErliAdapterFactory.createAdapters`).
   * No `IdentifierMappingPort`: identity resolution is downstream in core (#995).
   *
   * `offerManager` and `inventoryQuery` power the #1198 `cancelled` stock-restore
   * path. Both are optional so unit-test bootstraps and the pre-#1198 factory
   * callers stay valid; absent means that path reports `unsupported`.
   */
  constructor(
    private readonly connectionId: string,
    private readonly httpClient: IErliHttpClient,
    private readonly offerManager?: OfferManagerPort & OfferStockRestorer,
    private readonly inventoryQuery?: IInventoryQueryService,
    /**
     * Shop-wide default dispatch (handling) time from the connection config
     * (#1776). Used by `deriveDispatchWindow` as the per-line fallback when a
     * per-offer `dispatchTime` isn't readable off `GET /products/{externalId}`.
     * Optional — absent (and no per-offer time) leaves the derived ship-by blank
     * (no fabrication).
     */
    private readonly defaultDispatchTime?: ErliDispatchTime,
    /** The operator's payment map (#3774), read once by the factory. */
    private readonly paymentMethodMap: ReadonlyMap<string, PaymentMethod> = new Map(),
  ) {}

  /**
   * Newest inbox message id, so a fresh connection starts from "now" (#4228).
   * Read-only: this is a plain `GET /inbox` and NEVER marks anything read. The
   * next real poll acks everything up to the seeded cursor, which is intended -
   * those messages are history the operator chose not to import. Only the
   * unread inbox (server cap 500) is visible, so on a very backlogged shop the
   * seed is the newest id within that window. Returns null for an empty inbox.
   */
  async headCursor(): Promise<string | null> {
    const response = await this.httpClient.get<unknown>(ERLI_INBOX_PATH);
    const rawMessages: unknown = response.data;
    if (!Array.isArray(rawMessages)) {
      throw new ErliApiException('Erli inbox response is not an array', response.status);
    }

    let head: string | null = null;
    for (const candidate of rawMessages) {
      const msg = this.validateInboxMessage(candidate);
      if (msg && (head === null || msg.id > head)) {
        head = msg.id;
      }
    }
    return head;
  }

  /**
   * Read Erli's unread inbox and emit neutral `OrderFeedItem`s. Ack-on-next-read:
   * marks-read only messages confirmed behind `input.fromCursor`; NEVER acks the
   * messages this call returns. Returns `fromCursor` unchanged on an empty new
   * wave so the cursor never gets stuck.
   */
  async listOrderFeed(input: OrderFeedInput): Promise<OrderFeedOutput> {
    let response: ErliHttpResponse<unknown>;
    try {
      // `GET /inbox` returns up to 500 unread events as a TOP-LEVEL ARRAY and
      // takes no query params (the unread cap is server-fixed).
      response = await this.httpClient.get<unknown>(ERLI_INBOX_PATH);
    } catch (error) {
      this.logger.error(
        `Failed to list Erli inbox (connection: ${this.connectionId}): ${(error as Error).message}`,
      );
      throw error;
    }

    // Inbox guard — the listing is NOT trusted. A non-array body is a wire-shape
    // failure (field-level reason, no PII body).
    const rawMessages: unknown = response.data;
    if (!Array.isArray(rawMessages)) {
      throw new ErliApiException('Erli inbox response is not an array', response.status);
    }

    // Per-item validation: SKIP (drop + warn, id only) any malformed item. One
    // poisoned item must not abort the whole unread batch.
    const valid: ErliInboxMessage[] = [];
    for (const candidate of rawMessages) {
      const msg = this.validateInboxMessage(candidate);
      if (msg) {
        valid.push(msg);
      }
    }

    const fromCursor = input.fromCursor;

    // Ack the PRIOR wave in ONE call: `POST /inbox/mark-read { lastMessageId }`
    // marks every message with id ≤ fromCursor read, so a single high-water-mark
    // call replaces per-message acks. Erli ids are 24-char ObjectIds — time-
    // ordered and lexicographically sortable — so every comparison is a plain
    // string compare (no numeric zero-pad). Best effort: a failed ack is
    // warn-logged, not fatal (the messages stay unread and re-ack next poll).
    if (fromCursor !== null) {
      await this.markReadUpTo(fromCursor);
    }

    // The NEW wave is EVERY message past the cursor, regardless of type — the
    // cursor (and next poll's ack high-water mark) must advance over consumed
    // non-order events (`productsNeedSync`) too, else a high-id non-order message
    // never gets acked and accumulates against Erli's 500-unread cap, eventually
    // pushing real orders off the listing (PR1079-TECH-01).
    const newWave = valid.filter((msg) => fromCursor === null || msg.id > fromCursor);

    // Only the order-event literals become feed items to enqueue. `orderId` is
    // guaranteed defined here — `validateInboxMessage` requires `payload.id`
    // for these two types — the narrowing filter documents that invariant for
    // the type checker rather than asserting it away.
    const orderEvents = newWave.filter(
      (msg): msg is ErliInboxMessage & { orderId: string } =>
        ERLI_ORDER_EVENT_TYPES.has(msg.type) && msg.orderId !== undefined,
    );

    // Map to neutral feed items, then apply the optional `eventTypes` filter
    // BEFORE dedupe (PR1086 review). Filtering after dedupe can silently drop an
    // order: if both orderCreated + orderStatusChanged are unread for one order,
    // dedupe keeps the newest (→ `updated`); a caller passing
    // `eventTypes: ['created']` would then filter that survivor out while
    // `nextCursor` still advances past it — the order vanishes. Filtering first
    // lets the wanted-type event survive dedupe.
    const mapped: OrderFeedItem[] = orderEvents
      .map((msg) => ({
        externalOrderId: msg.orderId,
        eventType: mapErliInboxEventType(msg.type),
        occurredAt: msg.occurredAt ?? new Date().toISOString(),
        eventKey: msg.id,
        eventId: msg.id,
        raw: { type: msg.type },
      }))
      .filter((item) => !input.eventTypes || input.eventTypes.includes(item.eventType));

    // Dedupe by orderId, keeping the newest surviving event (highest id) —
    // prevents enqueuing two jobs for one order when orderCreated +
    // orderStatusChanged are both unread together.
    const byOrder = new Map<string, OrderFeedItem>();
    for (const item of mapped) {
      const existing = byOrder.get(item.externalOrderId);
      if (!existing || item.eventKey > existing.eventKey) {
        byOrder.set(item.externalOrderId, item);
      }
    }
    const items: OrderFeedItem[] = Array.from(byOrder.values());

    // nextCursor = newest id across the ENTIRE new wave (any type), so consumed
    // non-order messages advance the cursor. Empty new wave → keep fromCursor
    // (never stuck).
    const nextCursor = newWave.reduce<string | null>(
      (max, msg) => (max === null || msg.id > max ? msg.id : max),
      fromCursor,
    );

    return { items, nextCursor };
  }

  /**
   * Hydrate a full Erli order by native id. Validates the wire shape BEFORE the
   * (trusting) #994 mapper; raises `ErliApiException` with a field-level reason
   * on a malformed body (never the raw body — PII). A 404 surfaces as the typed
   * `ErliApiException` the retry classifier already treats as non-retryable, so
   * the sync job fails terminally without a retry-storm (no special handling
   * needed — same propagate-and-classify shape as Allegro).
   */
  /**
   * Erli has no returns feed (#4624): a return exists only inside its order, and
   * the inbox that announces orders is consumed by the order poll. Returns are
   * found by `listReturnIdsForOrder` after each order sync, so this feed is
   * empty and keeps its cursor.
   */
  listReturnFeed(input: ReturnFeedInput): Promise<ReturnFeedOutput> {
    return Promise.resolve({ items: [], nextCursor: input.fromCursor });
  }

  /** The keys of the returns Erli reports inside this order (#4624). */
  async listReturnIdsForOrder(input: { externalOrderId: string }): Promise<string[]> {
    const response = await this.httpClient.get<unknown>(erliOrderPath(input.externalOrderId));
    return erliReturnKeysOf(assertErliOrder(response.data));
  }

  /** One return by its `erli:{orderId}:{index}` key, read from its order (#4624). */
  async getReturn(input: { externalReturnId: string }): Promise<IncomingReturn> {
    const key = parseErliReturnKey(input.externalReturnId);
    if (key === null) {
      throw new ErliApiException(`Not an Erli return key: ${input.externalReturnId}`, 404);
    }
    const response = await this.httpClient.get<unknown>(erliOrderPath(key.orderId));
    const mapped = mapErliReturn(assertErliOrder(response.data), key.index);
    if (mapped === null) {
      throw new ErliApiException(`Erli order ${key.orderId} has no return at ${key.index}`, 404);
    }
    return mapped;
  }

  /**
   * What the buyer wrote when filing a return (#3608). Erli passes no buyer
   * messages; a return's comment and reason code are the only buyer words
   * after the order besides the checkout comment. Read-only.
   */
  async getBuyerReturnComments(input: { externalOrderId: string }): Promise<BuyerReturnComment[]> {
    const response = await this.httpClient.get<unknown>(erliOrderPath(input.externalOrderId));
    const order = assertErliOrder(response.data);
    return (order.returns ?? [])
      .filter((r) => (r.comment?.trim() ?? '') !== '' || typeof r.reason === 'string')
      .map((r) => ({
        text: r.comment?.trim() ?? '',
        reason: r.reason ?? null,
        createdAt: r.created ?? null,
      }));
  }

  async getOrder(input: { externalOrderId: string }): Promise<IncomingOrder> {
    let response;
    try {
      response = await this.httpClient.get<unknown>(erliOrderPath(input.externalOrderId));
    } catch (error) {
      this.logger.error(
        `Failed to fetch Erli order ${input.externalOrderId} (connection: ${this.connectionId}): ${(error as Error).message}`,
      );
      throw error;
    }

    const order = assertErliOrder(response.data);
    const payment = await this.readPayment(order);
    const incoming = mapErliOrderToIncomingOrder(order, payment, this.paymentMethodMap);
    // Ship-by (#1776) is derived HERE, post-mapping, because resolving the
    // authoritative per-offer handling time needs per-offer product GETs (I/O) —
    // the mapper stays pure. Absent inputs leave the window unmapped (no
    // fabrication); the derived window is marked `estimated: true`.
    const dispatchTime = await this.deriveDispatchWindow(order);
    return dispatchTime !== undefined ? { ...incoming, dispatchTime } : incoming;
  }

  /**
   * What Erli itself says a payment `methodCode` means (#3774); see
   * `erli-payment-method.ts`. Cash on delivery has no payment record and is
   * read per order from `delivery.cod`.
   */
  classifyPlatformPaymentMethod(sourcePaymentMethod: string): PaymentMethod {
    return classifyErliPaymentMethodCode(sourcePaymentMethod);
  }

  /**
   * The order's payment record (#3774), which carries PayU's `methodCode`. A COD
   * order has none. Best-effort: a failed read leaves the method `unknown` and
   * never fails the order, which is the answer the order had before this read.
   */
  private async readPayment(order: ErliOrder): Promise<ErliPaymentRecord | undefined> {
    const paymentId = order.payment?.id;
    if (order.delivery.cod || typeof paymentId !== 'number') {
      return undefined;
    }
    try {
      const response = await this.httpClient.get<unknown>(erliPaymentPath(paymentId), {
        queryParams: { type: 'payment' },
      });
      const body = response.data;
      return typeof body === 'object' && body !== null ? (body as ErliPaymentRecord) : undefined;
    } catch (error) {
      this.logger.warn(
        `Erli payment ${String(paymentId)} of order ${order.id} could not be read; ` +
          `its payment method stays unknown (connection: ${this.connectionId}): ${(error as Error).message}`,
      );
      return undefined;
    }
  }

  /**
   * Derive the neutral, ESTIMATED ship-by window (#1776) for an Erli order.
   *
   * Per line, the handling time is the per-offer `dispatchTime` read back from
   * `GET /products/{externalId}` when present, else the connection-wide
   * `defaultDispatchTime` (robust whether or not Erli echoes the per-offer field
   * — absent everywhere ⇒ behaviour == the connection-default derivation, no
   * regression). Each line's deadline is `purchasedAt + handlingTime`; the window
   * takes the MAX (latest) deadline across lines - OL models a single order-level
   * ship-by for one shipment, so the deadline is when EVERY line must have shipped
   * (mirrors Allegro's single order-level `delivery.time.dispatch`). Taking MIN
   * would flag the order overdue before its slowest line's real obligation.
   *
   * Fail-safe / never-fabricate: returns `undefined` (ship-by stays blank) when
   * `purchasedAt` is missing/unparseable, or when ANY line has no resolvable
   * handling time (no per-offer value AND no connection default). A per-offer GET
   * failure degrades that line to the connection default rather than failing
   * ingestion.
   *
   * Handling-time drift (#1776): the window is recomputed from the offer's
   * CURRENT handling time on every `getOrder`, not snapshotted at purchase time
   * (matches the "re-derive on every persist" convention elsewhere in core). So
   * editing a listing's handling time after an order is in flight retroactively
   * shifts that order's `dispatchByAt` on the next reconciliation pull, with no
   * operator signal that it moved - a known limitation for the pending rider/CTA
   * follow-up in this epic, not a regression.
   */
  private async deriveDispatchWindow(order: ErliOrder): Promise<OrderDispatchWindow | undefined> {
    const purchasedAt = order.purchasedAt;
    if (!purchasedAt) {
      return undefined;
    }
    const from = new Date(purchasedAt);
    if (Number.isNaN(from.getTime())) {
      return undefined;
    }
    if (order.items.length === 0) {
      return undefined;
    }

    // Resolve the per-offer handling times concurrently, deduped by offer id so
    // split lines sharing an offer id issue a single GET. Only the distinct-id
    // network calls are parallelised; the deadline fold below stays sequential
    // (pure, order-independent).
    const distinctOfferIds = [...new Set(order.items.map((item) => item.externalId))];
    const handlingCache = new Map<string, ErliDispatchTime | undefined>();
    await Promise.all(
      distinctOfferIds.map(async (offerId) => {
        handlingCache.set(offerId, await this.fetchOfferDispatchTime(offerId));
      }),
    );

    let maxDeadline: Date | undefined;
    for (const item of order.items) {
      const handling = handlingCache.get(item.externalId) ?? this.defaultDispatchTime;
      if (!handling) {
        // Guard: a line with no resolvable handling time ⇒ never fabricate.
        return undefined;
      }

      const deadline = computeErliDispatchDeadline(from, handling);
      if (maxDeadline === undefined || deadline.getTime() > maxDeadline.getTime()) {
        maxDeadline = deadline;
      }
    }

    if (maxDeadline === undefined) {
      return undefined;
    }
    return { from: from.toISOString(), to: maxDeadline.toISOString(), estimated: true };
  }

  /**
   * Read a single offer's per-offer `dispatchTime` off `GET /products/{externalId}`
   * (#1776). Only OL-managed ids (matching {@link ERLI_PRODUCT_ID_PATTERN}) are
   * fetched — a non-matching id (e.g. a pre-existing Erli listing) returns
   * `undefined` so the caller falls back to the connection default. A GET failure
   * is warn-logged (no PII / id) and degrades to `undefined` (connection default)
   * rather than failing ingestion.
   */
  private async fetchOfferDispatchTime(offerId: string): Promise<ErliDispatchTime | undefined> {
    if (!ERLI_PRODUCT_ID_PATTERN.test(offerId)) {
      return undefined;
    }
    try {
      const res = await this.httpClient.get<ErliProductResource>(erliProductPath(offerId));
      return res.data?.dispatchTime;
    } catch (error) {
      this.logger.warn(
        `Failed to read Erli per-offer dispatch time for ship-by estimate — ` +
          `falling back to connection default (connection: ${this.connectionId}): ${(error as Error).message}`,
      );
      return undefined;
    }
  }

  // ── SourceOptionsReader (#1738) ──────────────────────────────────────────
  // Populates the source-side dropdowns of the connection-mappings page
  // (`MappingOptionsController` narrows via `isSourceOptionsReader`). Mirrors
  // the Allegro shape: statuses + payment methods are static documented
  // vocabularies; delivery methods are the only live lookup.

  /** Static list from the documented Erli order-status enum (`erli-order.types.ts`). */
  listOrderStatuses(): Promise<MappingOption[]> {
    return Promise.resolve(ERLI_ORDER_STATUS_LABELS.map(({ value, label }) => ({ value, label })));
  }

  /**
   * Erli exposes no payment-method vocabulary — payment is derivable only from
   * the `delivery.cod` boolean on orders (see `derivePaymentStatus` in the
   * mapper). The two derivable values are surfaced so operators can still map
   * COD vs online if a destination needs it.
   */
  listPaymentMethods(): Promise<MappingOption[]> {
    return Promise.resolve([
      { value: 'online', label: 'Online payment' },
      { value: 'cod', label: 'Cash on delivery' },
    ]);
  }

  /**
   * Live lookup: the shop's ACTIVE delivery methods — the intersection of the
   * seller's price lists (`GET /delivery/priceListsDetails`, the methods orders
   * can actually arrive with) and the platform dictionary
   * (`GET /dictionaries/deliveryMethods`, the labels). Returned `value`s are the
   * same tokens Erli stamps on orders as `delivery.typeId`, i.e. the routing-rule
   * lookup keys. A method missing from the dictionary keeps its raw id as the
   * label (best-effort). Deduped by value; price-list order preserved.
   */
  async listDeliveryMethods(): Promise<MappingOption[]> {
    const [priceLists, dictionary] = await Promise.all([
      this.fetchPriceListDetails(),
      this.fetchDeliveryMethodDictionary(),
    ]);

    const labelById = new Map(dictionary.map((entry) => [entry.id, entry.name]));

    const options: MappingOption[] = [];
    const seen = new Set<string>();
    for (const priceList of priceLists) {
      for (const price of priceList.prices ?? []) {
        const methodId = price.deliveryMethod?.id;
        if (!methodId || seen.has(methodId)) {
          continue;
        }
        seen.add(methodId);
        options.push({ value: methodId, label: labelById.get(methodId) ?? methodId });
      }
    }

    if (options.length === 0) {
      this.logger.warn(
        `Erli returned no active delivery methods for connection ${this.connectionId} — ` +
          `listDeliveryMethods is empty. Operator likely needs to configure a price list first.`,
      );
    }
    return options;
  }

  /** `GET /delivery/priceListsDetails` with an array-shape guard (no PII bodies logged). */
  private async fetchPriceListDetails(): Promise<ErliPriceListDetails[]> {
    const response = await this.httpClient.get<unknown>(ERLI_PRICE_LISTS_DETAILS_PATH);
    if (!Array.isArray(response.data)) {
      throw new ErliApiException(
        'Erli price-lists-details response is not an array',
        response.status,
      );
    }
    return response.data as ErliPriceListDetails[];
  }

  /** `GET /dictionaries/deliveryMethods` with an array-shape guard; drops malformed entries. */
  private async fetchDeliveryMethodDictionary(): Promise<ErliDeliveryMethodDictEntry[]> {
    const response = await this.httpClient.get<unknown>(ERLI_DELIVERY_METHODS_DICT_PATH);
    if (!Array.isArray(response.data)) {
      throw new ErliApiException(
        'Erli delivery-methods dictionary response is not an array',
        response.status,
      );
    }
    return (response.data as ErliDeliveryMethodDictEntry[]).filter(
      (entry) => typeof entry?.id === 'string' && typeof entry?.name === 'string',
    );
  }

  /**
   * `OrderStatusWriteback` (#1157 / #1168 / ADR-027; mirrors
   * `AllegroOrderSourceAdapter.write`). The single event-as-data writeback the
   * lifecycle relay dispatches through. Reports the per-participant outcome via
   * `OrderWritebackResult` and NEVER throws.
   *
   * - `dispatched` → `markDispatched` (PATCH status `sent` + optional waybill).
   *   #992-gated default-OFF: when the gate is off, reported `unsupported`
   *   (surfaced, not a silent success) so the relay/operator sees nothing was
   *   propagated to the live order. A write failure is reported `rejected`.
   * - `cancelled` → absolute stock-restore (#1198 / #997 Half A): fetches the
   *   order to read its line items, resolves master-authoritative stock per variant
   *   via `inventoryQuery`, and delegates absolute-set writes to `offerManager`
   *   (`ErliOfferManagerAdapter.restoreStockOnCancellation` → `updateOfferQuantity`,
   *   which already honours the frozen-stock cache). Reports `unsupported` when
   *   either `offerManager` or `inventoryQuery` is absent (pre-wired callers and
   *   tests that don't set up those deps), `applied` on success, `rejected` on any
   *   error (order-fetch failure, inventory-read failure, or stock-write failure).
   * - `delivered` / `in-progress` (#3526) → DECLINED (`unsupported`).
   *   `erli-fulfillment.types.ts`'s own `ERLI_OL_TO_ORDER_STATUS` docblock
   *   already records this: Erli's order-status enum is
   *   `pending | purchased | cancelled | returned` — no `delivered` member at
   *   all, and "processing" is already the ordinary `purchased` state with no
   *   distinct status to push for it.
   *
   * `externalOrderId` is resolved upstream by the relay (this adapter does no
   * identifier mapping). Log hygiene: NEVER log `trackingNumber` / `externalOrderId`
   * at info/warn (waybill = PII); error wrapping is message-only.
   */
  async write(event: OrderLifecycleEvent): Promise<OrderWritebackResult> {
    switch (event.type) {
      case 'delivered':
      case 'paid': {
        // #3963: a marketplace is where a payment comes FROM; never a target.
        return {
          outcome: 'unsupported',
          detail: 'Erli is the source of the payment; nothing to write back',
        };
      }
      case 'in-progress': {
        return {
          outcome: 'unsupported',
          detail: `Erli order-status enum has no '${event.type}' member`,
        };
      }

      // The cancel reason stays in OpenLinker (#3540): Erli has no confirmed cancel
      // call, only the stock restore below, so `event.reason` has no field to ride.
      case 'cancelled': {
        if (!this.offerManager || !this.inventoryQuery) {
          return {
            outcome: 'unsupported',
            detail:
              'Erli cancelled stock-restore is not wired: offerManager or inventoryQuery is absent.',
          };
        }
        try {
          await this.restockOnCancellation(
            event.externalOrderId,
            this.offerManager,
            this.inventoryQuery,
          );
          // `stock-only`, not `channel` (#3540): Erli's order-status enum lists
          // `cancelled`, but its write is unconfirmed (the same #992 provisional
          // state that gates the `sent` push above) and no cancel endpoint is
          // documented anywhere in this package or ADR-025. Calling an
          // unconfirmed endpoint against a live buyer order is the wrong risk to
          // take, so OL does the part it can verify - restoring stock - and says
          // so, letting an operator-facing surface avoid claiming that Erli was
          // told. Revisit when #992 confirms the status write.
          return {
            outcome: 'applied',
            scope: 'stock-only',
            detail: 'Stock restored; Erli has no confirmed cancel call, so the order stays open there.',
          };
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          this.logger.warn(
            `OrderStatusWriteback 'cancelled' (stock-restore) rejected for Erli order ` +
              `(connection: ${this.connectionId}): ${detail}`,
          );
          return { outcome: 'rejected', detail };
        }
      }

      case 'dispatched': {
        // #992 release gate (#1086 review): the writeback wire shapes
        // (PATCH /orders/{id}/status {status:'sent'} + POST /shipping/external) are
        // PROVISIONAL until the #992 sandbox confirms them. Default OFF so OL never
        // writes to an unconfirmed endpoint on a LIVE order; opt in only once #992
        // lands (mirrors the offer-status-sync opt-in posture, #1063). Reporting
        // `unsupported` (not `applied`) surfaces the skip to the operator.
        if (process.env.OL_ERLI_DISPATCH_WRITEBACK_ENABLED !== 'true') {
          this.logger.warn(
            `Erli dispatch writeback skipped — gated OFF until #992 ` +
              `(set OL_ERLI_DISPATCH_WRITEBACK_ENABLED=true to enable) [connectionId=${this.connectionId}]`,
          );
          return {
            outcome: 'unsupported',
            detail:
              'Erli dispatch writeback is gated OFF until #992 (OL_ERLI_DISPATCH_WRITEBACK_ENABLED).',
          };
        }

        try {
          await this.markDispatched(event.externalOrderId, event.trackingNumber, event.carrier);
          return { outcome: 'applied' };
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          // No PII: connectionId only, never order id / waybill.
          this.logger.warn(
            `OrderStatusWriteback 'dispatched' rejected for Erli order (connection: ${this.connectionId}): ${detail}`,
          );
          return { outcome: 'rejected', detail };
        }
      }

      default: {
        // Unreachable in-tree: the binding is the compile break when an
        // `OrderLifecycleEvent` member is added without an arm here (#2286);
        // the return keeps an out-of-tree caller on a surfaced no-op
        // (ADR-055 forward-compat).
        const unhandled: never = event;
        return {
          outcome: 'unsupported',
          detail: `unsupported order lifecycle event: ${JSON.stringify(unhandled)}`,
        };
      }
    }
  }

  /**
   * Fetch the order, resolve master-authoritative stock per variant, and issue
   * absolute-set stock-restore writes via the shared offer-manager reference.
   *
   * Why this does not delegate to the core `OfferStockRestoreService`:
   * The relay delivers only `externalOrderId` (no `internalOrderId`), so the
   * core service's `getOrderRecord(internalOrderId)` path is unavailable here.
   * Additionally, Erli ID duality — `item.externalId` is simultaneously the OL
   * internal variant id (inventory key) AND the Erli offer path key — eliminates
   * both the `identifier_mappings` lookup and the `offer_mappings` lookup that
   * `OfferStockRestoreService` performs. Fetching the raw order and reading
   * directly from `getAvailabilityByVariantIds` is therefore shorter, and the
   * two code paths are mutually exclusive: the relay fires only when the
   * destination (PrestaShop) cancels and the relay propagates back to Erli;
   * the core service fires via the `marketplace.offer.stockRestore` job for
   * buyer-initiated inbox cancellations where `internalOrderId` is known.
   *
   * Absolute-set semantics: master is authoritative including 0, so a sold-out
   * variant restores to 0 rather than being backfilled. The frozen-stock check
   * lives inside `updateOfferQuantity` (via `restoreStockOnCancellation`) and
   * silently skips seller-frozen offers — consistent with ADR-025 §4b.
   *
   * Throws on order-fetch failure, inventory-read failure, or write failure.
   * `write('cancelled')` catches and maps to `rejected`.
   */
  private async restockOnCancellation(
    externalOrderId: string,
    offerManager: OfferManagerPort & OfferStockRestorer,
    inventoryQuery: IInventoryQueryService,
  ): Promise<void> {
    // 1. Fetch the order to learn which offer IDs need restocking.
    let response: ErliHttpResponse<unknown>;
    try {
      response = await this.httpClient.get<unknown>(erliOrderPath(externalOrderId));
    } catch (error) {
      throw new Error(
        `Failed to fetch Erli order for stock-restore: ${(error as Error).message}`,
      );
    }
    const order = assertErliOrder(response.data);

    // Collect unique OL-managed offer IDs. Dedupe across items (split-line
    // quantities) and filter to only `ol_variant_*` IDs — items whose
    // `externalId` doesn't match the pattern were not created by OL (e.g.
    // pre-existing Erli listings) and must be skipped rather than causing
    // `productPath` to throw `ErliConfigException` for the whole restore.
    const offerIds = [...new Set(order.items.map((item) => item.externalId))]
      .filter((id) => ERLI_PRODUCT_ID_PATTERN.test(id));
    if (offerIds.length === 0) {
      return;
    }

    // 2. Resolve master-authoritative stock per variant. Key by `productVariantId`
    //    — output order is NOT guaranteed to match input order, so positional
    //    indexing would silently assign wrong quantities. `?? 0` is the zero-fill
    //    safety net for any variant id the service doesn't return a row for.
    //    Deliberately still `totalAvailable` and not the additive
    //    `availableToPromise` (#2323): moving this adapter's restore onto the
    //    availability seam is a behaviour change to a plugin, out of scope for
    //    the core rewire, and is tracked with the rest of the reservation work.
    const availability = await inventoryQuery.getAvailabilityByVariantIds(offerIds);
    const stockByVariantId = new Map(
      availability.map((row) => [row.productVariantId, row.totalAvailable]),
    );

    // 3. Build restore targets and dispatch via the shared offer-manager reference.
    //    Absolute-set: master is authoritative including 0.
    const targets: OfferStockRestoreTarget[] = offerIds.map((offerId) => ({
      externalOfferId: offerId,
      quantity: stockByVariantId.get(offerId) ?? 0,
    }));
    await offerManager.restoreStockOnCancellation(targets);
  }

  /**
   * Mark the order dispatched (PATCH status `sent`) and register the external
   * shipment when a waybill is present. Throws `ErliOrderDispatchRejectedException`
   * on a non-idempotent failure; `write` catches it and reports `rejected`.
   *
   * Tracking inversion (omit-on-absence, §5.4): a non-Erli carrier with a real
   * waybill → register; an Erli-managed / `omp_fulfilled` shipment (no waybill) →
   * omit (Erli owns the waybill server-side). NO `carrier.platformType === 'erli'`
   * guard — the hint is the SHIPPING carrier's type, never `'erli'`.
   */
  private async markDispatched(
    externalOrderId: string,
    trackingNumber?: string,
    carrier?: DispatchCarrierHint,
  ): Promise<void> {
    // 1. Mark dispatched via the order status enum: PATCH /orders/{id}/status
    //    { status: 'sent' }. The OL-lifecycle→Erli-status map is the single
    //    source of the dispatch token. A 409 (stale revision / already sent) is
    //    treated as success for idempotency.
    const statusBody: ErliOrderStatusBody = { status: ERLI_OL_TO_ORDER_STATUS.dispatched };
    try {
      await this.httpClient.patch(erliOrderStatusPath(externalOrderId), statusBody);
    } catch (error) {
      if (this.isAlreadyDispatchedOrStale(error)) {
        this.logger.debug(
          `Erli order status already sent / stale revision — treating as success (connection: ${this.connectionId})`,
        );
      } else {
        throw this.toDispatchRejected(error, 'mark Erli order sent');
      }
    }

    // 2. Register the external shipment ONLY when a waybill is present
    //    (omit-on-absence, §5.4) via POST /shipping/external. Erli requires a
    //    `vendor` per entry, so we register only when the carrier hint also
    //    carries a platformType (a real non-Erli shipment always does). Absent
    //    tracking is the natural Erli-managed case - nothing to register. A
    //    broker's platformType is not an Erli vendor, so the real carrier wins
    //    when Erli has a token for it (#4496).
    const vendor = resolveErliVendor(carrier);
    if (trackingNumber && vendor) {
      // Body is an ARRAY of shipment entries (#992).
      const shipmentBody: ErliExternalShipmentBody[] = [
        {
          vendor,
          orderId: externalOrderId,
          trackingNumber,
          ...(ERLI_VENDORS_REQUIRING_STATUS.has(vendor) ? { status: 'sent' as const } : {}),
        },
      ];
      try {
        await this.httpClient.post(ERLI_EXTERNAL_SHIPPING_PATH, shipmentBody, { idempotent: true });
      } catch (error) {
        // A 409 here means the shipment is already registered — e.g. a retry after
        // a partial success where the status PATCH landed but this POST's response
        // was lost. Treat it as success so the job converges instead of failing
        // permanently while the shipment is in fact registered (PR1082-TECH-03).
        if (this.isAlreadyDispatchedOrStale(error)) {
          this.logger.debug(
            `Erli external shipment already registered / stale revision — treating as success (connection: ${this.connectionId})`,
          );
        } else {
          throw this.toDispatchRejected(error, 'register external shipment on Erli order');
        }
      }
    }
  }

  /**
   * Treat a 409 as an idempotent success — the guarded step already happened
   * (order already sent, or external shipment already registered) or hit a stale
   * optimistic-lock revision. Keyed STRICTLY on the 409 status: an `/already/i`
   * message match would also swallow genuine non-409 validation failures whose
   * message happens to contain "already" (PR1082-TECH-02).
   */
  private isAlreadyDispatchedOrStale(error: unknown): boolean {
    return error instanceof ErliApiException && error.statusCode === 409;
  }

  /**
   * Wrap a dispatch-writeback failure in the typed rejection. Message is the
   * static context only — NEVER the order id or waybill (PII / log hygiene).
   */
  private toDispatchRejected(error: unknown, context: string): Error {
    if (error instanceof ErliApiException) {
      return new ErliOrderDispatchRejectedException(`Failed to ${context}: ${error.message}`);
    }
    return error instanceof Error ? error : new Error(String(error));
  }

  /**
   * Ack every inbox message up to (and including) `lastMessageId` via
   * `POST /inbox/mark-read { lastMessageId }` (#992). One high-water-mark call
   * per poll. Best effort: a failed ack is warn-logged (no PII) and not fatal —
   * the messages stay unread and are re-acked next poll.
   */
  private async markReadUpTo(lastMessageId: string): Promise<void> {
    const body: ErliInboxMarkReadRequest = { lastMessageId };
    try {
      await this.httpClient.post(ERLI_INBOX_MARK_READ_PATH, body, { idempotent: true });
    } catch (error) {
      this.logger.warn(
        `Failed to mark Erli inbox read up to a prior cursor (connection: ${this.connectionId}): ${(error as Error).message}`,
      );
    }
  }

  /**
   * Validate + normalise one raw inbox item. The wire item is
   * `{ id, shopId, created, read, type, payload }` (#992); the order id lives in
   * `payload.id` and the timestamp in `created`. Returns the normalised message
   * when it carries a string `id` and a non-empty `type`; otherwise drops it
   * with a warn (id only when available) and returns `null`.
   *
   * `payload.id` is required ONLY for the two order-event types
   * (`orderCreated`/`orderStatusChanged`) — those need an order id to become a
   * feed item. Non-order types (`productsNeedSync` and any future/unknown
   * type) pass through with `orderId: undefined`: the real wire never carries
   * a `payload.id` for `productsNeedSync`, and requiring one dropped the
   * message from `valid` entirely, which stalled `nextCursor` on it forever —
   * every poll re-fetched and re-warned on the same stuck message (confirmed
   * live during #1322 manual E2E; see the "no starvation" cursor-advance logic
   * in `listOrderFeed`, which depends on non-order messages surviving here).
   */
  private validateInboxMessage(candidate: unknown): ErliInboxMessage | null {
    if (typeof candidate !== 'object' || candidate === null) {
      this.logger.warn(
        `Skipping malformed Erli inbox item (not an object) (connection: ${this.connectionId})`,
      );
      return null;
    }
    const c = candidate as Record<string, unknown>;
    const id = typeof c.id === 'string' ? c.id : undefined;
    if (!id) {
      this.logger.warn(
        `Skipping malformed Erli inbox item: missing string id (connection: ${this.connectionId})`,
      );
      return null;
    }
    if (typeof c.type !== 'string' || c.type.length === 0) {
      this.logger.warn(
        `Skipping malformed Erli inbox message ${id}: missing string type (connection: ${this.connectionId})`,
      );
      return null;
    }
    const payload =
      typeof c.payload === 'object' && c.payload !== null
        ? (c.payload as Record<string, unknown>)
        : undefined;
    const orderId = payload && typeof payload.id === 'string' ? payload.id : undefined;
    if (!orderId && ERLI_ORDER_EVENT_TYPES.has(c.type)) {
      this.logger.warn(
        `Skipping malformed Erli inbox message ${id}: missing payload.id (connection: ${this.connectionId})`,
      );
      return null;
    }
    return {
      id,
      orderId,
      type: c.type,
      occurredAt: typeof c.created === 'string' ? c.created : undefined,
      read: typeof c.read === 'boolean' ? c.read : undefined,
    };
  }
}

/** Map the known Erli inbox event literals onto the neutral `OrderFeedEventType`. */
function mapErliInboxEventType(type: string): OrderFeedEventType {
  return type === ERLI_INBOX_ORDER_CREATED ? 'created' : 'updated';
}

/**
 * Pure ship-by deadline (#1776): `from + handlingTime`.
 *
 * Unit semantics:
 *  - `day` (Erli's default unit): add `period` Polish WORKING days — weekends
 *    AND PL public holidays skipped, day boundaries anchored at Europe/Warsaw
 *    (see `@openlinker/shared/date`).
 *  - `hour`: add `period` calendar hours.
 *  - `month`: add `period` calendar months.
 */
function computeErliDispatchDeadline(from: Date, handling: ErliDispatchTime): Date {
  const { period, unit } = handling;
  switch (unit ?? 'day') {
    case 'hour': {
      const to = new Date(from);
      to.setUTCHours(to.getUTCHours() + period);
      return to;
    }
    case 'month': {
      const to = new Date(from);
      to.setUTCMonth(to.getUTCMonth() + period);
      return to;
    }
    case 'day':
    default:
      return addWorkingDays(from, period);
  }
}

/**
 * Runtime guard over the wire order before the trusting #994 mapper. Validates
 * exactly the fields the mapper dereferences without its own guards; on failure
 * throws `ErliApiException` with a FIELD-LEVEL reason and NO raw body (PII).
 * Shapes verified against the live Erli API (#992): `user.email`, `items[]`,
 * `delivery.cod`, integer `totalPrice` — no `buyer`/`lineItems`/`totals`.
 */
function assertErliOrder(body: unknown): ErliOrder {
  if (typeof body !== 'object' || body === null) {
    throw new ErliApiException('Erli order: response body is not an object');
  }
  const o = body as Record<string, unknown>;

  if (typeof o.id !== 'string' || o.id.length === 0) {
    throw new ErliApiException('Erli order: id missing or not a string');
  }
  if (typeof o.status !== 'string' || !ERLI_ORDER_STATUSES.has(o.status as ErliOrderStatus)) {
    throw new ErliApiException(`Erli order ${o.id}: status invalid`);
  }

  const user = o.user;
  if (typeof user !== 'object' || user === null) {
    throw new ErliApiException(`Erli order ${o.id}: user missing`);
  }
  if (typeof (user as Record<string, unknown>).email !== 'string') {
    throw new ErliApiException(`Erli order ${o.id}: user.email not a string`);
  }

  const items = o.items;
  if (!Array.isArray(items)) {
    throw new ErliApiException(`Erli order ${o.id}: items missing`);
  }
  items.forEach((item, idx) => assertItem(o.id as string, item, idx));

  const delivery = o.delivery;
  if (typeof delivery !== 'object' || delivery === null) {
    throw new ErliApiException(`Erli order ${o.id}: delivery missing`);
  }
  if (typeof (delivery as Record<string, unknown>).cod !== 'boolean') {
    throw new ErliApiException(`Erli order ${o.id}: delivery.cod not a boolean`);
  }

  if (typeof o.totalPrice !== 'number') {
    throw new ErliApiException(`Erli order ${o.id}: totalPrice not a number`);
  }

  // Timestamps are optional but, when present, the mapper passes them through to
  // the neutral ISO-string date fields; reject a present-but-non-string value
  // here rather than leaking a malformed type downstream.
  for (const field of ['purchasedAt', 'created', 'updated'] as const) {
    if (o[field] !== undefined && typeof o[field] !== 'string') {
      throw new ErliApiException(`Erli order ${o.id}: ${field} present but not a string`);
    }
  }

  return body as ErliOrder;
}

/** Validate the line-item fields the mapper dereferences (externalId/qty/unitPrice/name). */
function assertItem(orderId: string, item: unknown, idx: number): void {
  if (typeof item !== 'object' || item === null) {
    throw new ErliApiException(`Erli order ${orderId}: items[${idx}] not an object`);
  }
  const i = item as Record<string, unknown>;
  if (typeof i.externalId !== 'string') {
    throw new ErliApiException(`Erli order ${orderId}: items[${idx}].externalId not a string`);
  }
  if (typeof i.quantity !== 'number') {
    throw new ErliApiException(`Erli order ${orderId}: items[${idx}].quantity not a number`);
  }
  if (typeof i.unitPrice !== 'number') {
    throw new ErliApiException(`Erli order ${orderId}: items[${idx}].unitPrice not a number`);
  }
  if (typeof i.name !== 'string') {
    throw new ErliApiException(`Erli order ${orderId}: items[${idx}].name not a string`);
  }
}
