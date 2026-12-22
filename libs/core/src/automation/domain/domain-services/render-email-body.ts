/**
 * Render Email Body (#4472)
 *
 * Turns a `send-email` step's body into what the mailer sends. A plain-text body
 * renders as before. An HTML body renders with every merge value HTML-escaped,
 * is sanitized, and carries a plain-text part derived from it, so a mail client
 * that shows only text gets the same words without the formatting.
 *
 * @module libs/core/src/automation/domain/domain-services
 */
import { htmlToText, sanitizeStoredHtml } from '@openlinker/shared/html';
import {
  renderAutomationTemplate,
  type AutomationFallbackOverrides,
  type AutomationTemplateContext,
} from './render-automation-template';
import type { AutomationEmailBodyFormat } from '../types/automation-action.types';

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ENTITIES[ch]);
}

export function renderEmailBody(
  body: string,
  format: AutomationEmailBodyFormat | undefined,
  context: AutomationTemplateContext,
  fallbacks: AutomationFallbackOverrides = {},
): { text: string; html?: string } {
  if (format !== 'html') {
    return { text: renderAutomationTemplate(body, context, fallbacks) };
  }
  const html = sanitizeStoredHtml(renderAutomationTemplate(body, context, fallbacks, escapeHtml));
  return { text: htmlToText(html), html };
}
