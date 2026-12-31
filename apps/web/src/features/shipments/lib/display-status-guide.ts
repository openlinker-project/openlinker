/**
 * Display status guide (#4661)
 *
 * Which words and which button go with a status the API decided. Pure lookup:
 * nothing here works out a status.
 *
 * @module apps/web/src/features/shipments/lib
 */
import type { Messages } from '../../../shared/i18n';
import { interpolate } from '../../../shared/i18n/interpolate';
import type { DisplayStatus, DisplayStatusReason } from '../api/display-status.types';

export type DisplayStatusCopy = Messages['shipments']['displayStatus'];

export interface DisplayStatusGuide {
  title: string;
  text: string;
  /** The button's words; absent when there is nowhere to go. */
  button?: string;
  tab: 'overview' | 'shipping';
}

/** Reasons settled on the label card; the rest open the order's first tab. */
const ON_LABEL_CARD: ReadonlySet<DisplayStatusReason> = new Set([
  'no-label',
  'label-ready',
  'packed-label-ready',
  'packed-no-label',
  'label-cancelled',
  'parcel-unread',
  'refunded-with-label',
  'past-deadline',
  'delivery-problem',
  'sent-back',
  'sent-back-stopped',
  'refunded-in-transit',
  'label-in-doubt',
  'label-refused',
  'label-refused-no-text',
  'cancelled-with-label',
  'cancelled-in-transit',
  'superseded',
]);

/** The parcel left the building: its number and dates are worth showing. */
const HAS_LEFT: ReadonlySet<DisplayStatusReason> = new Set([
  'handed-over',
  'in-transit',
  'return-in-transit',
  'past-deadline',
  'delivery-problem',
  'sent-back',
  'sent-back-stopped',
  'refunded-in-transit',
  'cancelled-in-transit',
]);

/** Trouble the order page's own next-step bar does not explain. */
const ON_ORDER_HEADER: ReadonlySet<DisplayStatusReason> = new Set([
  'past-deadline',
  'delivery-problem',
  'sent-back',
  'sent-back-stopped',
]);

export const showsParcelFacts = (reason: DisplayStatusReason): boolean => HAS_LEFT.has(reason);

export const speaksOnOrderHeader = ({ kind, reason }: DisplayStatus): boolean =>
  kind === 'hold' || kind === 'off' || ON_ORDER_HEADER.has(reason);

type GuideText = Omit<DisplayStatusGuide, 'tab'>;

/** `null` for a status that needs no explaining: delivered, or plainly cancelled. */
export function displayStatusGuide(
  reason: DisplayStatusReason,
  copy: DisplayStatusCopy,
  canWrite: boolean,
): DisplayStatusGuide | null {
  const guide = (copy.guides as Partial<Record<DisplayStatusReason, GuideText>>)[reason];
  if (guide === undefined) return null;
  const tab = ON_LABEL_CARD.has(reason) ? 'shipping' : 'overview';
  if (canWrite) return { ...guide, tab };
  // Someone who may only read is told what happens, not what to do.
  if (reason === 'handed-over') return { ...guide, text: copy.reader.nothing, tab };
  if (reason === 'copy-failed' || reason === 'copy-failed-sent') return { ...guide, text: copy.reader.text, tab };
  if (guide.button === undefined) return { ...guide, tab };
  return { ...guide, text: copy.reader.text, button: copy.reader.button, tab };
}

/** `#shipment` makes the order page scroll to the label card and focus it. */
export function displayStatusHref(orderId: string, tab: DisplayStatusGuide['tab'], from?: 'shipments'): string {
  return `/orders/${encodeURIComponent(orderId)}?tab=${tab}${from ? `&from=${from}` : ''}${tab === 'shipping' ? '#shipment' : ''}`;
}

/** Somebody else's words: the carrier's, its field name in plain words when known, or a sync error. */
export function displayStatusQuote(
  reason: DisplayStatusReason,
  copy: DisplayStatusCopy,
  carrierText: string | null | undefined,
  syncError: string | null | undefined,
): string | null {
  if (reason === 'label-refused' || reason === 'label-refused-recipient') {
    const fields: Readonly<Record<string, string | undefined>> = copy.carrierFields;
    const reasons: Readonly<Record<string, string | undefined>> = copy.carrierReasons;
    // `field: reason` in the carrier's codes; a sentence of its own passes untouched.
    return (
      carrierText
        ?.replace(/^([a-z_.]+)(?=:)/, (field) => fields[field] ?? field)
        .replace(/(?<=: )[a-z_]+$/, (reason) => reasons[reason] ?? reason) ?? null
    );
  }
  if (reason === 'copy-failed' || reason === 'copy-failed-sent') {
    return interpolate(copy.technical, { reason: syncError ?? copy.technicalUnknown });
  }
  return null;
}

export type ShipmentTodo = 'finish' | 'send' | 'fix' | 'check' | 'stop';

const TODO: Partial<Record<DisplayStatusReason, ShipmentTodo>> = {
  'no-label': 'finish',
  'label-ready': 'send',
  'label-refused': 'fix',
  'label-refused-recipient': 'fix',
  'label-refused-no-text': 'check',
  'label-in-doubt': 'check',
  'past-deadline': 'check',
  'delivery-problem': 'check',
  'sent-back': 'check',
  'sent-back-stopped': 'check',
  'refunded-in-transit': 'check',
  // Already with the carrier: "do not send" would be too late.
  'cancelled-in-transit': 'check',
  refunded: 'stop',
  'refunded-with-label': 'stop',
  held: 'stop',
  'held-with-label': 'stop',
  'unpaid-overdue': 'stop',
  'cancelled-with-label': 'stop',
  superseded: 'stop',
};

/** The one word of the shipments list's action column; `null` when there is nothing to do. */
export const shipmentTodo = (status: DisplayStatus | null | undefined): ShipmentTodo | null =>
  (status && TODO[status.reason]) ?? null;
