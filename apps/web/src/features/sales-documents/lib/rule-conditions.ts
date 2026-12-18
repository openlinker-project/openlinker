/**
 * Rule conditions - the per-channel screens' reading of a rule (#4437)
 *
 * The wire carries a rule as a flat list of conditions in the backend's DTO shape; the screens read
 * it as the mockup does: one channel set, one amount band (a `gte` and a `lt` merged), and the
 * yes/no and set conditions. Pure, so the matrix, the rule list and the composer read one answer.
 *
 * Deliberately NOT an evaluator: which rules collide is the server's `overlapsWith`, and what an
 * order gets is the order check's trace. Only the structure a screen draws from is derived here.
 *
 * @module apps/web/src/features/sales-documents/lib
 */
import type { PaymentMethod } from '../../orders';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import type { SalesDocumentConditionInput } from '../api/sales-document-rules.types';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';

export type RuleConditionView =
  | { f: 'channel'; v: string[]; not: boolean }
  | { f: 'tax'; v: boolean }
  | { f: 'wants'; v: boolean }
  /** Decimal strings, as the wire carries them; `null` is an open end. */
  | { f: 'total'; lo: string | null; hi: string | null; cur: string }
  | { f: 'currency'; v: string }
  | { f: 'pay'; v: PaymentMethod[] };

export type RuleField = RuleConditionView['f'];

/** The composer's add-condition order, which is also the order a sentence reads them in. */
export const RULE_FIELD_VALUES = [
  'channel',
  'tax',
  'wants',
  'total',
  'currency',
  'pay',
] as const satisfies readonly RuleField[];

/** The payment methods a rule can name; `unknown` is a fact, never a choice. */
export const RULE_PAYMENT_METHOD_VALUES = [
  'online',
  'cash_on_delivery',
  'bank_transfer',
] as const satisfies readonly PaymentMethod[];

export function toConditionViews(
  conditions: readonly SalesDocumentConditionInput[]
): RuleConditionView[] {
  const out: RuleConditionView[] = [];
  let total: Extract<RuleConditionView, { f: 'total' }> | null = null;
  for (const c of conditions) {
    switch (c.field) {
      case 'sourceConnection':
        out.push({ f: 'channel', v: c.values ?? [], not: c.op === 'notIn' });
        break;
      case 'buyerHasTaxId':
        out.push({ f: 'tax', v: c.boolValue === true });
        break;
      case 'buyerWantsInvoice':
        out.push({ f: 'wants', v: c.boolValue === true });
        break;
      case 'orderCurrency':
        out.push({ f: 'currency', v: c.stringValue ?? '' });
        break;
      case 'paymentMethod':
        out.push({ f: 'pay', v: (c.values ?? []) as PaymentMethod[] });
        break;
      case 'orderTotalGross': {
        if (!total) {
          total = { f: 'total', lo: null, hi: null, cur: c.currency ?? 'PLN' };
          out.push(total);
        }
        if (c.op === 'gte') total.lo = c.amount ?? null;
        else total.hi = c.amount ?? null;
        break;
      }
      case 'orderCountry':
        // A rule already belongs to one country; the condition adds nothing a screen draws.
        break;
    }
  }
  return out;
}

export function channelCondition(
  rule: Pick<SalesDocumentChannelRule, 'conditions'>
): Extract<RuleConditionView, { f: 'channel' }> | null {
  const c = toConditionViews(rule.conditions).find((x) => x.f === 'channel');
  return c && c.f === 'channel' ? c : null;
}

/** Can this rule ever apply to an order from `connectionId`? */
export function touchesChannel(
  rule: Pick<SalesDocumentChannelRule, 'conditions'>,
  connectionId: string
): boolean {
  const c = channelCondition(rule);
  return !c || c.v.includes(connectionId) !== c.not;
}

/** Rules naming the same channel set share a group in the list: `any`, `not:a+b` or `a+b`. */
export function ruleGroupKey(rule: Pick<SalesDocumentChannelRule, 'conditions'>): string {
  const c = channelCondition(rule);
  if (!c) return 'any';
  return `${c.not ? 'not:' : ''}${[...c.v].sort().join('+')}`;
}

/** The lower amount bound, for ordering a channel's lines; -1 when the rule names no amount. */
export function ruleAmountFrom(rule: Pick<SalesDocumentChannelRule, 'conditions'>): number {
  const t = toConditionViews(rule.conditions).find((x) => x.f === 'total');
  return t && t.f === 'total' ? Number(t.lo ?? 0) : -1;
}

/**
 * The order-check filters that show the orders a rule speaks about, for "Sprawdź na zamówieniach"
 * and a matrix line. `scope` (the channel page's connection) wins over the rule's own channel.
 */
export function ruleCheckSearch(
  rule: Pick<SalesDocumentChannelRule, 'conditions'> | null,
  country: string,
  scope: string | null
): URLSearchParams {
  const search = new URLSearchParams({ country });
  const views = rule ? toConditionViews(rule.conditions) : [];
  const ch = views.find((x) => x.f === 'channel');
  if (scope) search.set('connectionId', scope);
  else if (ch && ch.f === 'channel' && !ch.not && ch.v.length === 1)
    search.set('connectionId', ch.v[0]);
  for (const c of views) {
    if (c.f === 'tax') search.set('tax', c.v ? 'yes' : 'no');
    if (c.f === 'wants') search.set('wants', c.v ? 'yes' : 'no');
    if (c.f === 'total') {
      if (c.lo !== null) search.set('amountFrom', c.lo);
      if (c.hi !== null) search.set('amountBelow', c.hi);
    }
    if (c.f === 'currency') search.set('currency', c.v);
    if (c.f === 'pay' && c.v.length === 1) search.set('payment', c.v[0]);
  }
  return search;
}

/* ── The composer's draft ─────────────────────────────────────────── */

export interface RuleDraft {
  /** The conditions in the order they were added. */
  order: RuleField[];
  ch: string[];
  chNot: boolean;
  tax: boolean;
  wants: boolean;
  /** As typed; a comma is a decimal point. */
  lo: string;
  hi: string;
  cur: string;
  pay: PaymentMethod[];
  kind: ConcreteDocumentKind;
  /** The issuing connection id; empty until picked. */
  prov: string;
  /** `YYYY-MM-DD`. */
  from: string;
}

export function emptyDraft(today: string, channel: string | null): RuleDraft {
  return {
    order: ['channel'],
    ch: channel ? [channel] : [],
    chNot: false,
    tax: true,
    wants: true,
    lo: '',
    hi: '',
    cur: 'PLN',
    pay: [],
    kind: 'invoice',
    prov: '',
    from: today,
  };
}

export function draftFromRule(rule: SalesDocumentChannelRule, today: string): RuleDraft {
  const d: RuleDraft = {
    ...emptyDraft(today, null),
    order: [],
    kind: rule.documentKind,
    prov: rule.connectionId,
    from: rule.effectiveFrom.slice(0, 10),
  };
  for (const c of toConditionViews(rule.conditions)) {
    d.order.push(c.f);
    if (c.f === 'channel') {
      d.ch = c.v;
      d.chNot = c.not;
    } else if (c.f === 'tax') d.tax = c.v;
    else if (c.f === 'wants') d.wants = c.v;
    else if (c.f === 'currency') d.cur = c.v;
    else if (c.f === 'pay') d.pay = c.v;
    else {
      d.lo = c.lo ?? '';
      d.hi = c.hi ?? '';
      d.cur = c.cur;
    }
  }
  return d;
}

/** A typed amount as the wire's decimal string, `null` when empty, `undefined` when not a number. */
export function parseAmount(text: string): string | null | undefined {
  const t = text.trim().replace(',', '.');
  if (t === '') return null;
  return /^\d+(\.\d{1,2})?$/.test(t) ? t : undefined;
}

export type DraftIssue = 'pickChannel' | 'pickPayment' | 'amountOrder' | 'pickConnection';

/**
 * What stops the draft from being one the server accepts, first problem first (the composer shows
 * one line). `providerKinds` is what the picked connection can issue.
 */
export function draftIssue(
  d: RuleDraft,
  providerKinds: readonly ConcreteDocumentKind[] | null
): DraftIssue | null {
  if (d.order.includes('channel') && d.ch.length === 0) return 'pickChannel';
  if (d.order.includes('pay') && d.pay.length === 0) return 'pickPayment';
  if (d.order.includes('total')) {
    const lo = parseAmount(d.lo);
    const hi = parseAmount(d.hi);
    if (
      lo === undefined ||
      hi === undefined ||
      (lo !== null && hi !== null && Number(lo) >= Number(hi))
    )
      return 'amountOrder';
  }
  if (!d.prov || !providerKinds?.includes(d.kind)) return 'pickConnection';
  return null;
}

/** The draft as wire conditions; an empty set or an empty band adds nothing. */
export function conditionsFromDraft(d: RuleDraft): SalesDocumentConditionInput[] {
  return d.order.flatMap((f): SalesDocumentConditionInput[] => {
    switch (f) {
      case 'channel':
        return d.ch.length
          ? [{ field: 'sourceConnection', op: d.chNot ? 'notIn' : 'in', values: d.ch }]
          : [];
      case 'tax':
        return [{ field: 'buyerHasTaxId', op: 'eq', boolValue: d.tax }];
      case 'wants':
        return [{ field: 'buyerWantsInvoice', op: 'eq', boolValue: d.wants }];
      case 'currency':
        return [{ field: 'orderCurrency', op: 'eq', stringValue: d.cur }];
      case 'pay':
        return d.pay.length ? [{ field: 'paymentMethod', op: 'in', values: d.pay }] : [];
      case 'total': {
        const lo = parseAmount(d.lo);
        const hi = parseAmount(d.hi);
        // One currency per draft: the band is written in it, never converted (#3189).
        const currency = d.cur;
        const out: SalesDocumentConditionInput[] = [];
        if (lo) out.push({ field: 'orderTotalGross', op: 'gte', amount: lo, currency });
        if (hi) out.push({ field: 'orderTotalGross', op: 'lt', amount: hi, currency });
        return out;
      }
    }
  });
}

/** Two condition lists that say the same thing, whatever order they were written in. */
export function sameConditions(
  a: readonly SalesDocumentConditionInput[],
  b: readonly SalesDocumentConditionInput[]
): boolean {
  const canon = (xs: readonly SalesDocumentConditionInput[]): string =>
    JSON.stringify(
      xs
        .filter((c) => c.field !== 'orderCountry')
        .map((c) =>
          JSON.stringify({
            field: c.field,
            op: c.op,
            boolValue: c.boolValue ?? null,
            stringValue: c.stringValue ?? null,
            amount: c.amount === undefined ? null : Number(c.amount),
            currency: c.currency ?? null,
            values: c.values ? [...c.values].sort() : null,
          })
        )
        .sort()
    );
  return canon(a) === canon(b);
}
