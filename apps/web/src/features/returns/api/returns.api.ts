/**
 * Returns API Client
 *
 * Typed client for the returns read surface (#2334), consumed by the returns
 * list (#2335), plus the three orphan/manual-return writes — `record`,
 * `authorize`, `matchOrder` (#2372/#2376, wired here by #3079).
 *
 * Every response runs through the feature's Zod parse rather than a cast, so a
 * contract break surfaces as a reported dropped row (reads) or a named
 * `ReturnWriteResultUnreadableError` (writes) instead of an `undefined`
 * rendered into a cell an operator then trusts.
 *
 * @module apps/web/src/features/returns/api
 */
import { parseReturnIngestionAvailability, parseReturnList } from './returns.schema';
import { parseDeclineReturnResult, parseReturnDetail } from './return-detail.schema';
import { parseCorrectionProposal } from './return-proposal.schema';
import { parseReturnTimeline } from './return-timeline.schema';
import {
  parseAttestReturnLineStockResult,
  parseConfirmReturnRefundResult,
  parseBundleRefundHint,
  parseBundleReturnPreview,
  parseReturnOrderLineSuggestion,
  parseDisposeReturnLineResult,
  parseMarkNotReturnedResult,
  parseReceiveReturnLineResult,
} from './return-custody.schema';
import {
  parseAuthorizeReturnResult,
  parseCommissionClaimResult,
  parseMatchReturnToOrderResult,
  parseRecordReturnResult,
} from './return-write.schema';
import { RETURNS_MAX_LIMIT } from './returns.types';
import type {
  ComplaintRejectChoice,
  CommissionClaimResult,
  ComplaintItemReturn,
  DecideComplaintInput,
  BundleRefundHint,
  BundleReturnPreview,
  ReturnOrderLineSuggestion,
  AttestReturnLineStockInput,
  ReturnCorrectionProposalResult,
  AttestReturnLineStockResult,
  AuthorizeReturnResult,
  ConfirmReturnRefundInput,
  ConfirmReturnRefundResult,
  DeclineReturnInput,
  DeclineReturnResult,
  DisposeReturnLineInput,
  DisposeReturnLineResult,
  MarkReturnLineNotReturnedInput,
  MarkReturnLineNotReturnedResult,
  MatchReturnToOrderInput,
  MatchReturnToOrderResult,
  ReceiveReturnLineInput,
  ReceiveReturnLineResult,
  RecordReturnInput,
  RecordReturnResult,
  ReturnReport,
  PaginatedReturns,
  ReturnDetail,
  ReturnFilters,
  ReturnIngestionAvailability,
  ReturnPagination,
  ReturnTimelineEntry,
} from './returns.types';

/**
 * The list envelope plus the count of rows this build could not read.
 *
 * `counts` widens to `| null` here: the server may send an envelope this build
 * cannot read, and a synthesised partition would be two invented claims
 * rendered as authoritative chip numbers. A caller renders the chips without
 * numbers instead.
 */
export interface ReturnListResult extends Omit<PaginatedReturns, 'counts'> {
  counts: PaginatedReturns['counts'] | null;
  droppedCount: number;
  /**
   * The whole response was unreadable, as opposed to some of its rows. Carried
   * separately because it yields zero items and zero drops, so a caller testing
   * only `droppedCount` would render it as a confirmed-empty list.
   */
  envelopeUnreadable: boolean;
}

export interface ReturnsApi {
  /**
   * `GET /returns` — paged, newest first, no sort parameter (the server pins
   * `createdAt DESC, id ASC`).
   *
   * The backend caps `limit` at 100; a higher value is an HTTP 400.
   */
  list: (filters?: ReturnFilters, pagination?: ReturnPagination) => Promise<ReturnListResult>;

  /**
   * `GET /returns/ingestion-availability` — whether ANY connection's adapter
   * declares returns ingestion. Resolves to `null` when the response cannot be
   * read, because `configured: false` is a positive claim about the operator's
   * configuration and an unreadable response is not evidence for it.
   */
  getIngestionAvailability: () => Promise<ReturnIngestionAvailability | null>;

  /**
   * `GET /returns/:returnId` — one return with its lines, ordered by
   * `lineIndex`, plus the backend-resolved `declineAvailability`.
   *
   * Rejects with `ReturnDetailUnreadableError` when the record cannot be read —
   * see that class for why a detail throws where the list degrades.
   */
  get: (returnId: string) => Promise<ReturnDetail>;

  /**
   * `POST /returns/:returnId/decline` — ask the source to decline the refund.
   *
   * An ADR-044 change PROPOSAL, not a mutation OpenLinker completes: the result
   * reports what the source did, and `outcome: 'decline-sent'` with a null
   * `declinedAt` means it has not yet said. Safe to call twice — the backend's
   * proposal row resolves a second call to `in-flight` rather than sending
   * again — but the UI still guards, so the operator is never left wondering
   * whether a second request went out.
   */
  decline: (returnId: string, input: DeclineReturnInput) => Promise<DeclineReturnResult>;

  /**
   * `POST /returns/:returnId/lines/:lineId/receive` — record that more units
   * arrived (spec § 5.2).
   *
   * **Not idempotent, and must not be treated as such**: each call is a fresh
   * arrival act and a second one records a second receipt. The caller guards
   * against a double submit; there is no server-side dedup to fall back on,
   * because a return arriving in three parcels legitimately receives three
   * times.
   *
   * Refused with 409 + a `reason` — `over-receipt` when it would push past the
   * advised quantity.
   */
  receiveLine: (
    returnId: string,
    lineId: string,
    input: ReceiveReturnLineInput
  ) => Promise<ReceiveReturnLineResult>;

  /**
   * `POST /returns/:returnId/lines/:lineId/dispose` — record what became of
   * received units (spec § 5.3).
   *
   * A refused inventory-master write comes back on a **2xx** as
   * `restockBlocked`, never as an error: the disposition succeeded and is
   * recorded; the units simply stay in `quantityReceived` until an operator
   * attests.
   */
  disposeLine: (
    returnId: string,
    lineId: string,
    input: DisposeReturnLineInput
  ) => Promise<DisposeReturnLineResult>;

  /** `GET .../lines/:lineId/bundle` - price a (partial) bundle return; writes nothing (#3933). */
  getBundleReturnPreview: (
    returnId: string,
    lineId: string,
    selection: { returnedVariantIds?: string[]; quantity?: number }
  ) => Promise<BundleReturnPreview>;

  /** `GET /returns/:returnId/bundle-refund-hint` - the Allegro formula as a hint; a read (#3933). */
  getBundleRefundHint: (returnId: string) => Promise<BundleRefundHint>;

  /** `GET .../lines/:lineId/order-line-suggestion` - candidates and a suggestion; a read (#3933). */
  getOrderLineSuggestion: (returnId: string, lineId: string) => Promise<ReturnOrderLineSuggestion>;

  /** `POST .../lines/:lineId/confirm-order-line` - the operator confirms a suggestion (#3933). */
  confirmOrderLine: (
    returnId: string,
    lineId: string,
    orderLineId: string
  ) => Promise<{ claimed: boolean }>;

  /**
   * `POST /returns/:returnId/lines/:lineId/mark-not-returned` — record that the
   * parcel is not coming.
   *
   * Applies only where NOTHING arrived. Despite spec § 5.2's *"Mark remainder
   * not returned"* phrasing this is not a shortfall write — the model refuses a
   * partially received line, since custody is single-valued and no counter
   * exists for a shortfall to move into. Refused with 409 +
   * `partially-received` or `nothing-advised`.
   */
  markLineNotReturned: (
    returnId: string,
    lineId: string,
    input: MarkReturnLineNotReturnedInput
  ) => Promise<MarkReturnLineNotReturnedResult>;

  /**
   * `POST /returns/:returnId/lines/:lineId/mark-stock-handled` — the § 5.4
   * attestation.
   *
   * It records that a HUMAN added the stock and **never claims OpenLinker did**.
   * Settles every outstanding block on the line at once, which is why the result
   * carries a list of event ids rather than one.
   */
  markStockHandled: (
    returnId: string,
    lineId: string,
    input: AttestReturnLineStockInput
  ) => Promise<AttestReturnLineStockResult>;

  /**
   * `POST /returns/:returnId/refund` — record that the operator refunded the
   * buyer (spec § 5.7).
   *
   * It writes `triggered`, never `refunded`: only an OBSERVATION from the source
   * writes `refunded`, and a button that set it would be OpenLinker asserting a
   * money movement it did not witness.
   */
  confirmRefund: (
    returnId: string,
    input: ConfirmReturnRefundInput
  ) => Promise<ConfirmReturnRefundResult>;

  /**
   * `GET /returns/:returnId/correction-proposal` — PREVIEW only.
   *
   * A read, deliberately: it computes what a credit note WOULD correct and
   * persists nothing. Issuing is a separate act on the invoice, and this surface
   * never performs it.
   */
  getCorrectionProposal: (returnId: string) => Promise<ReturnCorrectionProposalResult>;

  /**
   * `POST /returns/:returnId/correction-proposal` — the same computation as
   * the GET preview, additionally recorded as an ADR-044 change proposal an
   * operator will later confirm through the existing correction flow.
   *
   * **Issues nothing.** Takes no body: the row holds no operator picks for an
   * ambiguous line — a pick belongs to the confirm request, or the next call
   * to this endpoint would destroy it. An identical open proposal is reused
   * (`opened: false`) rather than duplicated; a diverged one is replaced.
   */
  recordCorrectionProposal: (returnId: string) => Promise<ReturnCorrectionProposalResult>;

  /**
   * `POST /returns/:returnId/authorize` — authorize a return (#2372/#2376).
   *
   * An operator-authored return is OpenLinker's own approval. A channel return
   * is approved AT the channel when it declares the capability (#4624, Shopify);
   * otherwise it is refused 409 `reason: 'source-ingested'`, and a channel that
   * refuses is 409 `reason: 'source-refused'` with its words in `providerMessage`.
   * Read `authorizeAvailability` on the detail before offering the action.
   * `already-authorized` is a SUCCESS outcome, not a refusal — the act is
   * idempotent.
   */
  authorize: (returnId: string) => Promise<AuthorizeReturnResult>;

  /**
   * `POST /returns/:returnId/commission-claim` (#4624 E2): file the marketplace
   * commission claim (Allegro) for the return's lines. Per line; read
   * `commissionClaimSupported` on the detail before offering it.
   */
  claimCommission: (returnId: string) => Promise<CommissionClaimResult>;
  /** #4624 E4: whether the complaint item must come back. */
  answerComplaintItemReturn: (
    returnId: string,
    input: { itemReturn: ComplaintItemReturn; message: string }
  ) => Promise<void>;
  decideComplaint: (returnId: string, input: DecideComplaintInput) => Promise<void>;
  complaintRejectReasons: (returnId: string) => Promise<string[]>;
  /** #4695: the reasons that the operator must pick from; empty when there is no choice. */
  complaintRejectChoices: (returnId: string) => Promise<ComplaintRejectChoice[]>;
  /** #4624 E5: settle as an exchange - the replacement order in the named shop. */
  createExchange: (
    returnId: string,
    input: {
      connectionId: string;
      items: Array<{ variantId: string; quantity: number }>;
      acknowledgeTopUp?: boolean;
    }
  ) => Promise<{
    connectionId: string;
    externalOrderId: string;
    value: number;
    currency: string;
    topUp: number;
  }>;
  /**
   * #4624 E5: settle an exchange that ended in doubt - the order found in the
   * shop, or `notCreated` to give the claim back. Answers the recorded order, or null.
   */
  resolveExchange: (
    returnId: string,
    input: { externalOrderId: string } | { notCreated: true }
  ) => Promise<{ externalOrderId: string | null }>;
  /** #4624 E5: buy the label the buyer sends the parcel back with. */
  issueReturnLabel: (
    returnId: string,
    input: {
      connectionId: string;
      receivingPointId: string;
      template: 'small' | 'medium' | 'large';
    }
  ) => Promise<{ shipmentId: string; status: string; trackingNumber: string | null }>;

  /**
   * `POST /returns/:returnId/match-order` — attribute an orphan return to an
   * order (#2372/#2376).
   *
   * **Attribution is monotonic — there is no unmatch.** Refused 400 with
   * `reason: 'unknown-order'` when OpenLinker never minted that order id
   * (a request-payload fault), or 409 with `reason: 'already-attributed'`
   * when the return already names one (including a lost race against a
   * concurrent matcher). The caller must confirm before calling this — there
   * is no corrective action for a mismatch.
   */
  matchOrder: (
    returnId: string,
    input: MatchReturnToOrderInput
  ) => Promise<MatchReturnToOrderResult>;

  /**
   * `POST /returns/record` — open a return in OpenLinker against an order it
   * already knows, for a channel with no returns feed at all (#2372/#2376).
   *
   * Declared as a literal `/returns/record` segment ahead of every
   * `:returnId` route — this call addresses no existing return, so a refusal
   * (`no-lines`, `invalid-quantity`, `unknown-order`,
   * `order-not-on-connection`) is always 400: the payload is the entire
   * request, not a conflict with a resource's state.
   */
  record: (input: RecordReturnInput) => Promise<RecordReturnResult>;
  /** `GET /returns/report` - why goods come back over the last 30 or 90 days (#4624 E7). */
  report: (days: 30 | 90) => Promise<ReturnReport>;

  /**
   * One order's return activity, oldest first (#2383) — the order timeline's
   * returns half. `[]` for an order with no returns.
   */
  listReturnEventsForOrder: (internalOrderId: string) => Promise<ReturnTimelineEntry[]>;

  /**
   * `GET /returns/:returnId/events` — one RETURN's activity, oldest first
   * (#2646), for the return-detail timeline.
   *
   * Works for an orphan return; answers 404 for a return that does not exist,
   * which the page renders as not-found rather than as an empty history.
   */
  listReturnEventsForReturn: (returnId: string) => Promise<ReturnTimelineEntry[]>;
}

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

function buildQuery(filters?: ReturnFilters, pagination?: ReturnPagination): string {
  const params = new URLSearchParams();
  if (filters?.sourceConnectionId) params.set('sourceConnectionId', filters.sourceConnectionId);
  if (filters?.salesSpaceId) params.set('salesSpaceId', filters.salesSpaceId);
  if (filters?.bucket) params.set('bucket', filters.bucket);
  if (filters?.internalOrderId) params.set('internalOrderId', filters.internalOrderId);
  if (filters?.createdFrom) params.set('createdFrom', filters.createdFrom);
  if (filters?.createdTo) params.set('createdTo', filters.createdTo);
  // #2378 — these five were silently dropped: the segment strip and the
  // stage/money/reason/opened-range filters wrote their param into the URL and
  // the page re-rendered with it, but the request sent to the server never
  // carried it, so the list looked unfiltered no matter what was clicked.
  if (filters?.segment) params.set('segment', filters.segment);
  if (filters?.tab) params.set('tab', filters.tab);
  if (filters?.search?.trim()) params.set('search', filters.search.trim());
  if (filters?.stage) params.set('stage', filters.stage);
  if (filters?.money) params.set('money', filters.money);
  if (filters?.reason) params.set('reason', filters.reason);
  if (filters?.openedFrom) params.set('openedFrom', filters.openedFrom);
  if (filters?.openedTo) params.set('openedTo', filters.openedTo);
  // Clamped rather than forwarded: the backend answers HTTP 400 above 100, so
  // an over-large caller value would fail the whole page instead of returning
  // the most it can. `RETURNS_MAX_LIMIT` is the mirror of that `@Max(100)`, and
  // enforcing it here is what stops it being a constant that documents a cap
  // nothing applies.
  if (pagination?.limit !== undefined) {
    params.set('limit', String(Math.min(pagination.limit, RETURNS_MAX_LIMIT)));
  }
  if (pagination?.offset !== undefined) params.set('offset', String(pagination.offset));
  const qs = params.toString();
  return qs.length > 0 ? `?${qs}` : '';
}

/** One per-line custody route, with both ids encoded exactly once. */
function linePath(returnId: string, lineId: string, action: string): string {
  return `/returns/${encodeURIComponent(returnId)}/lines/${encodeURIComponent(lineId)}/${action}`;
}

/**
 * Omit an absent or empty note rather than sending `""`.
 *
 * The same rule the decline body follows: the backend treats the field as
 * optional, so an empty string would persist a comment the operator did not
 * write — and it would then render on the timeline as if they had.
 */
function noteBody(note: string | undefined): { note?: string } {
  return note !== undefined && note.trim() !== '' ? { note: note.trim() } : {};
}

export function createReturnsApi(request: ApiRequest): ReturnsApi {
  return {
    async list(filters, pagination): Promise<ReturnListResult> {
      const raw = await request<unknown>(`/returns${buildQuery(filters, pagination)}`);
      const parsed = parseReturnList(raw);
      return {
        items: parsed.items,
        total: parsed.total,
        // What the server APPLIED, not what was asked for — the controller
        // fills its own defaults when a param is absent, so echoing the request
        // would report `limit: 0` for a call that omitted it while the server
        // used 20. The request is only the fallback.
        limit: parsed.limit ?? pagination?.limit ?? 0,
        offset: parsed.offset ?? pagination?.offset ?? 0,
        stageCounts: parsed.stageCounts,
        segmentCounts: parsed.segmentCounts,
        tabCounts: parsed.tabCounts,
        counts: parsed.counts,
        droppedCount: parsed.droppedCount,
        envelopeUnreadable: parsed.envelopeUnreadable,
      };
    },

    async getIngestionAvailability(): Promise<ReturnIngestionAvailability | null> {
      const raw = await request<unknown>('/returns/ingestion-availability');
      return parseReturnIngestionAvailability(raw);
    },

    async get(returnId): Promise<ReturnDetail> {
      const raw = await request<unknown>(`/returns/${encodeURIComponent(returnId)}`);
      return parseReturnDetail(raw, returnId);
    },

    async decline(returnId, input): Promise<DeclineReturnResult> {
      const raw = await request<unknown>(`/returns/${encodeURIComponent(returnId)}/decline`, {
        method: 'POST',
        body: JSON.stringify({
          reason: input.reason,
          // Omitted rather than sent as an empty string: the backend treats
          // the field as optional and the adapter decides whether a code
          // requires one, so an empty string would be a comment the operator
          // did not write.
          ...(input.comment !== undefined && input.comment !== ''
            ? { comment: input.comment }
            : {}),
        }),
      });
      return parseDeclineReturnResult(raw);
    },

    async receiveLine(returnId, lineId, input): Promise<ReceiveReturnLineResult> {
      const raw = await request<unknown>(linePath(returnId, lineId, 'receive'), {
        method: 'POST',
        body: JSON.stringify({ quantity: input.quantity, ...noteBody(input.note) }),
      });
      return parseReceiveReturnLineResult(raw);
    },

    async disposeLine(returnId, lineId, input): Promise<DisposeReturnLineResult> {
      const raw = await request<unknown>(linePath(returnId, lineId, 'dispose'), {
        method: 'POST',
        body: JSON.stringify({
          quantity: input.quantity,
          disposition: input.disposition,
          ...noteBody(input.note),
          ...(input.returnedVariantIds === undefined
            ? {}
            : { returnedVariantIds: input.returnedVariantIds }),
          ...(input.retryBlocked === true ? { retryBlocked: true } : {}),
        }),
      });
      return parseDisposeReturnLineResult(raw);
    },

    async getBundleReturnPreview(returnId, lineId, selection): Promise<BundleReturnPreview> {
      const query = new URLSearchParams();
      if (selection.returnedVariantIds !== undefined && selection.returnedVariantIds.length > 0) {
        query.set('returnedVariantIds', selection.returnedVariantIds.join(','));
      }
      if (selection.quantity !== undefined) {
        query.set('quantity', String(selection.quantity));
      }
      const suffix = query.toString() === '' ? '' : `?${query.toString()}`;
      const raw = await request<unknown>(`${linePath(returnId, lineId, 'bundle')}${suffix}`);
      return parseBundleReturnPreview(raw);
    },

    async getBundleRefundHint(returnId): Promise<BundleRefundHint> {
      const raw = await request<unknown>(
        `/returns/${encodeURIComponent(returnId)}/bundle-refund-hint`
      );
      return parseBundleRefundHint(raw);
    },

    async getOrderLineSuggestion(returnId, lineId): Promise<ReturnOrderLineSuggestion> {
      const raw = await request<unknown>(linePath(returnId, lineId, 'order-line-suggestion'));
      return parseReturnOrderLineSuggestion(raw);
    },

    async confirmOrderLine(returnId, lineId, orderLineId): Promise<{ claimed: boolean }> {
      const raw = await request<{ claimed?: unknown }>(
        linePath(returnId, lineId, 'confirm-order-line'),
        { method: 'POST', body: JSON.stringify({ orderLineId }) }
      );
      return { claimed: raw.claimed === true };
    },

    async markLineNotReturned(returnId, lineId, input): Promise<MarkReturnLineNotReturnedResult> {
      const raw = await request<unknown>(linePath(returnId, lineId, 'mark-not-returned'), {
        method: 'POST',
        body: JSON.stringify({ ...noteBody(input.note) }),
      });
      return parseMarkNotReturnedResult(raw);
    },

    async markStockHandled(returnId, lineId, input): Promise<AttestReturnLineStockResult> {
      const raw = await request<unknown>(linePath(returnId, lineId, 'mark-stock-handled'), {
        method: 'POST',
        body: JSON.stringify({ ...noteBody(input.note) }),
      });
      return parseAttestReturnLineStockResult(raw);
    },

    async confirmRefund(returnId, input): Promise<ConfirmReturnRefundResult> {
      const raw = await request<unknown>(`/returns/${encodeURIComponent(returnId)}/refund`, {
        method: 'POST',
        body: JSON.stringify({
          amount: input.amount,
          currency: input.currency,
          reason: input.reason,
          ...noteBody(input.note),
          ...(input.acknowledgeAboveCeiling === true ? { acknowledgeAboveCeiling: true } : {}),
        }),
      });
      return parseConfirmReturnRefundResult(raw);
    },

    async listReturnEventsForReturn(returnId): Promise<ReturnTimelineEntry[]> {
      const raw = await request<unknown>(`/returns/${encodeURIComponent(returnId)}/events`);
      return parseReturnTimeline(raw);
    },

    async listReturnEventsForOrder(internalOrderId): Promise<ReturnTimelineEntry[]> {
      const raw = await request<unknown>(
        `/returns/events?internalOrderId=${encodeURIComponent(internalOrderId)}`
      );
      return parseReturnTimeline(raw);
    },

    async getCorrectionProposal(returnId): Promise<ReturnCorrectionProposalResult> {
      const raw = await request<unknown>(
        `/returns/${encodeURIComponent(returnId)}/correction-proposal`
      );
      return parseCorrectionProposal(raw);
    },

    async recordCorrectionProposal(returnId): Promise<ReturnCorrectionProposalResult> {
      const raw = await request<unknown>(
        `/returns/${encodeURIComponent(returnId)}/correction-proposal`,
        { method: 'POST' }
      );
      return parseCorrectionProposal(raw);
    },

    async claimCommission(returnId): Promise<CommissionClaimResult> {
      const raw = await request<unknown>(
        `/returns/${encodeURIComponent(returnId)}/commission-claim`,
        { method: 'POST' }
      );
      return parseCommissionClaimResult(raw);
    },

    async answerComplaintItemReturn(returnId, input): Promise<void> {
      await request<unknown>(`/returns/${encodeURIComponent(returnId)}/complaint/item-return`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    async decideComplaint(returnId, input): Promise<void> {
      await request<unknown>(`/returns/${encodeURIComponent(returnId)}/complaint/decision`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    async createExchange(returnId, input) {
      return request<{
        connectionId: string;
        externalOrderId: string;
        value: number;
        currency: string;
        topUp: number;
      }>(`/returns/${encodeURIComponent(returnId)}/exchange`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    async resolveExchange(returnId, input) {
      return request<{ externalOrderId: string | null }>(
        `/returns/${encodeURIComponent(returnId)}/exchange/resolve`,
        { method: 'POST', body: JSON.stringify(input) }
      );
    },

    async issueReturnLabel(returnId, input) {
      return request<{ shipmentId: string; status: string; trackingNumber: string | null }>(
        `/returns/${encodeURIComponent(returnId)}/return-label`,
        { method: 'POST', body: JSON.stringify(input) }
      );
    },

    async complaintRejectReasons(returnId): Promise<string[]> {
      const raw = await request<{ reasons?: unknown }>(
        `/returns/${encodeURIComponent(returnId)}/complaint/reject-reasons`
      );
      return Array.isArray(raw.reasons)
        ? raw.reasons.filter((r): r is string => typeof r === 'string')
        : [];
    },

    async complaintRejectChoices(returnId): Promise<ComplaintRejectChoice[]> {
      const raw = await request<{ choices?: ComplaintRejectChoice[] }>(
        `/returns/${encodeURIComponent(returnId)}/complaint/reject-reasons`
      );
      return raw.choices ?? [];
    },

    async authorize(returnId): Promise<AuthorizeReturnResult> {
      const raw = await request<unknown>(`/returns/${encodeURIComponent(returnId)}/authorize`, {
        method: 'POST',
      });
      return parseAuthorizeReturnResult(raw);
    },

    async matchOrder(returnId, input): Promise<MatchReturnToOrderResult> {
      const raw = await request<unknown>(`/returns/${encodeURIComponent(returnId)}/match-order`, {
        method: 'POST',
        body: JSON.stringify({ internalOrderId: input.internalOrderId }),
      });
      return parseMatchReturnToOrderResult(raw);
    },

    async report(days): Promise<ReturnReport> {
      return request<ReturnReport>(`/returns/report?days=${days}`);
    },
    async record(input): Promise<RecordReturnResult> {
      const raw = await request<unknown>('/returns/record', {
        method: 'POST',
        body: JSON.stringify({
          internalOrderId: input.internalOrderId,
          sourceConnectionId: input.sourceConnectionId,
          ...(input.kind ? { kind: input.kind } : {}),
          ...(input.acknowledgeOverReturn ? { acknowledgeOverReturn: true } : {}),
          lines: input.lines.map((line) => ({
            // Omitted rather than sent as `null`/`""`: an absent optional field
            // is the server's own "not supplied", matching `noteBody`'s rule
            // for the same reason — a typed-but-empty value would persist text
            // the operator did not write.
            ...(line.sku ? { sku: line.sku } : {}),
            ...(line.name ? { name: line.name } : {}),
            reason: line.reason,
            quantityAdvised: line.quantityAdvised,
            ...noteBody(line.note ?? undefined),
          })),
        }),
      });
      return parseRecordReturnResult(raw);
    },
  };
}
