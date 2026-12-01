/**
 * Packed automations (#4387, 4.5)
 *
 * "After packing": what the system does by itself after the last scan, which
 * lives in automations, not here. One query (`order.packed` rules), each rule
 * with an on/off dot and its step chain. When an active rule buys a label while
 * the connection already buys one at acceptance, the section says so, naming
 * the first such rule.
 *
 * Gated on `automations:read`: a viewer holds no such permission and the route
 * answers 403, so they read one line instead of a request that fails.
 *
 * @module features/packing-rules/components
 */
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { interpolate, useMessages } from '../../../shared/i18n';
import { AccessGate } from '../../../shared/ui/access-gate';
import { ErrorState, LoadingState } from '../../../shared/ui/feedback-state';
import {
  AutomationStepChain,
  hasLabelClash,
  readRuleSteps,
  useAutomationConnectionLookup,
  useAutomationRulesQuery,
  useAutomationVocabularyQuery,
} from '../../automation';
import { readAutoDispatch } from '../../oms-onboarding';
import { PackingGlyph } from './packing-rules-icons';
import type { PackingRulesContext } from './packing-rules';

function Shell({ children }: { children: ReactNode }): ReactElement {
  const copy = useMessages('packing-rules').packed;
  return (
    <section className="packing-rule packing-rule--auto">
      <div className="packing-rule__legend">
        <b>{copy.title}</b>
        <small>{copy.body}</small>
      </div>
      <div className="packing-rule__autos">{children}</div>
    </section>
  );
}

function PackedList({ context }: { context: PackingRulesContext }): ReactElement {
  const copy = useMessages('packing-rules').packed;
  const query = useAutomationRulesQuery('order.packed');
  // The same chain the automations page draws: it needs the vocabulary to know
  // which steps work, and the connections list to name a carrier.
  const vocabularyQuery = useAutomationVocabularyQuery();
  const { connectionName } = useAutomationConnectionLookup();
  const autoDispatchOn = readAutoDispatch(context.connection.config)?.enabled === true;

  if (query.isLoading || vocabularyQuery.isLoading) {
    return (
      <Shell>
        <LoadingState title={copy.loadingTitle} message="" />
      </Shell>
    );
  }
  if (query.error || vocabularyQuery.error) {
    return (
      <Shell>
        <ErrorState title={copy.errorMessage} message="" />
      </Shell>
    );
  }

  const rules = query.data?.items ?? [];
  const clash = rules.find((rule) =>
    hasLabelClash(
      { trigger: rule.trigger, isActive: rule.isActive, actions: readRuleSteps(rule.actions).map((step) => step.action) },
      autoDispatchOn
    )
  );

  return (
    <Shell>
      {rules.length > 0 ? (
        <ul>
          {rules.map((rule) => (
            <li key={rule.id}>
              <span
                className={rule.isActive ? 'packing-dot packing-dot--ok' : 'packing-dot'}
                role="img"
                aria-label={rule.isActive ? copy.active : copy.inactive}
              />
              <span>
                <b>{rule.name}</b>
                <AutomationStepChain
                  steps={readRuleSteps(rule.actions)}
                  vocabulary={vocabularyQuery.data}
                  connectionName={connectionName}
                />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="packing-rule__fine">{copy.empty}</p>
      )}
      {clash ? (
        <p className="packing-rule__note packing-rule__note--warn" role="status">
          <PackingGlyph name="alert" />
          <span>{interpolate(copy.clash, { name: clash.name })}</span>
        </p>
      ) : null}
      <Link className="packing-rules__link" to="/automations/order.packed">
        {copy.open}
        <PackingGlyph name="chevron" />
      </Link>
    </Shell>
  );
}

export function PackedAutomations({ context }: { context: PackingRulesContext }): ReactElement {
  const copy = useMessages('packing-rules').packed;
  return (
    <AccessGate
      require="automations:read"
      fallback={
        <Shell>
          <p className="packing-rule__fine">{copy.viewer}</p>
        </Shell>
      }
    >
      <PackedList context={context} />
    </AccessGate>
  );
}
