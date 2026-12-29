/**
 * The merge fields (#2365, #4403)
 *
 * A CLOSED list, rendered as insertable chips. An open templating surface is a
 * scripting language, which the spec refuses. An unrecognised `{...}` is sent
 * VERBATIM, never blanked, so a typo stays visible.
 *
 * `onInsert` appends to the end of the body, not at the caret: caret-aware
 * insertion needs selection bookkeeping React Hook Form does not carry, and
 * appending is honest about what it does.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import { AUTOMATION_MERGE_FIELDS } from '../api/automation.types';

/** `{order.placedAt}` -> `orderPlacedAt`, the key its description lives under. */
function describeToken(token: string, tokenCopy: Record<string, string>): string {
  const key = token
    .slice(1, -1)
    .replace(/\.([a-z])/g, (_match, letter: string) => letter.toUpperCase());
  return tokenCopy[key] ?? token;
}

interface AutomationMergeFieldsProps {
  onInsert: (token: string) => void;
}

export function AutomationMergeFields({ onInsert }: AutomationMergeFieldsProps): ReactElement {
  const messages = useMessages('automation');
  const tokenCopy = messages.mergeFields.tokens as Record<string, string>;
  return (
    <span className="auto-merge" title={messages.composer.mergeFieldsHint}>
      {AUTOMATION_MERGE_FIELDS.map((field) => (
        <button
          key={field.token}
          type="button"
          title={describeToken(field.token, tokenCopy)}
          onClick={() => onInsert(field.token)}
        >
          <code>{field.token}</code>
        </button>
      ))}
    </span>
  );
}
