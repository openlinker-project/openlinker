/**
 * Order check search (#4437 S7)
 *
 * The order check's filters as URL search params and back, so a filtered view is a link: a rule's
 * "check orders" opens with its filters set, the browser's back returns to the same list, and an
 * order page can link back to it. Unknown or malformed values are dropped, never guessed.
 *
 * @module features/sales-documents/lib
 */
import { PaymentMethodValues, type PaymentMethod } from '../../orders';
import {
  SALES_DOCUMENT_ORDER_CHECK_TAB_VALUES,
  type SalesDocumentDecision,
  type SalesDocumentFactFilter,
  type SalesDocumentOrderCheckParams,
  type SalesDocumentOrderCheckTab,
} from '../api/sales-document-channel.types';
import { heldStateOf } from './routing-trace-text';

const FACT_VALUES: readonly SalesDocumentFactFilter[] = ['yes', 'no', 'unknown'];
const DECIMAL = /^\d+([.,]\d{1,2})?$/;

export interface OrderCheckFilters {
  q: string;
  country: string | null;
  connectionId: string | null;
  sourceUnknown: boolean;
  tax: SalesDocumentFactFilter | null;
  wants: SalesDocumentFactFilter | null;
  amountFrom: string;
  amountBelow: string;
  currency: string | null;
  payment: PaymentMethod | null;
  tab: SalesDocumentOrderCheckTab;
  /** An outcome bucket key (`outcomeKey`); narrows the waiting orders to that outcome. */
  outcome: string | null;
  /** The order shown in the detail pane. */
  order: string | null;
  /** A matrix line's example (`encodePickedExample`), traced in its own card; kept as sent. */
  example: string | null;
}

export const EMPTY_ORDER_CHECK_FILTERS: OrderCheckFilters = {
  q: '',
  country: null,
  connectionId: null,
  sourceUnknown: false,
  tax: null,
  wants: null,
  amountFrom: '',
  amountBelow: '',
  currency: null,
  payment: null,
  tab: 'waiting',
  outcome: null,
  order: null,
  example: null,
};

function oneOf<T extends string>(value: string | null, values: readonly T[]): T | null {
  return value !== null && (values as readonly string[]).includes(value) ? (value as T) : null;
}

export function parseOrderCheckSearch(search: URLSearchParams): OrderCheckFilters {
  // Kept as typed (digits and one separator) so a half-typed "12," survives the round trip.
  const amount = (key: string): string => (search.get(key) ?? '').replace(/[^\d.,]/g, '');
  return {
    q: search.get('q') ?? '',
    country: search.get('country')?.toUpperCase() || null,
    connectionId: search.get('connectionId') || null,
    sourceUnknown: search.get('sourceUnknown') === '1',
    tax: oneOf(search.get('tax'), FACT_VALUES),
    wants: oneOf(search.get('wants'), FACT_VALUES),
    amountFrom: amount('amountFrom'),
    amountBelow: amount('amountBelow'),
    currency: search.get('currency')?.toUpperCase() || null,
    payment: oneOf(search.get('payment'), PaymentMethodValues),
    tab: oneOf(search.get('tab'), SALES_DOCUMENT_ORDER_CHECK_TAB_VALUES) ?? 'waiting',
    outcome: search.get('outcome') || null,
    order: search.get('order') || null,
    example: search.get('example') || null,
  };
}

export function toOrderCheckSearch(filters: OrderCheckFilters): URLSearchParams {
  const out = new URLSearchParams();
  const put = (key: string, value: string | null | false): void => {
    if (value) out.set(key, value);
  };
  put('q', filters.q.trim());
  put('country', filters.country);
  put('connectionId', filters.connectionId);
  put('sourceUnknown', filters.sourceUnknown && '1');
  put('tax', filters.tax);
  put('wants', filters.wants);
  put('amountFrom', filters.amountFrom);
  put('amountBelow', filters.amountBelow);
  put('currency', filters.currency);
  put('payment', filters.payment);
  put('tab', filters.tab !== 'waiting' && filters.tab);
  put('outcome', filters.outcome);
  put('order', filters.order);
  put('example', filters.example);
  return out;
}

/** The API query for the filters: the outcome and the selected order stay on the client. */
export function toOrderCheckParams(filters: OrderCheckFilters): SalesDocumentOrderCheckParams {
  const decimal = (v: string): string | undefined => (DECIMAL.test(v) ? v.replace(',', '.') : undefined);
  const params: SalesDocumentOrderCheckParams = { tab: filters.outcome ? 'waiting' : filters.tab };
  if (filters.q.trim()) params.q = filters.q.trim();
  if (filters.country) params.country = filters.country;
  if (filters.sourceUnknown) params.sourceUnknown = true;
  else if (filters.connectionId) params.connectionId = filters.connectionId;
  if (filters.tax) params.tax = filters.tax;
  if (filters.wants) params.wants = filters.wants;
  const from = decimal(filters.amountFrom);
  const below = decimal(filters.amountBelow);
  if (from) params.amountFrom = from;
  if (below) params.amountBelow = below;
  if (filters.currency) params.currency = filters.currency;
  if (filters.payment) params.payment = filters.payment;
  return params;
}

/** The outcome filter of every held order, both held states together (the market header's link). */
export const OUTCOME_HELD = 'held';

/** One key per outcome: a document and its issuer, or one of the two held states. */
export function outcomeKey(decision: SalesDocumentDecision): string {
  return decision.kind === 'unresolved'
    ? `${OUTCOME_HELD}:${heldStateOf(decision) ?? 'no-setting'}`
    : `${decision.documentKind}:${decision.connectionId}`;
}

/** Whether a decision falls under an outcome filter; `held` takes both held states. */
export function outcomeMatches(filter: string, decision: SalesDocumentDecision): boolean {
  return filter === OUTCOME_HELD ? decision.kind === 'unresolved' : outcomeKey(decision) === filter;
}

/** The facts filters as removable chips; the country and the channel have their own switches. */
export type OrderCheckChip = 'tax' | 'wants' | 'amount' | 'currency' | 'payment';

export function activeOrderCheckChips(filters: OrderCheckFilters): OrderCheckChip[] {
  const chips: OrderCheckChip[] = [];
  if (filters.tax) chips.push('tax');
  if (filters.wants) chips.push('wants');
  if (filters.amountFrom || filters.amountBelow) chips.push('amount');
  if (filters.currency) chips.push('currency');
  if (filters.payment) chips.push('payment');
  return chips;
}

export function clearOrderCheckChip(filters: OrderCheckFilters, chip: OrderCheckChip): OrderCheckFilters {
  switch (chip) {
    case 'amount':
      return { ...filters, amountFrom: '', amountBelow: '' };
    default:
      return { ...filters, [chip]: null };
  }
}
