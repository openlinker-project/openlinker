/**
 * PrestaShop buyer messaging (#3608)
 *
 * Reads the shop's customer threads (`customer_threads` + `customer_messages`)
 * as buyer conversations and answers them through the OpenLinker module, which
 * writes the reply as a shop employee and sends the shop's own reply email.
 *
 * What is left out, deliberately:
 * - private messages (`private = 1`): staff notes, never the buyer's words;
 * - the checkout note: the first buyer message written with the order is
 *   already shown as the buyer note (#3538), so a thread holding only that
 *   message is not a conversation;
 * - files: a buyer's attachment is listed by name only (the webservice does
 *   not serve the file), and replies carry no files.
 *
 * Read state: PrestaShop marks a message read per employee view; OpenLinker
 * reports a thread unread when its last message is the buyer's and the shop
 * has it unread, and does not write the shop's flag (`markBuyerThreadRead`
 * resolves without a call).
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters
 */
import { decodeHtmlNoteText } from '@openlinker/core/orders';
import { prestashopShopTimeToIso } from './prestashop-shop-time';
import {
  BuyerMessageRefusedError,
  BuyerMessagesAccessMissingError,
  type BuyerReplyCommand,
  type BuyerReplyLimits,
  type BuyerReplyResult,
  type BuyerThreadContents,
  type BuyerThreadFeedInput,
  type BuyerThreadFeedOutput,
  type BuyerThreadRef,
  type IncomingBuyerMessage,
  type IncomingBuyerThread,
} from '@openlinker/core/buyer-messages';
import { Logger } from '@openlinker/shared/logging';

import { PrestashopApiException } from '../../domain/exceptions/prestashop-api.exception';
import { PrestashopAuthenticationException } from '../../domain/exceptions/prestashop-authentication.exception';
import { PrestashopOlModuleException } from '../../domain/exceptions/prestashop-ol-module.exception';
import type { IPrestashopWebserviceClient } from '../http/prestashop-webservice.client.interface';
import { readAllPrestashopResourcePages } from '../http/prestashop-paged-read';

/** What the OpenLinker module endpoint answers for a reply. */
export interface PrestashopBuyerReplyPort {
  postBuyerMessage(input: {
    idCustomerThread: number;
    message: string;
  }): Promise<{ idCustomerMessage: number; dateAdd: string | null; mailSent: boolean }>;
}

interface CustomerThreadRow {
  id: string | number;
  id_order?: string | number;
  id_product?: string | number;
  status?: string;
  email?: string;
  date_add?: string;
  date_upd?: string;
}

interface CustomerMessageRow {
  id: string | number;
  id_customer_thread?: string | number;
  id_employee?: string | number | null;
  message?: string;
  file_name?: string | null;
  private?: string | number;
  read?: string | number;
  date_add?: string;
}

interface OrderDateRow {
  id: string | number;
  date_add?: string;
}

/** How long after the order a buyer message still counts as the checkout note (as #3538). */
const CHECKOUT_NOTE_WINDOW_MS = 10 * 60 * 1000;
/** The first read of a connection looks this far back. */
const FIRST_READ_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * `date_upd` is the shop's wall clock in its own timezone, which OpenLinker
 * does not know; the lower bound is pulled back a day so no timezone can skip
 * a thread. Upserts are idempotent, so re-reading costs nothing but a request.
 */
const TIMEZONE_OVERLAP_MS = 24 * 60 * 60 * 1000;
const PREVIEW_LENGTH = 160;
const REPLY_MAX_LENGTH = 5000;

export class PrestashopBuyerMessaging {
  private readonly logger = new Logger(PrestashopBuyerMessaging.name);
  private shopTimeZone: Promise<string | null> | null = null;

  constructor(
    private readonly connectionId: string,
    private readonly http: IPrestashopWebserviceClient,
    private readonly replies: PrestashopBuyerReplyPort | null
  ) {}

  async listBuyerThreads(input: BuyerThreadFeedInput): Promise<BuyerThreadFeedOutput> {
    const offset = readOffset(input.fromCursor);
    const since = input.since ? Date.parse(input.since) : Number.NaN;
    const from = Number.isNaN(since)
      ? Date.now() - FIRST_READ_LOOKBACK_MS
      : since - TIMEZONE_OVERLAP_MS;
    const limit = input.limit > 0 ? input.limit : 50;
    const threads = await this.guard(() =>
      this.http.listResources<CustomerThreadRow>(
        'customer_threads',
        { updatedAfter: toShopWallClock(from), sort: ['date_upd_ASC', 'id_ASC'] },
        limit,
        offset
      )
    );
    const items = await this.toThreads(threads);
    return {
      threads: items,
      nextCursor:
        threads.length < limit ? null : JSON.stringify({ offset: offset + threads.length }),
    };
  }

  async getBuyerThread(ref: BuyerThreadRef): Promise<BuyerThreadContents> {
    const rows = await this.guard(() =>
      this.http.listResources<CustomerThreadRow>(
        'customer_threads',
        { ids: [ref.externalThreadId] },
        1,
        0
      )
    );
    const row = rows[0];
    if (!row)
      throw new BuyerMessageRefusedError(
        `Customer thread ${ref.externalThreadId} no longer exists`
      );
    const [messages, orderDates, zone] = await Promise.all([
      this.readMessages([String(row.id)]),
      this.readOrderDates([row]),
      this.timeZone(),
    ]);
    const own = this.conversation(row, messages, orderDates);
    return {
      thread: this.toThread(row, own, zone),
      messages: own.map((m) => toMessage(m, zone)),
    };
  }

  /** The shop keeps its own read flag per employee view; OpenLinker does not write it. */
  async markBuyerThreadRead(_ref: BuyerThreadRef): Promise<void> {
    return Promise.resolve();
  }

  buyerReplyLimits(): BuyerReplyLimits {
    return { maxTextLength: REPLY_MAX_LENGTH, attachments: null };
  }

  async replyToBuyer(command: BuyerReplyCommand): Promise<BuyerReplyResult> {
    if (!this.replies) {
      throw new BuyerMessageRefusedError(
        'The OpenLinker module is not set up for this shop, so a reply cannot be sent from OpenLinker.'
      );
    }
    if (command.files.length > 0) {
      throw new BuyerMessageRefusedError('PrestaShop replies from OpenLinker carry no files.');
    }
    try {
      const result = await this.replies.postBuyerMessage({
        idCustomerThread: Number(command.externalThreadId),
        message: command.text,
      });
      if (!result.mailSent) {
        this.logger.warn(
          `PrestaShop saved the reply in thread ${command.externalThreadId} but did not send the reply email ` +
            `(connection ${this.connectionId}).`
        );
      }
      return {
        externalMessageId: String(result.idCustomerMessage),
        sentAt: result.dateAdd ? prestashopShopTimeToIso(result.dateAdd, await this.timeZone()) : null,
        buyerEmailed: result.mailSent,
      };
    } catch (error) {
      if (error instanceof BuyerMessageRefusedError) throw error;
      const reason = error instanceof PrestashopOlModuleException ? error.reason ?? '' : '';
      if (reason === 'thread-not-found') {
        throw new BuyerMessageRefusedError('The thread no longer exists in the shop.');
      }
      if (reason === 'http-404') {
        throw new BuyerMessageRefusedError(
          'The OpenLinker module in the shop is older than 1.12.0. Update it to reply from OpenLinker.'
        );
      }
      if (['message-not-valid', 'invalid-fields', 'no-employee'].includes(reason)) {
        throw new BuyerMessageRefusedError(reason);
      }
      throw error;
    }
  }

  private async toThreads(rows: CustomerThreadRow[]): Promise<IncomingBuyerThread[]> {
    if (rows.length === 0) return [];
    const [messages, orderDates, zone] = await Promise.all([
      this.readMessages(rows.map((r) => String(r.id))),
      this.readOrderDates(rows),
      this.timeZone(),
    ]);
    return rows.flatMap((row) => {
      const own = this.conversation(row, messages, orderDates);
      return own.length === 0 ? [] : [this.toThread(row, own, zone)];
    });
  }

  /** The thread's public messages, oldest first, without the checkout note. */
  private conversation(
    row: CustomerThreadRow,
    messages: CustomerMessageRow[],
    orderDates: Map<string, string>
  ): CustomerMessageRow[] {
    const own = messages
      .filter(
        (m) => String(m.id_customer_thread) === String(row.id) && Number(m.private ?? 0) !== 1
      )
      .sort(
        (a, b) =>
          String(a.date_add ?? '').localeCompare(String(b.date_add ?? '')) ||
          Number(a.id) - Number(b.id)
      );
    const first = own[0];
    const orderDate = row.id_order ? orderDates.get(String(row.id_order)) : undefined;
    if (first && isBuyer(first) && orderDate && withinWindow(first.date_add, orderDate)) {
      return own.slice(1);
    }
    return own;
  }

  /** The shop's `PS_TIMEZONE`, read once; null when the key may not read it (times then read as UTC). */
  private timeZone(): Promise<string | null> {
    this.shopTimeZone ??= this.http
      .listResources<{ value?: string }>(
        'configurations',
        { custom: { name: 'PS_TIMEZONE' }, display: '[value]' },
        1,
        0
      )
      .then((rows) => rows[0]?.value?.trim() || null)
      .catch(() => null);
    return this.shopTimeZone;
  }

  private toThread(
    row: CustomerThreadRow,
    own: CustomerMessageRow[],
    zone: string | null
  ): IncomingBuyerThread {
    const last = own[own.length - 1];
    const orderId = Number(row.id_order ?? 0) > 0 ? String(row.id_order) : null;
    const productId = Number(row.id_product ?? 0) > 0 ? String(row.id_product) : null;
    return {
      externalThreadId: String(row.id),
      kind: 'conversation',
      externalOrderId: orderId,
      offer: !orderId && productId ? { externalOfferId: productId, title: null } : null,
      subject: null,
      buyerLabel: row.email?.trim() || null,
      lastMessageAt: last?.date_add ? prestashopShopTimeToIso(last.date_add, zone) : null,
      lastMessageAuthor: last ? (isBuyer(last) ? 'buyer' : 'seller') : null,
      lastMessagePreview: last
        ? decodeHtmlNoteText(last.message ?? '').slice(0, PREVIEW_LENGTH)
        : null,
      unreadAtSource: last !== undefined && isBuyer(last) && Number(last.read ?? 0) !== 1,
      claimStatus: null,
      claimReplyDeadlineAt: null,
      closed: false,
      channelUrl: null,
    };
  }

  private async readMessages(threadIds: string[]): Promise<CustomerMessageRow[]> {
    if (threadIds.length === 0) return [];
    return this.guard(() =>
      readAllPrestashopResourcePages<CustomerMessageRow>(
        this.http,
        'customer_messages',
        { custom: { id_customer_thread: threadIds } },
        { connectionId: this.connectionId, detail: `threads=${threadIds.length}` }
      )
    );
  }

  private async readOrderDates(rows: CustomerThreadRow[]): Promise<Map<string, string>> {
    const ids = Array.from(
      new Set(rows.map((r) => String(r.id_order ?? '')).filter((id) => id !== '' && id !== '0'))
    );
    if (ids.length === 0) return new Map();
    try {
      const orders = await readAllPrestashopResourcePages<OrderDateRow>(
        this.http,
        'orders',
        { ids, display: '[id,date_add]' },
        { connectionId: this.connectionId, detail: `orders=${ids.length}` }
      );
      return new Map(
        orders.filter((o) => o.date_add).map((o) => [String(o.id), String(o.date_add)])
      );
    } catch (error) {
      // Without the order dates the checkout note cannot be told apart, so it
      // is shown in the thread as well - a repeat, never a loss.
      this.logger.warn(
        `PrestaShop order dates unreadable on connection ${this.connectionId}: ${(error as Error).message}`
      );
      return new Map();
    }
  }

  /** A key that may not read the thread resources is reported as missing access, not as an empty inbox. */
  private async guard<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (
        error instanceof PrestashopAuthenticationException ||
        (error instanceof PrestashopApiException &&
          (error.statusCode === 401 || error.statusCode === 403))
      ) {
        throw new BuyerMessagesAccessMissingError(this.connectionId, (error as Error).message);
      }
      throw error;
    }
  }
}

function isBuyer(m: CustomerMessageRow): boolean {
  return Number(m.id_employee ?? 0) === 0;
}

function toMessage(m: CustomerMessageRow, zone: string | null): IncomingBuyerMessage {
  const fileName = m.file_name?.trim();
  return {
    externalMessageId: String(m.id),
    author: isBuyer(m) ? 'buyer' : 'seller',
    text: decodeHtmlNoteText(m.message ?? ''),
    createdAt: (m.date_add ? prestashopShopTimeToIso(m.date_add, zone) : null) ?? new Date(0).toISOString(),
    attachments: fileName ? [{ externalId: null, fileName, sizeBytes: null, mimeType: null }] : [],
  };
}

function readOffset(cursor: string | null): number {
  if (!cursor) return 0;
  try {
    const parsed = JSON.parse(cursor) as { offset?: unknown };
    return typeof parsed.offset === 'number' && parsed.offset >= 0 ? parsed.offset : 0;
  } catch {
    return 0;
  }
}

function parseWallClock(value: string): number {
  return Date.parse(`${value.trim().replace(' ', 'T')}Z`);
}

function withinWindow(messageDate: string | undefined, orderDate: string): boolean {
  if (!messageDate) return false;
  const m = parseWallClock(messageDate);
  const o = parseWallClock(orderDate);
  return !Number.isNaN(m) && !Number.isNaN(o) && m <= o + CHECKOUT_NOTE_WINDOW_MS;
}


function toShopWallClock(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 19).replace('T', ' ');
}
