/**
 * Rule samples (#4437)
 *
 * A sample order built from the same facts the conditions read - channel, tax number, invoice
 * wish, gross amount, currency, payment - and turned into the dry-run endpoint's `sampleOrder`.
 * The server traces it; nothing here decides what an order gets.
 *
 * Used twice: the composer's "Check on an example" step, and the order check's "Example from the
 * table" card, which traces a matrix line's example against the saved rules only.
 *
 * @module features/sales-documents/lib
 */
import type { PaymentMethod } from '../../orders';
import type { SalesDocumentOrderFacts } from '../api/sales-document-channel.types';
import type {
  DryRunSalesDocumentRuleInput,
  SalesDocumentConditionInput,
  SalesDocumentDryRunSampleOrderInput,
} from '../api/sales-document-rules.types';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import { RULE_PAYMENT_METHOD_VALUES, toConditionViews } from './rule-conditions';

export type SampleTri = 'yes' | 'no' | 'unknown';
export type SamplePayment = (typeof RULE_PAYMENT_METHOD_VALUES)[number];

export interface RuleSample {
  /** A channel id; empty is an order with no known source. */
  ch: string;
  tax: SampleTri;
  wants: SampleTri;
  /** As typed; a comma is a decimal point. */
  total: string;
  cur: string;
  /** Empty is unknown. */
  pay: SamplePayment | '';
}

/**
 * A country no order ships to. A trace-only dry run scopes its candidate here, so the candidate is
 * never folded into the sample's country and the trace shows the saved rules alone; a sample for
 * the rest of the world ships here, so it reaches the rest-of-world rules.
 */
export const NO_MARKET_COUNTRY = 'ZZ';
const REST_OF_WORLD = '*';

/**
 * The mockup's five sample orders, on the channels this install has: a first channel with a tax
 * number paying online, a second with nothing known, a third paying by transfer, the first again
 * on cash on delivery without a tax number, and an order with no known source.
 */
export function ruleSamples(channelIds: readonly string[]): RuleSample[] {
  const at = (i: number): string => channelIds[i] ?? channelIds[0] ?? '';
  const out: RuleSample[] = [
    { ch: at(0), tax: 'yes', wants: 'yes', total: '600', cur: 'PLN', pay: 'online' },
    { ch: at(1), tax: 'unknown', wants: 'unknown', total: '89', cur: 'PLN', pay: 'online' },
    { ch: at(2), tax: 'yes', wants: 'yes', total: '1480', cur: 'PLN', pay: 'bank_transfer' },
    { ch: at(0), tax: 'no', wants: 'no', total: '150', cur: 'PLN', pay: 'cash_on_delivery' },
    { ch: '', tax: 'yes', wants: 'yes', total: '350', cur: 'PLN', pay: '' },
  ];
  // With fewer than three channels some samples repeat; one chip per distinct sample.
  const seen = new Set<string>();
  return out.filter((s) => {
    const key = JSON.stringify(s);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A select's value as a sample payment; anything else is unknown. */
export function toSamplePayment(value: string): SamplePayment | '' {
  return RULE_PAYMENT_METHOD_VALUES.find((p) => p === value) ?? '';
}

const amountOf = (text: string): number => Number(text.replace(',', '.')) || 0;
const tri = (t: SampleTri): boolean | undefined => (t === 'unknown' ? undefined : t === 'yes');

/** The dry run's sample order; an unknown fact stays absent, never a defaulted false. */
export function sampleOrderOf(
  sample: RuleSample,
  country: string
): SalesDocumentDryRunSampleOrderInput {
  const out: SalesDocumentDryRunSampleOrderInput = {
    country: country === REST_OF_WORLD ? NO_MARKET_COUNTRY : country,
    totalGross: amountOf(sample.total),
    currency: sample.cur,
  };
  const tax = tri(sample.tax);
  const wants = tri(sample.wants);
  if (tax !== undefined) out.buyerHasTaxId = tax;
  if (wants !== undefined) out.buyerWantsInvoice = wants;
  if (sample.ch) out.sourceConnectionId = sample.ch;
  if (sample.pay) out.paymentMethod = sample.pay;
  return out;
}

/** The sample as the routing trace reads an order's facts. */
export function sampleFacts(
  sample: RuleSample,
  country: string,
  placedAt: string
): SalesDocumentOrderFacts {
  const order = sampleOrderOf(sample, country);
  return {
    country: order.country,
    sourceConnectionId: order.sourceConnectionId ?? null,
    buyerHasTaxId: order.buyerHasTaxId,
    buyerWantsInvoice: order.buyerWantsInvoice,
    totalGross: String(order.totalGross),
    currency: order.currency,
    paymentMethod: order.paymentMethod ?? null,
    placedAt,
  };
}

/**
 * A dry run that traces the sample under the saved rules alone.
 *
 * shortcut: the endpoint needs a candidate, so it gets one scoped to `NO_MARKET_COUNTRY`, which is
 * never folded into the sample's own country; replace with a facts-only trace endpoint when the
 * backend has one.
 */
export function savedRulesDryRun(
  sample: RuleSample,
  country: string,
  connectionId: string,
  documentKind: ConcreteDocumentKind
): DryRunSalesDocumentRuleInput {
  return {
    country: NO_MARKET_COUNTRY,
    conditions: [{ field: 'orderCountry', op: 'eq', stringValue: NO_MARKET_COUNTRY }],
    documentKind,
    connectionId,
    sampleOrder: sampleOrderOf(sample, country),
  };
}

/**
 * One order the given rules all match, for a matrix line: one rule, or two that overlap. Each fact
 * takes a value every rule's condition on it accepts; a fact no rule names stays unknown. The
 * server's trace is what the order check shows, so an example that misses still explains itself.
 */
export function exampleSample(
  rules: readonly { conditions: SalesDocumentConditionInput[] }[],
  channel: string | null
): RuleSample {
  const sample: RuleSample = {
    ch: channel ?? '',
    tax: 'unknown',
    wants: 'unknown',
    total: '600',
    cur: 'PLN',
    pay: '',
  };
  let lo = 0;
  let hi = Number.POSITIVE_INFINITY;
  let pays: PaymentMethod[] | null = null;
  for (const view of rules.flatMap((r) => toConditionViews(r.conditions))) {
    if (view.f === 'tax') sample.tax = view.v ? 'yes' : 'no';
    else if (view.f === 'wants') sample.wants = view.v ? 'yes' : 'no';
    else if (view.f === 'currency') sample.cur = view.v;
    else if (view.f === 'pay') pays = pays ? pays.filter((p) => view.v.includes(p)) : [...view.v];
    else if (view.f === 'total') {
      if (view.lo !== null) lo = Math.max(lo, Number(view.lo));
      if (view.hi !== null) hi = Math.min(hi, Number(view.hi));
      sample.cur = view.cur;
    } else if (view.f === 'channel' && !channel && !view.not && view.v.length)
      sample.ch = view.v[0];
  }
  const total =
    hi === Number.POSITIVE_INFINITY ? lo + 500 : lo === 0 ? Math.max(1, hi - 50) : (lo + hi) / 2;
  sample.total = String(Math.round(total * 100) / 100);
  const pay = pays?.find((p): p is SamplePayment =>
    (RULE_PAYMENT_METHOD_VALUES as readonly string[]).includes(p)
  );
  sample.pay = pays ? pay ?? '' : 'online';
  return sample;
}

/** The order check's `example` URL param: the sample, the market it ships to, and its label. */
export interface PickedExample {
  sample: RuleSample;
  country: string;
  label: string;
}

export function encodePickedExample(example: PickedExample): string {
  return JSON.stringify(example);
}

/** Anything but a well-formed example reads as none, never as a guessed one. */
export function decodePickedExample(raw: string | null): PickedExample | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PickedExample>;
    const s = value.sample;
    const tris: readonly string[] = ['yes', 'no', 'unknown'];
    if (
      typeof value.country !== 'string' ||
      typeof value.label !== 'string' ||
      !s ||
      typeof s.ch !== 'string' ||
      !tris.includes(s.tax) ||
      !tris.includes(s.wants) ||
      typeof s.total !== 'string' ||
      typeof s.cur !== 'string' ||
      (s.pay !== '' && !(RULE_PAYMENT_METHOD_VALUES as readonly string[]).includes(s.pay))
    )
      return null;
    return { sample: s, country: value.country, label: value.label };
  } catch {
    return null;
  }
}
