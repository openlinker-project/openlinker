/**
 * Buyer Email Template Editor Form Schema (#3555)
 *
 * The editor's draft: the per-connection switch and reply-to, and the shared
 * subject and message. Mirrors what `PATCH /connections/:id` and
 * `PUT /automations/:id` refuse, so a value the API would reject is caught
 * before the request; the server stays the source of truth, and a refusal it
 * still returns is shown as the save's own error.
 *
 * The wording is only validated when it is editable: a template whose seeded
 * rule is missing renders its subject and message disabled, and a disabled
 * input submits no value.
 *
 * @module apps/web/src/features/buyer-emails/lib
 */
import { z } from 'zod';
import { isSingleEmailAddress } from './buyer-emails-config';
import { getMessages } from '../../../shared/i18n';

export interface BuyerEmailEditorFormValues {
  isActive: boolean;
  subject: string;
  /** The formatted editor content (html). */
  body: string;
  /** Per-channel sender: a mailbox id or `'none'`; no key = the channel default. */
  senders: Record<string, string>;
}

/** The editor's form, built when called so its messages follow the active language. */
export function buildBuyerEmailEditorSchema(): z.ZodType<BuyerEmailEditorFormValues, BuyerEmailEditorFormValues> {
  const COPY = getMessages('buyer-emails').editor;
  // An editor that was cleared still holds an empty paragraph, so "empty" is measured without tags.
  const hasText = (html: string): boolean => html.replace(/<[^>]*>/g, '').trim().length > 0;
  return z.object({
    isActive: z.boolean(),
    subject: z.string().trim().min(1, COPY.subjectRequired).max(998),
    body: z.string().max(20000).refine(hasText, COPY.bodyRequired),
    senders: z.record(z.string(), z.string()),
  });
}

/** The test-send address: required, one bare address. Built when called, in the active language. */
export interface BuyerEmailTestFormValues {
  to: string;
}

export function buildBuyerEmailTestFormSchema(): z.ZodType<BuyerEmailTestFormValues, BuyerEmailTestFormValues> {
  const COPY = getMessages('buyer-emails').editor;
  return z.object({
    to: z
      .string()
      .trim()
      .min(1, COPY.invalidAddress)
      .refine((value) => isSingleEmailAddress(value), COPY.invalidAddress),
  });
}

