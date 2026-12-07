/**
 * Routing trace text (#4437 S7)
 *
 * The words the routing trace is made of: a rule's conditions read against one order (met, not met
 * because the order differs, or unknown) and why a rule did not apply. Pure functions over the copy
 * and the rule wording (`useRuleCopy`), so the trace and its tests read the same sentences the
 * market page writes rules in.
 *
 * @module features/sales-documents/lib
 */
import { interpolate } from '../../../shared/i18n';
import type {
  SalesDocumentDecision,
  SalesDocumentOrderFacts,
  SalesDocumentTraceCondition,
  SalesDocumentTraceRule,
  SalesDocumentTraceTri,
} from '../api/sales-document-channel.types';
import type { SalesDocumentConditionInput, SalesDocumentRule } from '../api/sales-document-rules.types';
import { toConditionViews } from './rule-conditions';
import type { RuleCopy } from './use-rule-copy';

/** The slice of `perChannel` copy these functions read. */
export interface RoutingTraceCopy {
  common: {
    fieldInSentence: Readonly<Record<string, string>>;
    paymentInSentence: Readonly<Record<string, string>>;
  };
  trace: {
    cond: Record<
      | 'channel'
      | 'channelMismatch'
      | 'amountMismatch'
      | 'currencyMismatch'
      | 'netPriced'
      | 'paymentMismatch'
      | 'paymentUnknown'
      | 'no'
      | 'unknown'
      | 'channelNone',
      string
    >;
    missReason: Record<
      'amount' | 'channel' | 'currency' | 'noData' | 'notYet' | 'other' | 'payment' | 'taxId' | 'wantsInvoice',
      string
    >;
  };
}

export interface TraceTextDeps {
  copy: RoutingTraceCopy;
  rule: Pick<RuleCopy, 'money' | 'condText'>;
  /** A connection id to its name; a deleted one still reads as something. */
  connectionName: (connectionId: string) => string;
}

/** One condition as the trace draws it; a rule's two amount bounds become one chip, like the composer. */
export interface TraceConditionItem {
  key: string;
  result: SalesDocumentTraceTri;
  label: string;
}

/** The worst of several results: one "no" fails the chip, else one "unknown" leaves it unknown. */
function worst(results: readonly SalesDocumentTraceTri[]): SalesDocumentTraceTri {
  if (results.includes('no')) return 'no';
  if (results.includes('unknown')) return 'unknown';
  return 'yes';
}

/** Conditions said the way the rule list says them; an amount pair reads as one band. */
function phrase(conditions: readonly (SalesDocumentConditionInput | undefined)[], deps: TraceTextDeps): string {
  const view = toConditionViews(conditions.filter((c): c is SalesDocumentConditionInput => !!c))[0];
  return view ? deps.rule.condText(view) : '';
}

function mismatchText(
  field: string,
  base: string,
  notes: readonly (string | undefined)[],
  facts: SalesDocumentOrderFacts,
  deps: TraceTextDeps
): string {
  const t = deps.copy.trace.cond;
  if (field === 'sourceConnection') {
    return facts.sourceConnectionId
      ? interpolate(t.channelMismatch, { condition: base, source: deps.connectionName(facts.sourceConnectionId) })
      : interpolate(t.channelNone, { condition: base });
  }
  if (field === 'orderTotalGross') {
    if (notes.includes('currency-mismatch')) {
      return interpolate(t.currencyMismatch, { condition: base, currency: facts.currency });
    }
    return notes.includes('net-priced')
      ? interpolate(t.netPriced, { condition: base })
      : interpolate(t.amountMismatch, { condition: base, amount: deps.rule.money(facts.totalGross, facts.currency) });
  }
  if (field === 'paymentMethod') {
    const payment = facts.paymentMethod ? deps.copy.common.paymentInSentence[facts.paymentMethod] : undefined;
    return interpolate(t.paymentMismatch, { condition: base, payment: payment ?? t.paymentUnknown });
  }
  return interpolate(t.no, { condition: base });
}

/**
 * A rule's conditions read against one order. `rule` may be missing (deleted since the trace was
 * taken); the chips then name only the field, never a guessed value.
 */
export function traceConditionItems(
  rule: SalesDocumentRule | undefined,
  traced: SalesDocumentTraceRule,
  facts: SalesDocumentOrderFacts,
  deps: TraceTextDeps
): TraceConditionItem[] {
  const t = deps.copy.trace.cond;
  const fieldWord = (field: string): string => deps.copy.common.fieldInSentence[field] ?? field;
  const amounts = traced.conditions.filter((c) => c.field === 'orderTotalGross');
  const label = (field: string, base: string, result: SalesDocumentTraceTri, notes: readonly (string | undefined)[]): string => {
    const shown = field === 'sourceConnection' ? interpolate(t.channel, { channels: base }) : base;
    if (result === 'yes') return shown;
    if (result === 'unknown') return interpolate(t.unknown, { field: fieldWord(field) });
    return mismatchText(field, shown, notes, facts, deps);
  };
  const items: TraceConditionItem[] = [];
  const push = (c: SalesDocumentTraceCondition): void => {
    // The two bounds of an amount band are one chip, drawn where the first bound sits.
    if (c.field === 'orderTotalGross' && c !== amounts[0]) return;
    const group = c.field === 'orderTotalGross' ? amounts : [c];
    const base = phrase(group.map((g) => rule?.conditions[g.index]), deps) || fieldWord(c.field);
    const result = worst(group.map((g) => g.result));
    items.push({ key: `c-${c.index}`, result, label: label(c.field, base, result, group.map((g) => g.note)) });
  };
  traced.conditions.forEach(push);
  return items;
}

/** Why a rule did not apply, in the words an operator would use. */
export function missReason(traced: SalesDocumentTraceRule, deps: TraceTextDeps): string {
  const m = deps.copy.trace.missReason;
  if (!traced.inForce) return m.notYet;
  const c = traced.conditions.find((x) => x.result !== 'yes');
  if (!c) return m.other;
  if (c.result === 'unknown') return m.noData;
  switch (c.field) {
    case 'sourceConnection':
      return m.channel;
    case 'orderTotalGross':
      return m.amount;
    case 'buyerHasTaxId':
      return m.taxId;
    case 'buyerWantsInvoice':
      return m.wantsInvoice;
    case 'paymentMethod':
      return m.payment;
    case 'orderCurrency':
      return m.currency;
    default:
      return m.other;
  }
}

/** The most common reason among rules that did not apply. */
export function topMissReason(missed: readonly SalesDocumentTraceRule[], deps: TraceTextDeps): string | null {
  const counts = new Map<string, number>();
  for (const r of missed) {
    const reason = missReason(r, deps);
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** The two held states, named by their fix: two rules at once, or nothing set for the order. */
export type SalesDocumentHeldState = 'two-rules' | 'no-setting';

export function heldStateOf(decision: SalesDocumentDecision): SalesDocumentHeldState | null {
  if (decision.kind !== 'unresolved') return null;
  return decision.reason === 'conflicting-rules-equal-priority' ? 'two-rules' : 'no-setting';
}

/**
 * Whether a rule can ever reach an order from this channel (`null` is an order with no channel):
 * a rule with no channel condition reaches every order; one with a channel list reaches only those
 * channels (or, for "every channel except", the rest), and never an order with no channel.
 */
export function ruleTouchesChannel(rule: SalesDocumentRule, channelId: string | null): boolean {
  const cond = rule.conditions.find((c) => c.field === 'sourceConnection');
  if (!cond) return true;
  if (!channelId) return false;
  return (cond.values ?? []).includes(channelId) !== (cond.op === 'notIn');
}
