/**
 * Whether anything raises an event (#4408)
 *
 * The answer comes from the vocabulary, never from a list in the browser: the
 * backend owns which events it emits and flips each entry when an emitter
 * lands. A vocabulary that does not report the flag (an older server) reads as
 * "emitted", because telling an operator an event never happens, on no
 * evidence, is the worse false statement.
 *
 * @module apps/web/src/features/automation/lib
 */
import type { AutomationTrigger, AutomationVocabulary } from '../api/automation.types';

export function isTriggerEmitted(
  vocabulary: Pick<AutomationVocabulary, 'triggers'> | undefined,
  trigger: AutomationTrigger,
): boolean {
  const entry = vocabulary?.triggers.find((candidate) => candidate.value === trigger);
  return entry?.emitted ?? true;
}
