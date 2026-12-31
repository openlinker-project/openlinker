/**
 * InPost Von Halsky Reject Reason Policy
 *
 * InPost takes the id of a reason from its own dictionary and refuses an id
 * that it does not know. The ids can change, so OpenLinker keeps codes and looks
 * the id up at the moment of the call.
 *
 * An operator gives either InPost's own code or one of OpenLinker's reasons.
 * Only `RETURN_TIME_EXCEEDED` was seen on Stage (#4658). For the other reasons
 * the dictionary is searched for one code with a known word in it. When there is
 * no such code, or there are more, InPost's `OTHER` is used. Without `OTHER`
 * the reason is refused, and the answer names the codes that InPost has.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { ReturnDeclineReason } from '@openlinker/core/returns';

import { VonHalskyUnreadableAnswerException } from '../exceptions/vonhalsky-unreadable-answer.exception';
import { readJsonObject, readJsonText } from './vonhalsky-json.policy';

export interface VonHalskyDictionaryEntry {
  readonly id: string;
  readonly code: string;
  readonly description: string | null;
}

/** The codes that are known to exist. An operator can also give any other code of the dictionary. */
export const VONHALSKY_RETURN_REJECT_CODES = ['RETURN_TIME_EXCEEDED'] as const;

const FALLBACK_CODE = /(^|_)OTHER($|_)/;

const WORDS_BY_REASON: Readonly<Partial<Record<ReturnDeclineReason, RegExp>>> = {
  damaged: /DAMAGE|DESTROY/,
  wrong_item: /WRONG|DIFFERENT|INCORRECT|MISMATCH/,
  business_buyer: /BUSINESS|COMPANY|B2B/,
  late: /TIME_EXCEEDED|DEADLINE|EXPIRED|TOO_LATE/,
};

export function readVonHalskyDictionary(answer: unknown): VonHalskyDictionaryEntry[] {
  if (!Array.isArray(answer)) {
    throw new VonHalskyUnreadableAnswerException('the reasons are not a list');
  }
  return answer.flatMap((row: unknown) => {
    const source = readJsonObject(row);
    const id = readJsonText(source?.id);
    const code = readJsonText(source?.code);
    return id === null || code === null
      ? []
      : [{ id, code, description: readJsonText(source?.description) }];
  });
}

/** Null when the dictionary has no entry for this choice. */
export function findVonHalskyRejectReason(
  entries: readonly VonHalskyDictionaryEntry[],
  choice: { readonly reasonCode: string; readonly reason?: ReturnDeclineReason },
): VonHalskyDictionaryEntry | null {
  const code = choice.reasonCode.trim().toUpperCase();
  if (code !== '') {
    return entries.find((entry) => entry.code.toUpperCase() === code) ?? null;
  }
  if (choice.reason === undefined) {
    return null;
  }
  return (
    findOnly(entries, WORDS_BY_REASON[choice.reason]) ?? findOnly(entries, FALLBACK_CODE)
  );
}

/** Without a code, the only reason that InPost has, or its `OTHER`. */
export function findVonHalskyClaimRejectReason(
  entries: readonly VonHalskyDictionaryEntry[],
  code: string | undefined,
): VonHalskyDictionaryEntry | null {
  const wanted = code?.trim().toUpperCase() ?? '';
  if (wanted !== '') {
    return entries.find((entry) => entry.code.toUpperCase() === wanted) ?? null;
  }
  return entries.length === 1 ? entries[0] : findOnly(entries, FALLBACK_CODE);
}

export function describeVonHalskyReasons(entries: readonly VonHalskyDictionaryEntry[]): string {
  return entries
    .map(({ code, description }) => (description === null ? code : `${code} (${description})`))
    .join(', ');
}

function findOnly(
  entries: readonly VonHalskyDictionaryEntry[],
  words: RegExp | undefined,
): VonHalskyDictionaryEntry | null {
  const found = words === undefined ? [] : entries.filter((entry) => words.test(entry.code.toUpperCase()));
  return found.length === 1 ? found[0] : null;
}
