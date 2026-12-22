import { useCallback } from 'react';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import type { RuleConditionView } from '../lib/automation-rule-view';
import { useAutomationConnectionLookup } from './use-automation-connection-lookup';

/**
 * One condition as a phrase ("z Sklep główny", "co najmniej 2000,00 PLN").
 *
 * The card's sentence and the dry run's condition list read the same function,
 * so a condition cannot be worded two ways on one screen.
 */
export function useConditionText(
  resolveName?: (connectionId: string) => string | null,
): (condition: RuleConditionView) => string {
  const messages = useMessages('automation');
  const copy = messages.ruleCard.cond;
  const fmt = useFormat();
  const lookup = useAutomationConnectionLookup();
  const connectionName = resolveName ?? lookup.connectionName;

  return useCallback(
    (condition: RuleConditionView): string => {
      switch (condition.field) {
        case 'sourceConnection': {
          const names = condition.connectionIds.flatMap((id) => connectionName(id) ?? []);
          if (names.length === 0) return copy.unknownConnection;
          // A long list names the first three; the rule's composer shows the rest.
          const name = names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ');
          return interpolate(copy.connection, { name });
        }
        case 'orderCountry':
          return interpolate(copy.country, { country: condition.country });
        case 'holdReason':
          return interpolate(copy.hold, {
            reason:
              (messages.holdReasons as Record<string, string>)[condition.reason] ?? condition.reason,
          });
        case 'orderTotalGross': {
          const amount = `${fmt.number(Number(condition.amount), {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })} ${condition.currency}`;
          return interpolate(condition.op === 'lt' ? copy.lt : copy.gte, { amount });
        }
      }
    },
    [connectionName, copy, fmt, messages.holdReasons],
  );
}
