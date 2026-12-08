/**
 * FactList
 *
 * A definition list of what is known about the thing a card describes: a muted
 * term, then its value. A value can be dimmed (`muted`) when it says "not yet"
 * or "none". Kept apart from `KeyValueList`, whose rows are table-dense; a fact
 * row has hairline dividers and wraps long values.
 *
 * @module shared/ui
 */
import type { ReactElement, ReactNode } from 'react';

export interface FactRow {
  key: string;
  label: ReactNode;
  value: ReactNode;
  muted?: boolean;
}

export interface FactListProps {
  rows: readonly FactRow[];
  /** Drops the top rule when the list sits inside another bordered block. */
  bare?: boolean;
}

export function FactList({ rows, bare = false }: FactListProps): ReactElement {
  return (
    <dl className={bare ? 'fact-list fact-list--bare' : 'fact-list'}>
      {rows.map((row) => (
        <div key={row.key}>
          <dt>{row.label}</dt>
          <dd className={row.muted ? 'is-muted' : undefined}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
