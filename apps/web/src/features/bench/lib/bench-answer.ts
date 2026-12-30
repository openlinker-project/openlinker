/**
 * The scan answer (#4348)
 *
 * One answer to "did that count?" at a time, in words: a tone, an icon, a title
 * and an optional sentence. Polite for ok / info, assertive for warn / err (the
 * answer row owns the live regions). Newer answers replace older ones; `key`
 * restarts the entrance animation even when the text repeats.
 *
 * @module apps/web/src/features/bench/lib
 */
export type BenchAnswerTone = 'ok' | 'info' | 'warn' | 'err';

export type BenchAnswerIcon = 'Lock' | 'Check' | 'Info' | 'Note' | 'X' | 'Plus' | 'Clock' | 'Search' | 'Undo' | 'Label' | 'Alert' | 'Printer';

export interface BenchAnswer {
  readonly key: number;
  readonly tone: BenchAnswerTone;
  readonly icon: BenchAnswerIcon;
  readonly title: string;
  readonly sub?: string;
}

let counter = 0;

export function makeAnswer(
  tone: BenchAnswerTone,
  icon: BenchAnswerIcon,
  title: string,
  sub?: string
): BenchAnswer {
  counter += 1;
  return { key: counter, tone, icon, title, ...(sub === undefined ? {} : { sub }) };
}

/** Whether a screen reader should be interrupted for this answer. */
export function isAssertive(answer: BenchAnswer): boolean {
  return answer.tone === 'err' || answer.tone === 'warn';
}
