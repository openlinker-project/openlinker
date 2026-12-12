/**
 * Bulk order action wire types (#3619)
 *
 * Hand-mirrored from `apps/api/src/orders/http/dto/bulk-order-actions.dto.ts` and
 * `order-tag-response.dto.ts` (#3545) per the FE-001 contract strategy - the
 * browser cannot import `@openlinker/core` (#591). Keep the value arrays in the
 * same order as the backend's.
 *
 * @module apps/web/src/features/orders/api
 */
import type { OrderCancelReason } from './order-cancel.types';

/** The backend's per-request cap on every bulk order action. */
export const BULK_ORDER_ACTION_MAX = 100;

/**
 * The backend's lower cap for bulk send-to-packing, which routes every order
 * inside the request. The API client splits a larger selection into batches.
 */
export const SEND_TO_PACKING_BULK_MAX = 25;

export interface BulkCancelOrdersRequest {
  orderIds: string[];
  reason: OrderCancelReason;
  note?: string;
  acknowledgeAcceptedWork?: boolean;
}

export const BulkCancelOutcomeValues = [
  'cancelled',
  'pending',
  'correction-proposed',
  'refused',
  'failed',
] as const;
export type BulkCancelOutcome = (typeof BulkCancelOutcomeValues)[number];

export interface BulkCancelOrderResult {
  orderId: string;
  outcome: BulkCancelOutcome;
  code?: string;
  reason?: string;
  correctionProposalChangeId?: string;
  /** Codes for side effects that did not fully happen (optional until the backend layer is restacked). */
  warnings?: string[];
}

export interface BulkCancelOrdersResult {
  total: number;
  cancelled: number;
  pending: number;
  correctionProposed: number;
  refused: number;
  failed: number;
  results: BulkCancelOrderResult[];
}

export const BulkBuyerNoteOutcomeValues = [
  'marked',
  'already-read',
  'no-note',
  'not-found',
  'failed',
] as const;
export type BulkBuyerNoteOutcome = (typeof BulkBuyerNoteOutcomeValues)[number];

export interface BulkBuyerNoteReadRowResult {
  orderId: string;
  outcome: BulkBuyerNoteOutcome;
  reason?: string;
}

export interface BulkBuyerNoteReadResult {
  total: number;
  marked: number;
  alreadyRead: number;
  noNote: number;
  notFound: number;
  failed: number;
  results: BulkBuyerNoteReadRowResult[];
}

export const BulkOrderTagOutcomeValues = [
  'added',
  'already-tagged',
  'removed',
  'not-tagged',
  'failed',
] as const;
export type BulkOrderTagOutcome = (typeof BulkOrderTagOutcomeValues)[number];

export interface BulkOrderTagRowResult {
  orderId: string;
  outcome: BulkOrderTagOutcome;
  code?: string;
  reason?: string;
}

/** `POST /order-tags/:tagId/bulk-remove` result. */
export interface BulkRemoveOrderTagResult {
  tagId: string;
  removed: number;
  notTagged: number;
  failed: number;
  results: BulkOrderTagRowResult[];
}

/**
 * What sending an already-ingested order to packing did (#4463). The same row
 * shape answers the single-order action and the bulk one.
 */
export const SendOrderToPackingOutcomeValues = [
  'routed',
  'already-routed',
  'held',
  'skipped',
  'refused',
  'not-found',
  'failed',
] as const;
export type SendOrderToPackingOutcome = (typeof SendOrderToPackingOutcomeValues)[number];

export interface SendOrderToPackingResult {
  orderId: string;
  outcome: SendOrderToPackingOutcome;
  /** Machine reason for `held` (fulfilment block), `skipped` (skip reason) and `refused`. */
  reason?: string;
  detail?: string | null;
  workIds?: string[];
  /** Where a `routed` order's work went; empty when no location could be read. */
  locationNames?: string[];
}

export interface BulkSendOrdersToPackingResult {
  total: number;
  routed: number;
  alreadyRouted: number;
  held: number;
  skipped: number;
  refused: number;
  notFound: number;
  failed: number;
  results: SendOrderToPackingResult[];
}
