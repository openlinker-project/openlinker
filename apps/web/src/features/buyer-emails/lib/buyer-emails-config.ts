/**
 * Buyer Emails Config Helpers (#3555)
 *
 * Pure reads and writes over a buyer email's automation rule: since #4472 the
 * rule holds everything about the email (subject, formatted body, per-channel
 * senders, the on/off switch), and the connection holds only its default mailbox.
 *
 * @module apps/web/src/features/buyer-emails/lib
 */
import {
  AUTOMATION_MERGE_FIELDS,
  withChannelScope,
  type AutomationRule,
  type AutomationRuleWriteInput,
  type AutomationTrigger,
} from '../../automation';
import type { BuyerEmailTemplate } from '../api/buyer-emails.types';

/** The automation trigger each template's seeded rule fires on. */
export const BUYER_EMAIL_TEMPLATE_TRIGGER = {
  'order-confirmed': 'order.received',
  shipped: 'order.shipped',
  'document-issued': 'order.document_issued',
  'return-received': 'return.received',
} as const satisfies Record<BuyerEmailTemplate, AutomationTrigger>;

/** A single bare address - the backend's own check (no whitespace, no list, no display name). */
export function isSingleEmailAddress(value: string): boolean {
  return /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export type BuyerEmailChannelKind = 'marketplace' | 'shop';

/** `OfferManager` without `ProductMaster` is a marketplace - the server's rule, never `platformType`. */
export function channelKindOf(enabledCapabilities: readonly string[]): BuyerEmailChannelKind {
  return enabledCapabilities.includes('OfferManager') && !enabledCapabilities.includes('ProductMaster')
    ? 'marketplace'
    : 'shop';
}

/** The `send-email` step of a buyer-email rule, if the rule is one. */
function buyerEmailStep(rule: AutomationRule): Record<string, unknown> | null {
  const step = rule.actions.find(
    (action) => isRecord(action) && action.action === 'send-email' && 'buyerEmailTemplate' in action,
  );
  return isRecord(step) ? step : null;
}

/** The seeded rule carrying this template's wording, found by its step - never by a fixed id. */
export function findTemplateRule(
  rules: readonly AutomationRule[],
  template: BuyerEmailTemplate,
): AutomationRule | null {
  return rules.find((rule) => buyerEmailStep(rule)?.buyerEmailTemplate === template) ?? null;
}

export function readRuleWording(rule: AutomationRule): { subject: string; body: string } {
  const step = buyerEmailStep(rule);
  return {
    subject: typeof step?.subject === 'string' ? step.subject : '',
    body: typeof step?.body === 'string' ? step.body : '',
  };
}

/** Everything the email editor edits on a rule (#4472). A text body reads `'text'`. */
export interface BuyerEmailRuleContent {
  subject: string;
  body: string;
  bodyFormat: 'text' | 'html';
  senders: Record<string, string>;
  /** #4472: the channels the email goes out on (`null`: every channel); absent keeps the rule's list. */
  scope?: readonly string[] | null;
}

export function readRuleEmail(rule: AutomationRule): BuyerEmailRuleContent {
  const step = buyerEmailStep(rule);
  const senders = isRecord(step?.senders)
    ? Object.fromEntries(
        Object.entries(step.senders).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '',
        ),
      )
    : {};
  return {
    ...readRuleWording(rule),
    bodyFormat: step?.bodyFormat === 'html' ? 'html' : 'text',
    senders,
  };
}

/**
 * The rule's full replace with the editor's content. The step keeps every other
 * field (recipient, template marker) verbatim; empty `senders` drops the key.
 */
export function withRuleEmail(
  rule: AutomationRule,
  content: BuyerEmailRuleContent,
  isActive: boolean,
): AutomationRuleWriteInput {
  return {
    name: rule.name,
    trigger: rule.trigger,
    triggerConfig: rule.triggerConfig,
    conditions: content.scope === undefined ? rule.conditions : withChannelScope(rule.conditions, content.scope),
    actions: rule.actions.map((action) => {
      if (!(isRecord(action) && action.action === 'send-email' && 'buyerEmailTemplate' in action)) return action;
      const next: Record<string, unknown> = {
        ...action,
        subject: content.subject,
        body: content.body,
        bodyFormat: content.bodyFormat,
      };
      if (Object.keys(content.senders).length > 0) next.senders = content.senders;
      else delete next.senders;
      return next;
    }),
    isActive,
    effectiveFrom: rule.effectiveFrom,
    effectiveTo: rule.effectiveTo,
  };
}

/** A field token as the automation composer declares it, e.g. `{order.total}`. */
type AutomationMergeFieldToken = (typeof AUTOMATION_MERGE_FIELDS)[number]['token'];

/**
 * Fields that describe OpenLinker's own work rather than the buyer's order, so a
 * buyer email does not offer them: a dispatch deadline, a hold reason and a
 * rule name are operator vocabulary.
 */
const OPERATOR_ONLY_MERGE_FIELDS: ReadonlySet<AutomationMergeFieldToken> = new Set([
  '{order.dispatchBy}',
  '{hold.reason}',
  '{rule.name}',
]);

/**
 * The merge fields the editor offers, without braces. Derived from the
 * automation composer's list - the one `check-automation-merge-field-mirror`
 * pins to what the backend renders - so the editor cannot offer a field the
 * renderer would send to a buyer verbatim.
 */
export const BUYER_EMAIL_MERGE_FIELDS: readonly string[] = AUTOMATION_MERGE_FIELDS.filter(
  (field) => !OPERATOR_ONLY_MERGE_FIELDS.has(field.token),
).map((field) => field.token.slice(1, -1));

/** Sample values for the editor's preview, one per offered field. */
const PREVIEW_SAMPLES: Readonly<Record<string, string>> = {
  'order.reference': 'SHOP-4821',
  'order.total': '249.00 PLN',
  'order.placedAt': '2026-10-29',
  'buyer.name': 'Anna Kowalska',
  'shipment.tracking': '0000123456789',
};

/** The editor's preview: each offered field replaced with a sample value. */
export function renderPreview(text: string): string {
  return text.replace(/\{([a-zA-Z.]+)\}/g, (match, field: string) => PREVIEW_SAMPLES[field] ?? match);
}
