/**
 * Advisory duplicate check (#4404)
 *
 * The server refuses an identical definition whose date window overlaps (409)
 * and stays the authority. This only warns earlier, with the rule's name, so a
 * copy is not saved by accident. It compares what the server hashes: trigger,
 * trigger config, conditions as a SET (order is irrelevant), and the steps in
 * order. Windows overlap when each starts before the other ends; an open end
 * never ends.
 *
 * @module apps/web/src/features/automation/lib
 */
import type { AutomationRule } from '../api/automation.types';
import type { AutomationComposerValues } from './automation-composer.schema';
import { toActionInput, toConditionInput } from './automation-composer.schema';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function definitionKey(input: {
  trigger: string;
  triggerConfig: Record<string, unknown>;
  conditions: readonly unknown[];
  actions: readonly unknown[];
}): string {
  return canonical([
    input.trigger,
    input.triggerConfig,
    input.conditions.map(canonical).sort(),
    input.actions,
  ]);
}

function day(value: string | null): string | null {
  return value === null || value.length === 0 ? null : value.slice(0, 10);
}

function overlaps(
  a: { from: string; to: string | null },
  b: { from: string; to: string | null },
): boolean {
  return (a.to === null || b.from <= a.to) && (b.to === null || a.from <= b.to);
}

export function findDuplicateRule(input: {
  values: AutomationComposerValues;
  configKey: string | null;
  /** The saved rule being edited, which is never a duplicate of itself. */
  editingId?: string;
  rules: readonly AutomationRule[];
}): AutomationRule | null {
  const { values, configKey, editingId, rules } = input;
  const draftKey = definitionKey({
    trigger: values.trigger,
    triggerConfig: configKey === null ? {} : { [configKey]: Number(values.triggerConfigValue) || 0 },
    conditions: values.conditions.map(toConditionInput),
    actions: values.actions.map(toActionInput),
  });
  const draftWindow = { from: day(values.effectiveFrom) ?? '', to: day(values.effectiveTo) };

  return (
    rules.find(
      (rule) =>
        rule.id !== editingId &&
        definitionKey({
          trigger: rule.trigger,
          triggerConfig: rule.triggerConfig,
          conditions: rule.conditions,
          actions: rule.actions,
        }) === draftKey &&
        overlaps(draftWindow, { from: day(rule.effectiveFrom) ?? '', to: day(rule.effectiveTo) }),
    ) ?? null
  );
}
