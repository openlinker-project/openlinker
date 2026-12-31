/**
 * Sales document by email connection setting (#4768)
 *
 * Browser-side reader for `config.documentEmailToBuyer`: when the channel
 * cannot hold an issued sales document, should OpenLinker email it to the
 * buyer? Mirrors the core reader `readDocumentEmailToBuyerSetting`: only a
 * boolean is a choice. Anything else (absent, `null`, a mistyped value) leaves
 * the channel to decide, which the form shows as "Automatic".
 *
 * @module features/connections/lib
 */

/** Config key holding the setting. Mirrors `DOCUMENT_EMAIL_TO_BUYER_CONFIG_KEY` in core. */
export const DOCUMENT_EMAIL_TO_BUYER_CONFIG_KEY = 'documentEmailToBuyer';

export const DocumentEmailToBuyerChoiceValues = ['auto', 'on', 'off'] as const;
export type DocumentEmailToBuyerChoice = (typeof DocumentEmailToBuyerChoiceValues)[number];

export function readDocumentEmailToBuyerSetting(
  config: Record<string, unknown> | null | undefined
): boolean | null {
  const raw = config?.[DOCUMENT_EMAIL_TO_BUYER_CONFIG_KEY];
  return typeof raw === 'boolean' ? raw : null;
}

export function toDocumentEmailToBuyerChoice(
  setting: boolean | null | undefined
): DocumentEmailToBuyerChoice {
  if (setting === true) return 'on';
  if (setting === false) return 'off';
  return 'auto';
}

/** The value written to config: `null` for "Automatic", so the channel decides. */
export function fromDocumentEmailToBuyerChoice(choice: DocumentEmailToBuyerChoice): boolean | null {
  if (choice === 'on') return true;
  if (choice === 'off') return false;
  return null;
}
