/**
 * The step chain (#4399)
 *
 * A rule's steps as numbered chips. A step that cannot run is struck through
 * with its reason as the tooltip, and every step after it is dimmed, because a
 * rule stops at the first failure: showing them as live would promise work that
 * never happens. Exported for Settings -> Packing, which shows the same chain.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import { describeActionReason, findFirstStoppingStep, isActionWorking } from '../lib/action-availability';
import type { RuleStepView } from '../lib/automation-rule-view';
import type { AutomationVocabulary } from '../api/automation.types';
import { actionIcon } from './automation-icons';

export interface AutomationStepChainProps {
  steps: readonly RuleStepView[];
  vocabulary: Pick<AutomationVocabulary, 'actions'> | undefined;
  /** Resolves a carrier connection id to its name; omitted means the id is not shown. */
  connectionName?: (connectionId: string) => string | null;
}

export function AutomationStepChain({
  steps,
  vocabulary,
  connectionName,
}: AutomationStepChainProps): ReactElement {
  const messages = useMessages('automation');
  const stop = findFirstStoppingStep(steps, vocabulary);

  return (
    <ol className="auto-chain" aria-label={messages.ruleCard.stepsLabel}>
      {steps.map((step, index) => {
        const Icon = actionIcon(step.action);
        const works = isActionWorking(vocabulary, step.action);
        const never = stop >= 0 && index > stop;
        const label = (messages.actions as Record<string, string>)[step.action] ?? step.action;
        const detail =
          step.action === 'dispatch-shipment' && step.carrierId !== null
            ? (connectionName?.(step.carrierId) ?? null)
            : step.action === 'send-email'
              ? step.recipient === 'address'
                ? step.address
                : messages.ruleCard.recipientBuyer
              : null;
        const title = !works
          ? (describeActionReason(vocabulary, step.action) ?? undefined)
          : never
            ? messages.ruleCard.neverReached
            : undefined;
        return (
          <li
            key={index}
            className={['auto-chain__s', works ? '' : 'is-off', never ? 'is-never' : '']
              .filter(Boolean)
              .join(' ')}
            title={title}
          >
            <Icon size={13} />
            {label}
            {detail ? <em>{detail}</em> : null}
          </li>
        );
      })}
    </ol>
  );
}
