/**
 * Returns List Schema
 *
 * Zod parse of the `GET /returns` projection (#2334) into the typed view model
 * the list renders (#2335).
 *
 * Two decisions this file owns.
 *
 * **`.nullish()`, never `.optional()` (#939).** OpenLinker serialises an absent
 * optional field as JSON `null`, and a bare `.optional()` rejects `null` — the
 * failure that blanked a whole address section from one empty field. Every
 * nullable field here is `.nullish()` so both shapes survive.
 *
 * **The parse is per-row and non-fatal.** A single malformed row drops itself
 * and is counted, rather than failing the page — the `order-snapshot.schema.ts`
 * precedent. The row counts (`total`, `counts`) come from the server and are
 * left untouched by a drop, so the pagination arithmetic never silently shifts
 * to describe a different set than the operator is paging through; the page
 * reports the drop instead of quietly showing fewer rows than it claims.
 *
 * @module apps/web/src/features/returns/api
 */
import { z } from 'zod/v4';
import {
  RETURN_BUCKET_VALUES,
  RETURN_ORIGIN_VALUES,
  type ReturnBucketCounts,
  type ReturnComplaint,
  type ReturnListItem,
  type ReturnStageCounts,
  type ReturnTabCounts,
} from './returns.types';
import { RETURN_STAGE_VALUES, type ReturnStage } from '../lib/return-stage.types';
import {
  RETURN_SEGMENT_VALUES,
  type ReturnSegment,
  type ReturnSegmentCounts,
} from '../lib/return-segments';

/**
 * The counter rollup the derived stage reads (#2377).
 *
 * Defaulted rather than optional: a row from a server that predates #2377 is
 * still a readable row, and dropping it would lose a return over a missing
 * projection. Zeroes derive `awaiting_parcel`, which is the honest reading of
 * "this build was told nothing about its counters".
 */
const complaintSchema = z
  .object({
    deadlineAt: z.string().nullish(),
    deadlineEffect: z.string().nullish(),
    customerWants: z.string().nullish(),
    asksItemReturn: z.boolean().nullish(),
    itemReturn: z.string().nullish(),
    itemReturnAt: z.string().nullish(),
    decision: z.string().nullish(),
    decisionAt: z.string().nullish(),
    decisionMessage: z.string().nullish(),
  })
  .nullish();

function toComplaint(raw: z.infer<typeof complaintSchema>): ReturnComplaint | null {
  if (raw === undefined || raw === null) return null;
  return {
    deadlineAt: raw.deadlineAt ?? null,
    deadlineEffect: raw.deadlineEffect ?? null,
    customerWants: raw.customerWants ?? null,
    asksItemReturn: raw.asksItemReturn ?? undefined,
    itemReturn: raw.itemReturn ?? null,
    itemReturnAt: raw.itemReturnAt ?? null,
    decision: raw.decision ?? null,
    decisionAt: raw.decisionAt ?? null,
    decisionMessage: raw.decisionMessage ?? null,
  };
}

const returnCountersSchema = z.object({
  lineCount: z.number().nullish(),
  notReturnedLineCount: z.number().nullish(),
  quantityAdvised: z.number().nullish(),
  notReturnedQuantityAdvised: z.number().nullish(),
  quantityReceived: z.number().nullish(),
  quantityRestocked: z.number().nullish(),
  quantityScrapped: z.number().nullish(),
});

const returnStageCountsSchema = z.object({
  total: z.number(),
  byStage: z.record(z.string(), z.number()),
});

const returnSegmentCountsSchema = z.object({
  total: z.number(),
  bySegment: z.record(z.string(), z.number()),
});

/**
 * `bucket` and `origin` are closed unions the backend validates before it
 * writes them, so a value outside the union is a genuine contract break rather
 * than data variance — the row drops and is reported, which is the only honest
 * rendering of "this build does not understand this row".
 */
const returnListItemSchema = z.object({
  id: z.string(),
  sourceConnectionId: z.string(),
  externalReturnId: z.string().nullish(),
  internalOrderId: z.string().nullish(),
  externalOrderId: z.string().nullish(),
  origin: z.enum(RETURN_ORIGIN_VALUES),
  bucket: z.enum(RETURN_BUCKET_VALUES),
  rawStatus: z.string().nullish(),
  openedAt: z.string().nullish(),
  authorizedAt: z.string().nullish(),
  declinedAt: z.string().nullish(),
  closedAt: z.string().nullish(),
  sourceCancelledAt: z.string().nullish(),
  kind: z.string().nullish(),
  complaint: complaintSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  counters: returnCountersSchema.nullish(),
  restockBlocked: z.boolean().nullish(),
  summary: z
    .object({
      number: z.string().nullish(),
      product: z.string().nullish(),
      more: z.number().nullish(),
      imageUrl: z.string().nullish(),
      amount: z.number().nullish(),
      currency: z.string().nullish(),
      buyer: z.string().nullish(),
      refundDueAt: z.string().nullish(),
    })
    .nullish(),
});

const returnBucketCountsSchema = z.object({
  total: z.number(),
  orphan: z.number(),
  attributed: z.number(),
});

export interface ParsedReturnList {
  items: ReturnListItem[];
  /** Rows the server sent that this build could not read. Reported, never hidden. */
  droppedCount: number;
  /**
   * The ENVELOPE itself could not be read — not a row, the whole response.
   *
   * A distinct fact from `droppedCount`, and the reason it is a separate field:
   * an unreadable envelope yields zero items AND zero drops, which every
   * emptiness test in the caller reads as "the server said there are none".
   * That is the same false claim the per-row drop count exists to prevent,
   * arriving by the one route a row counter cannot see. The parse layer knows
   * it; it reports it rather than letting the caller infer it.
   */
  envelopeUnreadable: boolean;
  /**
   * Bucket-APPLIED count — what pagination reads. Falls back to the number of
   * rows actually parsed when the server's own field is unreadable, so a
   * broken envelope degrades to "one page" rather than to an infinite Next.
   */
  total: number;
  /**
   * The chip partition, or `null` when the server did not report readable
   * counts.
   *
   * Deliberately NOT defaulted to a synthesised partition. Inventing
   * `{ total: items.length, orphan: 0, attributed: items.length }` would put two
   * fabricated claims straight onto the chips — that every row on this page is
   * matched to an order, and that the page IS the whole scope — as
   * authoritative numbers. Same rule as
   * {@link parseReturnIngestionAvailability}: an unreadable response is not
   * evidence for a positive claim. The caller drops the numbers instead.
   */
  counts: ReturnBucketCounts | null;
  /** The derived-stage partition, scoped with `stage` removed. */
  stageCounts: ReturnStageCounts | null;
  /** The worklist-strip counts, scoped with `segment` removed. Segments OVERLAP. */
  segmentCounts: ReturnSegmentCounts | null;
  tabCounts: ReturnTabCounts | null;
  /**
   * The paging the server ACTUALLY applied, which is not always what was asked
   * for — the controller fills its own defaults when a param is absent. Null
   * when the server did not report it, so a caller can fall back to its own
   * request rather than to a fabricated zero.
   */
  limit: number | null;
  offset: number | null;
}

/**
 * Normalise the schema's `T | null | undefined` back onto the view model's
 * `T | null`. `undefined` and `null` mean the same thing here — the field was
 * not reported — and collapsing them at the boundary keeps every consumer from
 * having to test for both.
 */
function orNull<T>(value: T | null | undefined): T | null {
  return value === undefined || value === null ? null : value;
}

/**
 * Parse one page of the list envelope.
 *
 * Never throws: a caller renders an unreadable page as an empty list with a
 * reported drop count, which is strictly more informative than an error state
 * that says nothing about how much was lost.
 */
/**
 * Narrow the server's stage-count map to the vocabulary THIS build knows.
 *
 * A stage added server-side that this bundle has never heard of is dropped
 * rather than rendered as an unlabelled chip; one this build knows and the
 * server omitted reads 0. Neither is an error — the mirror script is what stops
 * the two vocabularies diverging in the first place, and a deployed-mid-rollout
 * bundle should degrade rather than blank the page.
 */
function normalizeStageCounts(
  raw: { total: number; byStage: Record<string, number> } | null | undefined
): ReturnStageCounts | null {
  if (raw === null || raw === undefined) return null;

  const byStage = Object.fromEntries(
    RETURN_STAGE_VALUES.map((stage) => [stage, raw.byStage[stage] ?? 0])
  ) as Record<ReturnStage, number>;

  return { total: raw.total, byStage };
}

/**
 * Narrow the server's segment-count map to the vocabulary THIS build knows.
 *
 * Same degrade-don't-blank rule as {@link normalizeStageCounts}: a segment this
 * bundle has never heard of is dropped rather than rendered as an unlabelled
 * card; one it knows and the server omitted reads 0.
 */
function normalizeSegmentCounts(
  raw: { total: number; bySegment: Record<string, number> } | null | undefined
): ReturnSegmentCounts | null {
  if (raw === null || raw === undefined) return null;

  const bySegment = Object.fromEntries(
    RETURN_SEGMENT_VALUES.map((segment) => [segment, raw.bySegment[segment] ?? 0])
  ) as Record<ReturnSegment, number>;

  return { total: raw.total, bySegment };
}

export function parseReturnList(raw: unknown): ParsedReturnList {
  const envelope = z
    .object({
      items: z.array(z.unknown()).nullish(),
      total: z.number().nullish(),
      limit: z.number().nullish(),
      offset: z.number().nullish(),
      counts: returnBucketCountsSchema.nullish(),
      stageCounts: returnStageCountsSchema.nullish(),
      segmentCounts: returnSegmentCountsSchema.nullish(),
      tabCounts: z.object({ todo: z.number(), dispute: z.number(), transit: z.number(), closed: z.number() }).nullish(),
    })
    .safeParse(raw);

  if (!envelope.success) {
    return {
      items: [],
      droppedCount: 0,
      envelopeUnreadable: true,
      total: 0,
      counts: null,
      stageCounts: null,
      segmentCounts: null,
      tabCounts: null,
      limit: null,
      offset: null,
    };
  }

  const rawItems = envelope.data.items ?? [];
  const items: ReturnListItem[] = [];
  let droppedCount = 0;

  for (const rawItem of rawItems) {
    const parsed = returnListItemSchema.safeParse(rawItem);
    if (!parsed.success) {
      droppedCount += 1;
      continue;
    }
    items.push({
      id: parsed.data.id,
      sourceConnectionId: parsed.data.sourceConnectionId,
      externalReturnId: orNull(parsed.data.externalReturnId),
      internalOrderId: orNull(parsed.data.internalOrderId),
      externalOrderId: orNull(parsed.data.externalOrderId),
      origin: parsed.data.origin,
      bucket: parsed.data.bucket,
      rawStatus: orNull(parsed.data.rawStatus),
      openedAt: orNull(parsed.data.openedAt),
      authorizedAt: orNull(parsed.data.authorizedAt),
      declinedAt: orNull(parsed.data.declinedAt),
      closedAt: orNull(parsed.data.closedAt),
      sourceCancelledAt: orNull(parsed.data.sourceCancelledAt),
      kind: parsed.data.kind === 'complaint' ? 'complaint' : 'return',
      complaint: toComplaint(parsed.data.complaint),
      createdAt: parsed.data.createdAt,
      updatedAt: parsed.data.updatedAt,
      counters: {
        lineCount: parsed.data.counters?.lineCount ?? 0,
        notReturnedLineCount: parsed.data.counters?.notReturnedLineCount ?? 0,
        quantityAdvised: parsed.data.counters?.quantityAdvised ?? 0,
        notReturnedQuantityAdvised: parsed.data.counters?.notReturnedQuantityAdvised ?? 0,
        quantityReceived: parsed.data.counters?.quantityReceived ?? 0,
        quantityRestocked: parsed.data.counters?.quantityRestocked ?? 0,
        quantityScrapped: parsed.data.counters?.quantityScrapped ?? 0,
      },
      // `null`, NOT `false`, when the server did not report it (#2381). The two
      // are different claims: `false` says the operator's stock is fine, which
      // an absent field is no evidence for. `null` renders no badge — and the
      // row itself is still returned, because a missing flag is not a reason to
      // drop a return the operator needs to see.
      restockBlocked: parsed.data.restockBlocked ?? null,
      ...(parsed.data.summary
        ? {
            summary: {
              number: parsed.data.summary.number ?? parsed.data.id,
              product: orNull(parsed.data.summary.product),
              more: parsed.data.summary.more ?? 0,
              imageUrl: orNull(parsed.data.summary.imageUrl),
              amount: orNull(parsed.data.summary.amount),
              currency: orNull(parsed.data.summary.currency),
              buyer: orNull(parsed.data.summary.buyer),
              refundDueAt: orNull(parsed.data.summary.refundDueAt),
            },
          }
        : {}),
    });
  }

  return {
    items,
    droppedCount,
    envelopeUnreadable: false,
    total: envelope.data.total ?? items.length,
    counts: envelope.data.counts ?? null,
    stageCounts: normalizeStageCounts(envelope.data.stageCounts),
    segmentCounts: normalizeSegmentCounts(envelope.data.segmentCounts),
    tabCounts: envelope.data.tabCounts ?? null,
    limit: envelope.data.limit ?? null,
    offset: envelope.data.offset ?? null,
  };
}

const ingestionAvailabilitySchema = z.object({
  configured: z.boolean(),
  connectionIds: z.array(z.string()).nullish(),
});

/**
 * Parse the ingestion-availability fact.
 *
 * An unreadable response returns `null` rather than `configured: false`,
 * because `false` is a positive claim about the operator's configuration and a
 * parse failure is not evidence for it. The caller renders the neutral empty
 * state on `null`.
 */
export function parseReturnIngestionAvailability(
  raw: unknown,
): { configured: boolean; connectionIds: string[] } | null {
  const parsed = ingestionAvailabilitySchema.safeParse(raw);
  if (!parsed.success) return null;
  return { configured: parsed.data.configured, connectionIds: parsed.data.connectionIds ?? [] };
}
