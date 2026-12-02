/**
 * The box column (#4355)
 *
 * Everything that is in the box, and everything that travels with it: the
 * packed/total count with unit progress, the lines (filter and search past
 * eight), kit groups with their "only complete" rule, the label and document
 * section and the parcel history. A line shows a hand-confirm only where one is
 * allowed; the active line is marked. Bin codes are not shown in v1.
 *
 * @module apps/web/src/features/bench/components
 */
import { useId, useState, type ReactElement, type ReactNode } from 'react';

import { formatVariantAttributes, formatVariantValues, narrowAttributes } from '../../../shared/lib/variant-attributes';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import type { BenchParcelLine } from '../api/bench-parcel.types';
import { useBenchActivityQuery } from '../hooks/use-bench-activity-query';
import { clusterBundleLines } from '../lib/bench-bundle-groups';
import { BenchIcon } from './bench-icons';
import { BenchPhoto } from './bench-photo';

type LineFilter = 'left' | 'done' | 'all';

export interface BenchBoxSideProps {
  readonly workId: string;
  readonly lines: readonly BenchParcelLine[];
  readonly activeId: string | null;
  readonly distinguishingAttributes: ReadonlySet<string>;
  /** The box may take units (not closed, not refused, bench writable). */
  readonly canConfirm: boolean;
  readonly onConfirmLine: (line: BenchParcelLine) => void;
  /** Scans sent and not yet answered, per line (H2): the count never moves ahead of the server. */
  readonly pendingByLine?: Readonly<Record<string, number>>;
  /** Label and document section (and later the shipping notice). */
  readonly children?: ReactNode;
}

const MANY = 8;

export function BenchBoxSide({
  workId,
  lines,
  activeId,
  distinguishingAttributes,
  canConfirm,
  onConfirmLine,
  pendingByLine,
  children,
}: BenchBoxSideProps): ReactElement {
  const copy = useMessages('bench').stage.box;
  const stepsCopy = useMessages('bench').stage.steps;
  const plural = usePlural();
  const inFlightCopy = useMessages('bench').parcel.inFlight;
  const [history, setHistory] = useState(false);
  const historyId = useId();
  const [filter, setFilter] = useState<LineFilter>('left');
  const [query, setQuery] = useState('');
  const activity = useBenchActivityQuery(workId, { enabled: history });

  const total = lines.reduce((sum, line) => sum + line.requiredQuantity, 0);
  const packed = lines.reduce((sum, line) => sum + line.verifiedQuantity, 0);
  const many = lines.length > MANY;
  const done = (line: BenchParcelLine): boolean => line.verifiedQuantity >= line.requiredQuantity;
  const left = lines.filter((line) => !done(line)).length;
  const text = (line: BenchParcelLine): string =>
    `${line.name ?? ''} ${formatVariantAttributes(line.attributes ?? {})} ${line.ean ?? ''} ${line.sku ?? ''}`.toLowerCase();
  const visible = clusterBundleLines(
    many
      ? lines.filter(
          (line) =>
            (filter === 'all' || (filter === 'left' ? !done(line) : done(line))) &&
            (query === '' || text(line).includes(query.toLowerCase()))
        )
      : lines
  );

  const row = (line: BenchParcelLine): ReactElement => {
    const isDone = done(line);
    const isActive = activeId === line.workLineId && canConfirm;
    const noCode = line.ean === null;
    const attrs = narrowAttributes(line.attributes, distinguishingAttributes);
    const attrText = attrs === null ? '' : formatVariantValues(attrs);
    return (
      <li
        key={line.workLineId}
        className={`bench-line${isDone ? ' is-done' : ''}${isActive ? ' is-act' : ''}`}
        data-testid="bench-box-line"
        data-line-id={line.workLineId}
      >
        <BenchPhoto imageUrl={line.imageUrl} name={line.name} size={40} />
        <span className="bench-line__n">
          <b>{line.name ?? ''}</b>
          <small>
            {attrText}
            {line.gift === true ? ` · ${copy.free}` : ''}
            {(line.packingSteps ?? []).length > 0 ? (
              <>
                {' · '}
                <span className="bench-stepsmeta">
                  {(line.packingSteps ?? []).some((step) => step.tickedAt === null)
                    ? plural((line.packingSteps ?? []).length, stepsCopy.metaN)
                    : stepsCopy.metaDone}
                </span>
              </>
            ) : null}
          </small>
          {(pendingByLine?.[line.workLineId] ?? 0) > 0 ? (
            <span className="bench-line__pending" data-testid="bench-parcel-line-pending">
              {inFlightCopy.sent}
              {(pendingByLine?.[line.workLineId] ?? 0) > 1
                ? ` (${String(pendingByLine?.[line.workLineId] ?? 0)})`
                : ''}
            </span>
          ) : null}
        </span>
        <span className="bench-line__q">
          <b>{line.verifiedQuantity}</b>/{line.requiredQuantity}
        </span>
        <span className="bench-line__s">
          {isDone ? (
            <BenchIcon.Check size={16} />
          ) : canConfirm ? (
            <button
              type="button"
              className={`bench-line__c${noCode ? ' is-needed' : ''}`}
              onClick={() => {
                onConfirmLine(line);
              }}
              aria-label={interpolate(copy.confirmFor, { name: line.name ?? '' })}
              title={copy.confirmPlus}
            >
              {noCode ? copy.confirm : <BenchIcon.Plus size={15} />}
            </button>
          ) : null}
        </span>
      </li>
    );
  };

  // Group consecutive lines of one kit under a head; the rest are loose rows.
  const groupNodes: ReactElement[] = [];
  const nodes: ReactElement[] = [];
  let index = 0;
  while (index < visible.length) {
    const line = visible[index];
    const kitId = line.bundle?.lineId ?? null;
    if (kitId === null) {
      nodes.push(row(line));
      index += 1;
      continue;
    }
    const group: BenchParcelLine[] = [];
    while (index < visible.length && visible[index].bundle?.lineId === kitId) {
      group.push(visible[index]);
      index += 1;
    }
    groupNodes.push(
      <div key={`kit-${kitId}`} className="bench-group">
          <p className="bench-group__h">
            <BenchIcon.Bundle size={14} />
            <span data-testid="bench-bundle-header">{line.bundle?.name ?? ''}</span>
            <span data-testid="bench-bundle-progress">
              {group.filter(done).length}/{group.length} · {copy.kit}
            </span>
          </p>
          <ul>{group.map(row)}</ul>
      </div>
    );
  }

  const showGuide = lines.some((line) => line.bundle !== null && line.bundle !== undefined) || lines.some((line) => line.gift === true);

  return (
    <div className="bench-box" data-testid="bench-box-side">
      <div className="bench-box__head">
        <p className="bench-qlabel">{copy.head}</p>
        <span className="bench-box__count" data-testid="bench-box-count">
          <b>{packed}</b> / {total} {copy.units}
        </span>
      </div>
      {total > 40 ? (
        <div className="bench-progress" aria-hidden="true">
          <i style={{ width: `${String(Math.round((packed / Math.max(total, 1)) * 100))}%` }} />
        </div>
      ) : (
        <div className="bench-box-progress" aria-hidden="true">
          {lines.flatMap((line) =>
            Array.from({ length: line.requiredQuantity }, (_, i) => (
              <i key={`${line.workLineId}-${String(i)}`} className={i < line.verifiedQuantity ? 'on' : ''} />
            ))
          )}
        </div>
      )}
      {many ? (
        <div className="bench-linetools">
          <span className="bench-hseg">
            {(
              [
                ['left', interpolate(copy.filterLeft, { n: left })],
                ['done', interpolate(copy.filterDone, { n: lines.length - left })],
                ['all', copy.filterAll],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => {
                  setFilter(value);
                }}
              >
                {label}
              </button>
            ))}
          </span>
          <label className="bench-qsearch bench-qsearch--in">
            <BenchIcon.Search size={14} />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              placeholder={interpolate(copy.searchN, { n: lines.length })}
              aria-label={copy.searchAria}
            />
          </label>
        </div>
      ) : null}
      {groupNodes}
      {showGuide ? (
        <details className="bench-guide">
          <summary>{copy.guideTitle}</summary>
          <ul>
            <li>{copy.guide1}</li>
            <li>{copy.guide2}</li>
            <li>{copy.guide3}</li>
          </ul>
        </details>
      ) : null}
      <ul>{nodes}</ul>
      {many && visible.length === 0 ? (
        <p className="bench-fine">
          {query === '' ? copy.empty : interpolate(copy.noMatch, { q: query })}
        </p>
      ) : null}
      {children}
      <button
        type="button"
        className="bench-link bench-histbtn"
        aria-expanded={history}
        aria-controls={historyId}
        onClick={() => {
          setHistory((value) => !value);
        }}
      >
        <BenchIcon.Clock size={14} />
        {copy.history}
      </button>
      {/* Always mounted so it can fold shut; `inert` keeps the folded list out of the tab order. */}
      <div id={historyId} className="bench-histfold" data-open={history} inert={!history}>
        <div className="bench-histfold__in">
          <ul className="bench-hist">
            {(activity.data ?? []).slice(0, 8).map((entry) => (
              <li
                key={`${entry.workLineId}-${entry.kind}-${entry.at}`}
                className={entry.kind === 'undone' ? 'is-undone' : ''}
              >
                <time dateTime={entry.at}>
                  {new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}
                </time>
                <span>
                  {entry.kind === 'step-ticked'
                    ? interpolate(stepsCopy.stepLogged, { text: entry.detail ?? '' })
                    : `${entry.name ?? ''} · ${entry.kind === 'undone' ? copy.historyUndone : copy.historyVerified}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
