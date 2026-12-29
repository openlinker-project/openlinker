/**
 * Email Body (#4472)
 *
 * What a rule's email body is in the editor: formatted HTML within a small,
 * mail-safe profile, sent with a plain-text part. Shared by the rule composer's
 * content dialog and the buyer-email editor, so both edit and preview the same way.
 *
 * @module apps/web/src/features/automation/lib
 */
import type { DescriptionFormat } from '@openlinker/ui';

/** What a mail client renders without surprises: paragraphs, emphasis, lists, links. */
export const EMAIL_FORMAT: DescriptionFormat = {
  shape: 'html',
  allowedTags: ['p', 'br', 'strong', 'em', 'a', 'ul', 'ol', 'li'],
  allowedAttributes: { a: ['href'] },
  contentModel: null,
  rewrites: [],
  requiresBlockOpener: true,
  selfClosingVoids: false,
  maxBytes: null,
  declared: true,
  resolvedVia: null,
};

/** A stored plain-text body opens in the formatted editor as paragraphs. */
export function textToEditorHtml(text: string): string {
  const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (text.trim() === '') return '';
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escape(paragraph).split('\n').join('<br>')}</p>`)
    .join('');
}

/** True when the body says something: a cleared editor still holds an empty paragraph. */
export function emailBodyHasText(body: string): boolean {
  return body.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim().length > 0;
}

/** One sample per merge field, for the preview and the test send (never raw `{tokens}`). */
const PREVIEW_SAMPLES: Readonly<Record<string, string>> = {
  'order.reference': 'SHOP-4821',
  'order.total': '249.00 PLN',
  'order.placedAt': '2026-10-29',
  'order.dispatchBy': '2026-10-31',
  'buyer.name': 'Anna Kowalska',
  'shipment.tracking': '0000123456789',
  'hold.reason': 'payment',
  'rule.name': 'Rule',
};

export function renderEmailPreview(text: string): string {
  return text.replace(/\{([a-zA-Z.]+)\}/g, (match, field: string) => PREVIEW_SAMPLES[field] ?? match);
}

/** Append a merge field at the end of the body, inside its last paragraph. */
export function appendMergeField(body: string, token: string): string {
  if (/<\/p>$/.test(body)) return body.replace(/<\/p>$/, ` ${token}</p>`);
  return `${body}<p>${token}</p>`;
}

/** A short plain-text line of the body, for the composer step's summary. */
export function emailBodySnippet(body: string, max = 90): string {
  const text = body
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|li)>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
