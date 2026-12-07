/**
 * The first-visit suggestion (#4398)
 *
 * One rule an empty install can start from. Opening the composer creates
 * nothing; the operator reviews and saves it themselves.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import { AutoIcon } from './automation-icons';

export interface AutomationSuggestionCardProps {
  /** Admin-only actions; undefined for a read-only session. */
  onSetUp?: () => void;
  onStartFromScratch?: () => void;
}

export function AutomationSuggestionCard({
  onSetUp,
  onStartFromScratch,
}: AutomationSuggestionCardProps): ReactElement {
  const copy = useMessages('automation').suggestions;
  return (
    <section className="auto-suggest">
      <span className="auto-suggest__ic">
        <AutoIcon.Bolt size={18} />
      </span>
      <div>
        <h2>{copy.title}</h2>
        <p className="auto-suggest__rule">
          <span>{copy.when}</span>
          <AutoIcon.Chevron size={14} />
          <span>{copy.then}</span>
        </p>
        <p className="auto-fine">{copy.fine}</p>
        {onSetUp || onStartFromScratch ? (
          <span className="auto-page__acts">
            {onSetUp ? (
              <Button className="auto-btn auto-btn--primary" onClick={onSetUp}>
                {copy.primary}
              </Button>
            ) : null}
            {onStartFromScratch ? (
              <Button tone="ghost" className="auto-btn auto-btn--ghost" onClick={onStartFromScratch}>
                {copy.secondary}
              </Button>
            ) : null}
          </span>
        ) : null}
      </div>
    </section>
  );
}
