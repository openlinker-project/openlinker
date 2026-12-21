/**
 * Return Custody Write Schemas
 *
 * Parsers for the three per-line custody writes (#2380) — receive, dispose and
 * the not-returned write-off.
 *
 * The feature's rule holds here as everywhere: a response is PARSED, never
 * cast, so a contract break surfaces as a named failure instead of an
 * `undefined` rendered into a counter cell an operator then trusts.
 *
 * Two shapes are deliberately lenient. `custodyState` / `moneyState` /
 * `disposition` are read as plain strings, because a state this build predates
 * must still round-trip — the write HAPPENED, and refusing to read its result
 * would report a failure for a change that landed. And `restockBlocked` is read
 * off a 2xx body: it is never an error, it is the disposition succeeding while
 * the stock write did not.
 *
 * @module apps/web/src/features/returns/api
 */
import { z } from 'zod/v4';
import { getMessages } from '../../../shared/i18n';
import type {
  BundleRefundHint,
  BundleReturnPreview,
  ReturnOrderLineSuggestion,
  AttestReturnLineStockResult,
  ConfirmReturnRefundResult,
  DisposeReturnLineResult,
  MarkReturnLineNotReturnedResult,
  ReceiveReturnLineResult,
  ReturnLineCounters,
} from './returns.types';

/** A custody write's response could not be read. */
export class ReturnCustodyResultUnreadableError extends Error {
  constructor() {
    super(getMessages('returns').apiErrors.resultUnreadable);
    this.name = 'ReturnCustodyResultUnreadableError';
  }
}

const lineCountersSchema = z.object({
  id: z.string(),
  quantityAdvised: z.number(),
  quantityReceived: z.number(),
  quantityRestocked: z.number(),
  quantityScrapped: z.number(),
  custodyState: z.string(),
  moneyState: z.string(),
  disposition: z.string().nullish(),
  receivedAt: z.string().nullish(),
  disposedAt: z.string().nullish(),
});

const restockBlockedSchema = z.object({
  eventId: z.string(),
  quantity: z.number(),
  sku: z.string().nullish(),
  reason: z.string(),
  detail: z.string().nullish(),
  connectionId: z.string().nullish(),
  connectionName: z.string().nullish(),
  state: z.string(),
});

const receiveResultSchema = z.object({
  line: lineCountersSchema,
  eventId: z.string(),
});

const disposeResultSchema = z.object({
  line: lineCountersSchema,
  eventId: z.string(),
  restockBlocked: restockBlockedSchema.nullish(),
  restockBlockedComponents: z.array(restockBlockedSchema).nullish(),
});

const bundlePreviewSchema = z.object({
  isBundle: z.boolean(),
  paidPerUnitGross: z.number().nullish(),
  components: z.array(
    z.object({
      variantId: z.string(),
      sku: z.string().nullish(),
      perUnit: z.number(),
      standaloneUnitPriceGross: z.number().nullish(),
      shareGross: z.number().nullish(),
      shareBasis: z.string().nullish(),
    })
  ),
  splitRefusal: z.string().nullish(),
  splitRefusalVariantIds: z.array(z.string()).nullish(),
  returnedShareGross: z.number().nullish(),
  allegroRefundHintGross: z.number().nullish(),
});

const orderLineSuggestionSchema = z.object({
  candidates: z.array(
    z.object({
      id: z.string(),
      price: z.number(),
      quantity: z.number(),
      sku: z.string().nullish(),
    })
  ),
  suggestedOrderLineId: z.string().nullish(),
  basis: z.string().nullish(),
  alreadyResolvedOrderLineId: z.string().nullish(),
});

const bundleRefundHintSchema = z.object({
  applicable: z.boolean(),
  hintGross: z.number().nullish(),
  paidForSetGross: z.number().nullish(),
  keptStandaloneGross: z.number().nullish(),
});

export function parseBundleRefundHint(raw: unknown): BundleRefundHint {
  const parsed = bundleRefundHintSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ReturnCustodyResultUnreadableError();
  }
  return {
    applicable: parsed.data.applicable,
    hintGross: orNull(parsed.data.hintGross),
    paidForSetGross: orNull(parsed.data.paidForSetGross),
    keptStandaloneGross: orNull(parsed.data.keptStandaloneGross),
  };
}

export function parseBundleReturnPreview(raw: unknown): BundleReturnPreview {
  const parsed = bundlePreviewSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ReturnCustodyResultUnreadableError();
  }
  const data = parsed.data;
  return {
    isBundle: data.isBundle,
    paidPerUnitGross: orNull(data.paidPerUnitGross),
    components: data.components.map((component) => ({
      variantId: component.variantId,
      sku: orNull(component.sku),
      perUnit: component.perUnit,
      standaloneUnitPriceGross: orNull(component.standaloneUnitPriceGross),
      shareGross: orNull(component.shareGross),
      shareBasis: orNull(component.shareBasis),
    })),
    splitRefusal: orNull(data.splitRefusal),
    splitRefusalVariantIds: data.splitRefusalVariantIds ?? [],
    returnedShareGross: orNull(data.returnedShareGross),
    allegroRefundHintGross: orNull(data.allegroRefundHintGross),
  };
}

export function parseReturnOrderLineSuggestion(raw: unknown): ReturnOrderLineSuggestion {
  const parsed = orderLineSuggestionSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ReturnCustodyResultUnreadableError();
  }
  const data = parsed.data;
  return {
    candidates: data.candidates.map((candidate) => ({
      id: candidate.id,
      price: candidate.price,
      quantity: candidate.quantity,
      sku: orNull(candidate.sku),
    })),
    suggestedOrderLineId: orNull(data.suggestedOrderLineId),
    basis: orNull(data.basis),
    alreadyResolvedOrderLineId: orNull(data.alreadyResolvedOrderLineId),
  };
}

function orNull<T>(value: T | null | undefined): T | null {
  return value === undefined || value === null ? null : value;
}

function toCounters(raw: z.infer<typeof lineCountersSchema>): ReturnLineCounters {
  return {
    id: raw.id,
    quantityAdvised: raw.quantityAdvised,
    quantityReceived: raw.quantityReceived,
    quantityRestocked: raw.quantityRestocked,
    quantityScrapped: raw.quantityScrapped,
    custodyState: raw.custodyState,
    moneyState: raw.moneyState,
    disposition: orNull(raw.disposition),
    receivedAt: orNull(raw.receivedAt),
    disposedAt: orNull(raw.disposedAt),
  };
}

export function parseReceiveReturnLineResult(raw: unknown): ReceiveReturnLineResult {
  const parsed = receiveResultSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ReturnCustodyResultUnreadableError();
  }
  return { line: toCounters(parsed.data.line), eventId: parsed.data.eventId };
}

export function parseMarkNotReturnedResult(raw: unknown): MarkReturnLineNotReturnedResult {
  const parsed = receiveResultSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ReturnCustodyResultUnreadableError();
  }
  return { line: toCounters(parsed.data.line), eventId: parsed.data.eventId };
}

const attestResultSchema = z.object({
  line: lineCountersSchema,
  eventIds: z.array(z.string()),
});

export function parseAttestReturnLineStockResult(raw: unknown): AttestReturnLineStockResult {
  const parsed = attestResultSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ReturnCustodyResultUnreadableError();
  }
  return { line: toCounters(parsed.data.line), eventIds: parsed.data.eventIds };
}

const confirmRefundSchema = z.object({
  moneyState: z.string(),
  claimedLineIds: z.array(z.string()),
  moneyMoved: z.boolean(),
  refundRecordWritten: z.boolean(),
  refundRecordId: z.string().nullish(),
  providerMessage: z.string().nullish(),
});

export function parseConfirmReturnRefundResult(raw: unknown): ConfirmReturnRefundResult {
  const parsed = confirmRefundSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ReturnCustodyResultUnreadableError();
  }
  return {
    moneyState: parsed.data.moneyState,
    claimedLineIds: parsed.data.claimedLineIds,
    moneyMoved: parsed.data.moneyMoved,
    refundRecordWritten: parsed.data.refundRecordWritten,
    refundRecordId: orNull(parsed.data.refundRecordId),
    providerMessage: orNull(parsed.data.providerMessage),
  };
}

export function parseDisposeReturnLineResult(raw: unknown): DisposeReturnLineResult {
  const parsed = disposeResultSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ReturnCustodyResultUnreadableError();
  }

  const blocked = parsed.data.restockBlocked;

  return {
    line: toCounters(parsed.data.line),
    eventId: parsed.data.eventId,
    // Absent means the stock write LANDED (or there was none to make). It must
    // never be synthesised into a block: a false alarm on a healthy restock
    // trains the operator to ignore the real ones.
    restockBlocked:
      blocked === undefined || blocked === null
        ? null
        : {
            eventId: blocked.eventId,
            quantity: blocked.quantity,
            sku: orNull(blocked.sku),
            reason: blocked.reason,
            detail: orNull(blocked.detail),
            connectionId: orNull(blocked.connectionId),
            connectionName: orNull(blocked.connectionName),
            state: blocked.state,
          },
    restockBlockedComponents: (parsed.data.restockBlockedComponents ?? []).map((item) => ({
      eventId: item.eventId,
      quantity: item.quantity,
      sku: orNull(item.sku),
      reason: item.reason,
      detail: orNull(item.detail),
      connectionId: orNull(item.connectionId),
      connectionName: orNull(item.connectionName),
      state: item.state,
    })),
  };
}
