/**
 * Sales-Document Order Check Types (#4489)
 *
 * Vocabulary for `ISalesDocumentViewService.checkOrders` - the read behind
 * `GET /sales-documents/order-check`: what real orders get under the CURRENT
 * rules, and why. Read-only; nothing here issues, routes or writes.
 *
 * Scope: orders placed in the market-discovery window
 * (`SALES_DOCUMENT_MARKET_DISCOVERY_WINDOW_DAYS`) that carry enough to be
 * evaluated (a delivery country, a total and a currency) and are not hidden.
 * "Waiting" = no invoice or fiscal-registration record that blocks issuance
 * (any record other than a `failed`/`rejected` one, which left no document)
 * AND not cancelled (a cancelled order will never get one); "issued" = at
 * least one such record. The re-evaluation job uses the same definition.
 *
 * @module libs/core/src/orders/domain/types
 */
import type {
  SalesDocumentDecision,
  SalesDocumentKind,
  SalesDocumentOrderFacts,
  SalesDocumentRoutingTrace,
} from '@openlinker/core/sales-documents';
import type { PaymentMethod } from './payment-method.types';
import type { OrderRecord } from '../entities/order-record.entity';

export const SalesDocumentOrderCheckTabValues = ['waiting', 'issued', 'all'] as const;
export type SalesDocumentOrderCheckTab = (typeof SalesDocumentOrderCheckTabValues)[number];

/** A three-state fact filter; `unknown` = the source asserted nothing. */
export const SalesDocumentFactFilterValues = ['yes', 'no', 'unknown'] as const;
export type SalesDocumentFactFilter = (typeof SalesDocumentFactFilterValues)[number];

/** Every filter is optional and ANDed; `tab` defaults to `waiting`. */
export interface SalesDocumentOrderCheckFilters {
  tab?: SalesDocumentOrderCheckTab;
  /** ISO 3166-1 alpha-2 delivery country. */
  country?: string;
  /** The order's source (sales channel) connection. */
  connectionId?: string;
  /** Only orders with no real source (manual or system). */
  sourceUnknown?: boolean;
  /** Order number or buyer, matched like the orders list search. */
  q?: string;
  tax?: SalesDocumentFactFilter;
  wants?: SalesDocumentFactFilter;
  /** Gross total, inclusive lower bound. */
  amountFrom?: number;
  /** Gross total, exclusive upper bound. */
  amountBelow?: number;
  currency?: string;
  /** `unknown` matches orders whose source reported no payment method. */
  payment?: PaymentMethod;
}

/**
 * Keyset position: newest first by `COALESCE(placedAt, createdAt)`, then
 * `internalOrderId`. `at` is the exact UTC instant as a string with
 * microseconds - a `Date` keeps milliseconds only and would skip rows that
 * share the boundary's millisecond.
 */
export interface SalesDocumentOrderCheckCursor {
  at: string;
  id: string;
}

/** One order-check page row: the record and its exact keyset instant. */
export interface SalesDocumentOrderCheckRow {
  record: OrderRecord;
  cursorAt: string;
}

export interface SalesDocumentOrderCheckPagination {
  limit: number;
  cursor?: SalesDocumentOrderCheckCursor;
}

export interface SalesDocumentOrderCheckIssuedRef {
  number: string | null;
  kind: SalesDocumentKind;
  connectionId: string;
}

export interface SalesDocumentOrderCheckItem {
  orderId: string;
  orderNumber: string | null;
  buyer: string | null;
  /** When the order was placed (falling back to when OpenLinker stored it). */
  placedAt: Date;
  facts: SalesDocumentOrderFacts;
  /** The CURRENT rules' answer, also for an order that already has a document. */
  trace: SalesDocumentRoutingTrace;
  issued: SalesDocumentOrderCheckIssuedRef | null;
}

export interface SalesDocumentOrderCheckOutcome {
  decision: SalesDocumentDecision;
  count: number;
}

/** Over the filtered set with `tab` ignored; `outcomes` counts WAITING orders only. */
export interface SalesDocumentOrderCheckSummary {
  waiting: number;
  issued: number;
  /** Biggest first. */
  outcomes: SalesDocumentOrderCheckOutcome[];
  /** `outcomes` was computed from the newest `SALES_DOCUMENT_ORDER_CHECK_OUTCOME_CAP` waiting orders only. */
  outcomesCapped: boolean;
}

export interface SalesDocumentOrderCheckPage {
  items: SalesDocumentOrderCheckItem[];
  summary: SalesDocumentOrderCheckSummary;
  nextCursor: SalesDocumentOrderCheckCursor | null;
  windowDays: number;
  since: Date;
}

/** Upper bound on the waiting orders evaluated for the summary outcome bar. */
export const SALES_DOCUMENT_ORDER_CHECK_OUTCOME_CAP = 2000;
