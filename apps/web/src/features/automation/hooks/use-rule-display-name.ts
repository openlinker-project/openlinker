/**
 * Display name of a rule
 *
 * The backend seeds four buyer-email rules with English names
 * (`1937480000000-seed-buyer-email-automation-rules`). The stored name is never
 * changed; this maps those exact names to the operator's language, so the rule
 * card, the run log and the dry-run panel all localize them identically. Any
 * other name, including an operator's rename of a seeded rule, passes through.
 *
 * @module apps/web/src/features/automation/hooks
 */
import { useMessages } from '../../../shared/i18n';

/** Stored seed name -> the key under `seededNames` in the locale files. */
const SEEDED_RULE_NAME_KEYS: Readonly<Record<string, string>> = {
  'Buyer email: order confirmed': 'order.received',
  'Buyer email: shipped': 'order.shipped',
  'Buyer email: document issued': 'order.document_issued',
  'Buyer email: return received': 'return.received',
};

export function useRuleDisplayName(): <T extends string | null | undefined>(name: T) => T {
  const names = useMessages('automation').seededNames as Record<string, string>;
  return <T extends string | null | undefined>(name: T): T => {
    if (typeof name !== 'string') return name;
    const key = SEEDED_RULE_NAME_KEYS[name];
    return (key !== undefined ? (names[key] ?? name) : name) as T;
  };
}
