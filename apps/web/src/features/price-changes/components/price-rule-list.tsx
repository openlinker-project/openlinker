/**
 * PriceRuleList (#3152)
 *
 * One row per channel: its name, how it prices and whether it asks first. The
 * whole row is a real link, so opening a rule in a new tab works. Shared by the
 * queue's "Price rules" dialog and the source connection's page, which answer
 * the same question.
 *
 * @module apps/web/src/features/price-changes/components
 */
import type { MouseEvent, ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRightIcon } from '@openlinker/ui';

export interface PriceRuleListRow {
  id: string;
  name: string;
  to: string;
  /** The rule in words, or why it cannot be shown. */
  rule: string;
  /** Asks first or publishes at once; absent while the rule is unknown. */
  mode?: string;
}

export function PriceRuleList({
  rows,
  onNavigate,
}: {
  rows: readonly PriceRuleListRow[];
  onNavigate?: () => void;
}): ReactElement {
  function handleClick(event: MouseEvent): void {
    // A modified click opens a new tab, so whatever holds the list must stay open.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    onNavigate?.();
  }
  return (
    <ul className="prices-rules">
      {rows.map((row) => (
        <li key={row.id}>
          <Link to={row.to} data-testid={`price-rule-${row.id}`} onClick={handleClick}>
            <strong>{row.name}</strong>
            <span>{row.rule}</span>
            {row.mode ? <span className="prices-rules__ask">{row.mode}</span> : null}
            <ChevronRightIcon size={14} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
