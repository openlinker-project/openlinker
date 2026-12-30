/**
 * Return Detail Schema
 *
 * Zod parse of the `GET /returns/:returnId` projection and of the
 * `POST /returns/:returnId/decline` result (#2336).
 *
 * It follows `returns.schema.ts` (#2335) on `.nullish()` — OpenLinker
 * serialises an absent optional field as JSON `null`, and a bare `.optional()`
 * rejects it (#939) — and departs from it on two points, both deliberate.
 *
 * **The envelope THROWS rather than degrading.** The list can render an
 * unreadable page as "0 rows, N dropped" because the page is a set. A detail is
 * one record: a header of blanks is not a partial view of a return, it is a
 * screen making claims about a return it could not read. So an unreadable
 * envelope raises {@link ReturnDetailUnreadableError} and the page shows an
 * error state that says the record could not be read — distinct from the
 * network-failure state, which points the operator at a problem they do not
 * have.
 *
 * **A malformed LINE drops itself and is counted**, exactly as a malformed row
 * does in the list, and for the same reason: one bad line must not cost the
 * operator the other nine.
 *
 * **An unrecognised union VALUE never drops a line.** `custodyState`,
 * `moneyState`, `disposition` and `reason` are read as plain strings. A value
 * this build predates is a real state of a real parcel; rendering it verbatim
 * is honest, and dropping the line would hide goods that physically exist.
 * `bucket` and `origin` are the exception and stay closed — they are the header
 * of the record and the whole page branches on them.
 *
 * @module apps/web/src/features/returns/api
 */
import { z } from 'zod/v4';
import { getMessages, interpolate } from '../../../shared/i18n';
import {
  RETURN_BUCKET_VALUES,
  RETURN_ORIGIN_VALUES,
  RETURN_RESTOCK_TARGET_STATUS_VALUES,
  type ReturnComplaint,
  type ReturnDeclineAvailability,
  type ReturnDetail,
  type ReturnLine,
  type ReturnRestockTarget,
  type ReturnRestockTargetStatus,
  type DeclineReturnResult,
} from './returns.types';

/**
 * The server answered, and this build could not read the record.
 *
 * A distinct error type rather than a generic `Error` so the page can tell it
 * apart from an `ApiError` (network / HTTP) and say something true about each.
 */
export class ReturnDetailUnreadableError extends Error {
  readonly returnId: string;

  constructor(returnId: string) {
    super(interpolate(getMessages('returns').apiErrors.detailUnreadable, { returnId }));
    this.name = 'ReturnDetailUnreadableError';
    this.returnId = returnId;
  }
}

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

const returnLineSchema = z.object({
  id: z.string(),
  lineIndex: z.number(),
  externalLineId: z.string().nullish(),
  resolvedOrderLineId: z.string().nullish(),
  offerId: z.string().nullish(),
  sku: z.string().nullish(),
  name: z.string().nullish(),
  reason: z.string(),
  quantityAdvised: z.number(),
  quantityReceived: z.number(),
  quantityRestocked: z.number(),
  quantityScrapped: z.number(),
  custodyState: z.string(),
  moneyState: z.string(),
  disposition: z.string().nullish(),
  receivedAt: z.string().nullish(),
  disposedAt: z.string().nullish(),
  note: z.string().nullish(),
  sourceReasonCode: z.string().nullish(),
  sourceReasonLabel: z.string().nullish(),
  commissionClaimId: z.string().nullish(),
  commissionClaimStatus: z.string().nullish(),
  commissionClaimedAt: z.string().nullish(),
});

const restockBlockSchema = z.object({
  eventId: z.string(),
  returnLineId: z.string(),
  quantity: z.number(),
  sku: z.string().nullish(),
  reason: z.string(),
  detail: z.string().nullish(),
  connectionId: z.string().nullish(),
  connectionName: z.string().nullish(),
  state: z.string(),
});

const restockAttestationSchema = z.object({
  eventId: z.string(),
  returnLineId: z.string(),
  quantity: z.number(),
  actorUserId: z.string().nullish(),
  occurredAt: z.string(),
  note: z.string().nullish(),
});

const refundSchema = z.object({
  id: z.string(),
  amount: z.string(),
  currency: z.string(),
  reason: z.string(),
  note: z.string().nullish(),
  recordedAt: z.string(),
  executedBy: z.string(),
});

const restockTargetSchema = z.object({
  status: z.string(),
  connectionId: z.string().nullish(),
  connectionName: z.string().nullish(),
  candidateCount: z.number().nullish(),
  sourceRestocksOnReturn: z.boolean().nullish(),
});

const declineAvailabilitySchema = z.object({
  supported: z.boolean(),
  reason: z.string().nullish(),
});

/** #2377 — the counter rollup, mirroring the list schema's own defaulted shape. */
const returnCountersSchema = z.object({
  lineCount: z.number().nullish(),
  notReturnedLineCount: z.number().nullish(),
  quantityAdvised: z.number().nullish(),
  notReturnedQuantityAdvised: z.number().nullish(),
  quantityReceived: z.number().nullish(),
  quantityRestocked: z.number().nullish(),
  quantityScrapped: z.number().nullish(),
});

const returnDetailSchema = z.object({
  id: z.string(),
  counters: returnCountersSchema.nullish(),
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
  // What the operator sent with a refusal made in OpenLinker (#4624); absent for one made in the channel.
  decline: z
    .object({ reasonCode: z.string(), reason: z.string().nullable(), comment: z.string().nullable() })
    .nullish(),
  closedAt: z.string().nullish(),
  sourceCancelledAt: z.string().nullish(),
  kind: z.string().nullish(),
  complaint: complaintSchema,
  exchange: z
    .object({ connectionId: z.string(), externalOrderId: z.string().nullable(), requestedAt: z.string(), createdAt: z.string().nullable() })
    .nullish(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lines: z.array(z.unknown()).nullish(),
  declineAvailability: declineAvailabilitySchema.nullish(),
  authorizeAvailability: declineAvailabilitySchema.nullish(),
  commissionClaimSupported: z.boolean().nullish(),
  refundPaymentSupported: z.boolean().nullish(),
  // Keyed by return-line id (#3498 review) — several `InventoryMaster`
  // connections can resolve a different owner per LINE, so one shared answer
  // for the whole return could not represent that. `z.record` rather than
  // `z.unknown()` per element: an unreadable individual target degrades to
  // `UNREADABLE_RESTOCK_TARGET` below by KEY, never by dropping the whole map.
  restockTargets: z.record(z.string(), restockTargetSchema).nullish(),
  // `z.unknown()` per element, parsed row by row below, so ONE unreadable block
  // does not discard the rest — the list schema's own rule.
  restockBlocks: z.array(z.unknown()).nullish(),
  restockAttestations: z.array(z.unknown()).nullish(),
  refunds: z.array(z.unknown()).nullish(),
  orderCurrency: z.string().nullish(),
});

const declineResultSchema = z.object({
  outcome: z.string(),
  changeId: z.string().nullish(),
  declinedAt: z.string().nullish(),
  refusalReason: z.string().nullish(),
});

/**
 * Parse an array element-by-element, dropping only what it cannot read.
 *
 * One malformed block must not discard the others: each is an independent alarm
 * about a different line's goods.
 */
function parseList<T>(
  raw: unknown,
  schema: { safeParse: (value: unknown) => { success: boolean; data?: T } }
): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  for (const item of raw) {
    const parsed = schema.safeParse(item);
    if (parsed.success && parsed.data !== undefined) out.push(parsed.data);
  }
  return out;
}

/** Collapse `undefined` and `null` — both mean "not reported" — onto `null`. */
function orNull<T>(value: T | null | undefined): T | null {
  return value === undefined || value === null ? null : value;
}

/**
 * The fallback when the server sent no readable `restockTarget`.
 *
 * `adapter-unresolved` rather than `no-inventory-master`, deliberately: an
 * unreadable response is not evidence that the operator has configured no
 * master, and telling them they have not sends them to fix something that is
 * not broken. This value says only "OpenLinker cannot tell you right now",
 * which is exactly what is true.
 */
const UNREADABLE_RESTOCK_TARGET: ReturnRestockTarget = {
  status: 'adapter-unresolved',
  connectionId: null,
  connectionName: null,
  candidateCount: null,
};

/**
 * Narrow the wire status, degrading an unknown value rather than trusting it.
 *
 * A status this build does not know must NOT reach the copy map, which would
 * render nothing where a destination sentence belongs. Degrading to
 * `adapter-unresolved` states the honest thing — this build cannot say where
 * stock would land — instead of a blank.
 */
function toRestockTargetStatus(raw: string): ReturnRestockTargetStatus {
  return (RETURN_RESTOCK_TARGET_STATUS_VALUES as readonly string[]).includes(raw)
    ? (raw as ReturnRestockTargetStatus)
    : 'adapter-unresolved';
}

/**
 * The fallback when the server sent no readable `declineAvailability`.
 *
 * `supported: false` with a reason of `null`, matching the backend's own
 * asymmetry: `false` is the reliable direction (its two causes are properties
 * of the record and the platform, and no retry changes either), whereas a
 * fabricated `true` would render an enabled button for a write the source may
 * never accept. The UI renders the unrecognised-reason sentence, which says
 * OpenLinker could not establish whether the channel accepts a decline — a
 * different claim from "the channel does not accept one".
 */
const UNREADABLE_DECLINE_AVAILABILITY: ReturnDeclineAvailability = {
  supported: false,
  reason: null,
};

/**
 * Parse one return with its lines.
 *
 * @throws {ReturnDetailUnreadableError} when the envelope itself is unreadable.
 */
export function parseReturnDetail(raw: unknown, returnId: string): ReturnDetail {
  const parsed = returnDetailSchema.safeParse(raw);

  if (!parsed.success) {
    throw new ReturnDetailUnreadableError(returnId);
  }

  const lines: ReturnLine[] = [];
  let droppedLineCount = 0;

  for (const rawLine of parsed.data.lines ?? []) {
    const line = returnLineSchema.safeParse(rawLine);
    if (!line.success) {
      droppedLineCount += 1;
      continue;
    }
    lines.push({
      id: line.data.id,
      lineIndex: line.data.lineIndex,
      externalLineId: orNull(line.data.externalLineId),
      resolvedOrderLineId: orNull(line.data.resolvedOrderLineId),
      offerId: orNull(line.data.offerId),
      sku: orNull(line.data.sku),
      name: orNull(line.data.name),
      reason: line.data.reason,
      quantityAdvised: line.data.quantityAdvised,
      quantityReceived: line.data.quantityReceived,
      quantityRestocked: line.data.quantityRestocked,
      quantityScrapped: line.data.quantityScrapped,
      custodyState: line.data.custodyState,
      moneyState: line.data.moneyState,
      disposition: orNull(line.data.disposition),
      receivedAt: orNull(line.data.receivedAt),
      disposedAt: orNull(line.data.disposedAt),
      note: orNull(line.data.note),
      sourceReasonCode: orNull(line.data.sourceReasonCode),
      sourceReasonLabel: orNull(line.data.sourceReasonLabel),
      commissionClaimId: orNull(line.data.commissionClaimId),
      commissionClaimStatus: orNull(line.data.commissionClaimStatus),
      commissionClaimedAt: orNull(line.data.commissionClaimedAt),
    });
  }

  const availability = parsed.data.declineAvailability;
  const targetsByLine = parsed.data.restockTargets;

  return {
    id: parsed.data.id,
    // #2377 — the detail response spreads the same list-item projection, so the
    // counters are present. Defaulted rather than required for the same reason
    // the list schema defaults them: a response predating #2377 is still a
    // readable return, and losing it over a missing projection is worse than
    // deriving `Awaiting parcel`.
    counters: {
      lineCount: parsed.data.counters?.lineCount ?? 0,
      notReturnedLineCount: parsed.data.counters?.notReturnedLineCount ?? 0,
      quantityAdvised: parsed.data.counters?.quantityAdvised ?? 0,
      notReturnedQuantityAdvised: parsed.data.counters?.notReturnedQuantityAdvised ?? 0,
      quantityReceived: parsed.data.counters?.quantityReceived ?? 0,
      quantityRestocked: parsed.data.counters?.quantityRestocked ?? 0,
      quantityScrapped: parsed.data.counters?.quantityScrapped ?? 0,
    },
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
    decline: parsed.data.decline ?? null,
    closedAt: orNull(parsed.data.closedAt),
    sourceCancelledAt: orNull(parsed.data.sourceCancelledAt),
    kind: parsed.data.kind === 'complaint' ? 'complaint' : 'return',
    complaint: toComplaint(parsed.data.complaint),
    exchange: parsed.data.exchange ?? null,
    createdAt: parsed.data.createdAt,
    updatedAt: parsed.data.updatedAt,
    // The server orders by `lineIndex`; this preserves that order rather than
    // re-sorting, so the page shows the sequence the source reported.
    lines,
    droppedLineCount,
    declineAvailability:
      availability === undefined || availability === null
        ? UNREADABLE_DECLINE_AVAILABILITY
        : { supported: availability.supported, reason: orNull(availability.reason) },
    // Unreadable reads as "cannot", for the decline's reason: an enabled button
    // for a write the channel may refuse is the worse failure.
    authorizeAvailability:
      parsed.data.authorizeAvailability === undefined || parsed.data.authorizeAvailability === null
        ? UNREADABLE_DECLINE_AVAILABILITY
        : {
            supported: parsed.data.authorizeAvailability.supported,
            reason: orNull(parsed.data.authorizeAvailability.reason),
          },
    // Absent or unreadable reads as "no claims", like the decline: no button
    // for a write the channel may not take.
    commissionClaimSupported: parsed.data.commissionClaimSupported === true,
    refundPaymentSupported: parsed.data.refundPaymentSupported === true,
    // An unreadable or absent array degrades to EMPTY, and that is safe ONLY
    // here: the row flag is what claims "this return has a problem", and it
    // degrades to `null` (not reported) rather than to `false`. If the detail's
    // blocks were the only signal, an empty-on-unreadable would assert the
    // operator's stock is fine — which is why the two degrade differently.
    // The DETAIL read reports the blocks themselves, so the row-level summary
    // flag is `null` here — "not reported by this read", never `false`.
    restockBlocked: null,
    refunds: parseList(parsed.data.refunds, refundSchema).map((refund) => ({
      id: refund.id,
      amount: refund.amount,
      currency: refund.currency,
      reason: refund.reason,
      note: orNull(refund.note),
      recordedAt: refund.recordedAt,
      executedBy: refund.executedBy,
    })),
    orderCurrency: orNull(parsed.data.orderCurrency),
    restockBlocks: parseList(parsed.data.restockBlocks, restockBlockSchema).map((block) => ({
      eventId: block.eventId,
      returnLineId: block.returnLineId,
      quantity: block.quantity,
      sku: orNull(block.sku),
      reason: block.reason,
      detail: orNull(block.detail),
      connectionId: orNull(block.connectionId),
      connectionName: orNull(block.connectionName),
      state: block.state,
    })),
    restockAttestations: parseList(
      parsed.data.restockAttestations,
      restockAttestationSchema
    ).map((attestation) => ({
      eventId: attestation.eventId,
      returnLineId: attestation.returnLineId,
      quantity: attestation.quantity,
      actorUserId: orNull(attestation.actorUserId),
      occurredAt: attestation.occurredAt,
      note: orNull(attestation.note),
    })),
    // Keyed by return-line id (#3498 review): built from EVERY line this
    // parse read, never only from the keys the server sent, so a line whose
    // target the server omitted (or that failed to parse) still gets the
    // unreadable fallback rather than leaving the dispose form with no entry
    // to read at all.
    restockTargets: Object.fromEntries(
      lines.map((line): [string, ReturnRestockTarget] => {
        const target = targetsByLine?.[line.id];
        return [
          line.id,
          target === undefined || target === null
            ? UNREADABLE_RESTOCK_TARGET
            : {
                status: toRestockTargetStatus(target.status),
                connectionId: orNull(target.connectionId),
                connectionName: orNull(target.connectionName),
                candidateCount: orNull(target.candidateCount),
                sourceRestocksOnReturn: target.sourceRestocksOnReturn === true,
              },
        ];
      })
    ),
  };
}

/**
 * Parse the decline result.
 *
 * `outcome` is read as a plain string: an outcome this build predates must
 * still be reported to the operator (as the unrecognised branch), because the
 * request was made and something happened at the source. Throwing here would
 * report a failure for a write that may well have succeeded.
 */
export function parseDeclineReturnResult(raw: unknown): DeclineReturnResult {
  const parsed = declineResultSchema.safeParse(raw);

  if (!parsed.success) {
    return { outcome: '', changeId: null, declinedAt: null, refusalReason: null };
  }

  return {
    outcome: parsed.data.outcome,
    changeId: orNull(parsed.data.changeId),
    declinedAt: orNull(parsed.data.declinedAt),
    refusalReason: orNull(parsed.data.refusalReason),
  };
}
