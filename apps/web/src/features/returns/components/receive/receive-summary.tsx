/**
 * Receive screen - the parcel checked, before it is closed (#4624 E3)
 *
 * Where every unit goes and what closing the parcel does, from the same plan the
 * close then writes, so the screen cannot promise what the close will not do.
 * Ported 1:1 from the RMA v2 mockup (`ParcelSummary`).
 *
 * @module apps/web/src/features/returns/components/receive
 */
import { useState, type ReactElement } from 'react';
import { Alert, Button } from '@openlinker/ui';
import { interpolate, renderRich, useMessages } from '../../../../shared/i18n';
import type { ResolvedCopy } from '../../../../shared/i18n/copy.types';
import type { Messages } from '../../../../shared/i18n/messages';
import type { ReturnReceiveView } from '../../api/return-receive.api';
import {
  groupReceivedUnits,
  type ReceiveShelf,
  type ReceiveUnitDecision,
} from '../../lib/receive-plan';
import { checkUnits } from '../../lib/receive-units';
import { Thumb } from './receive-shared';

const SHELF_ORDER: readonly (ReceiveShelf | 'missing')[] = [
  'stock',
  'repair',
  'hold',
  'back',
  'dispose',
  'missing',
];

export function ReceiveSummary({
  view,
  decisions,
  pending,
  onBack,
  onClose,
}: {
  view: ReturnReceiveView;
  decisions: ReceiveUnitDecision[];
  pending: boolean;
  onBack: () => void;
  onClose: () => void;
}): ReactElement {
  const copy = useMessages('return-receive');
  const returnsCopy = useMessages('returns').custody.dispose;
  const s = copy.summary;
  const [doubleChecked, setDoubleChecked] = useState(false);
  const unitByKey = new Map(checkUnits(view).map((u) => [u.key, u]));
  const groups = groupReceivedUnits(decisions);
  const shelves = SHELF_ORDER.map((shelf) => {
    if (shelf === 'missing') {
      const items = decisions
        .filter((d) => d.verdict.missing === true || d.count < d.expected)
        .map((d) => {
          const unit = unitByKey.get(d.lineId);
          const missing = d.verdict.missing === true ? d.expected : d.expected - d.count;
          return {
            key: d.lineId,
            img: unit?.imageUrl ?? null,
            name: nameWithCount(unit?.name ?? '', missing, s.nameCount),
            note: '',
          };
        });
      return { shelf, place: s.shelfMissing, where: s.missingWhere, items };
    }
    const items = groups
      .filter((g) => g.shelf === shelf)
      .map((g) => {
        const unit = unitByKey.get(g.lineId);
        const note = [
          copy.conditions[g.condition],
          g.surplus > 0 ? interpolate(s.surplus, { count: g.surplus }) : null,
        ]
          .filter(Boolean)
          .join(', ');
        return {
          key: `${g.lineId}|${g.condition}`,
          img: unit?.imageUrl ?? null,
          name: nameWithCount(unit?.name ?? '', g.quantity, s.nameCount),
          note,
        };
      });
    return { shelf, place: shelfLabel(shelf, s), where: shelfWhere(shelf, s), items };
  }).filter((sh) => sh.items.length > 0);

  const stock = groups.filter((g) => g.shelf === 'stock').reduce((n, g) => n + g.quantity, 0);
  const aside = groups
    .filter((g) => g.shelf === 'repair' || g.shelf === 'hold' || g.shelf === 'back')
    .reduce((n, g) => n + g.quantity, 0);
  const stockLines = view.lines.filter((l) =>
    groups.some((g) => g.shelf === 'stock' && unitByKey.get(g.lineId)?.lineId === l.id)
  );
  const restockTarget = [
    ...new Set(stockLines.map((l) => l.restockTo).filter((t): t is string => t !== null)),
  ].join(', ');
  // The shop the return came from may have restocked it already in its own panel.
  const doubleStock = stockLines.find((l) => l.sourceRestocksOnReturn);
  const stockNames = [
    ...new Set(
      groups.filter((g) => g.shelf === 'stock').map((g) => unitByKey.get(g.lineId)?.name ?? '')
    ),
  ].filter(Boolean);
  const effects = [
    stock > 0
      ? {
          text: renderRich(s.effectStock, { b: (c) => <b>{c}</b> }, { count: stock }),
          sub: [
            restockTarget ? interpolate(s.effectStockTarget, { connection: restockTarget }) : null,
            stockNames.join(', '),
          ]
            .filter(Boolean)
            .join('. '),
        }
      : null,
    aside > 0
      ? { text: renderRich(s.effectSetAside, { b: (c) => <b>{c}</b> }, { count: aside }), sub: '' }
      : null,
    { text: <>{interpolate(s.effectWaits, { id: view.displayNumber })}</>, sub: '' },
  ].filter((e): e is NonNullable<typeof e> => e !== null);

  return (
    <section className="rv-card rv-sum" aria-labelledby="rv-sum-title">
      <header className="rv-sum__head">
        <h2 id="rv-sum-title">{interpolate(s.title, { id: view.displayNumber })}</h2>
      </header>
      <div className="rv-sum__cols">
        <div>
          <h3 className="rv-sum__h">{s.units}</h3>
          {shelves.map((sh) => (
            <div
              key={sh.shelf}
              className="rv-shelf"
              data-missing={sh.shelf === 'missing' || undefined}
            >
              <p className="rv-shelf__head">
                <b>{sh.place}</b>
                <span className="rv-muted">{sh.where}</span>
              </p>
              <ul>
                {sh.items.map((it) => (
                  <li key={it.key}>
                    <Thumb src={it.img} size={36} />
                    <span>
                      <b>{it.name}</b>
                      {it.note ? <small>{it.note}</small> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div>
          <h3 className="rv-sum__h">{s.effects}</h3>
          <ol className="rv-effects">
            {effects.map((e, i) => (
              <li key={i}>
                <span>{e.text}</span>
                {e.sub ? <small>{e.sub}</small> : null}
              </li>
            ))}
          </ol>
        </div>
      </div>
      {doubleStock ? (
        <Alert tone="warning" title={returnsCopy.doubleStockTitle}>
          <p>
            {interpolate(returnsCopy.doubleStockBody, {
              connection: doubleStock.restockTo ?? returnsCopy.doubleStockUnknownConnection,
            })}
          </p>
          <label>
            <input
              type="checkbox"
              checked={doubleChecked}
              onChange={(e) => setDoubleChecked(e.target.checked)}
            />{' '}
            {returnsCopy.doubleStockConfirm}
          </label>
        </Alert>
      ) : null}
      <footer className="rv-sum__foot">
        <Button tone="ghost" onClick={onBack} disabled={pending}>
          {s.back}
        </Button>
        <Button
          tone="primary"
          onClick={onClose}
          disabled={pending || (doubleStock !== undefined && !doubleChecked)}
        >
          {s.close}
        </Button>
      </footer>
    </section>
  );
}

function nameWithCount(name: string, count: number, template: string): string {
  return count > 1 ? interpolate(template, { name, count }) : name;
}

type SummaryCopy = ResolvedCopy<Messages['return-receive']>['summary'];

function shelfLabel(shelf: ReceiveShelf, s: SummaryCopy): string {
  return {
    stock: s.shelfStock,
    repair: s.shelfRepair,
    hold: s.shelfHold,
    back: s.shelfBack,
    dispose: s.shelfDispose,
  }[shelf];
}

function shelfWhere(shelf: ReceiveShelf, s: SummaryCopy): string {
  return {
    stock: s.shelfStockWhere,
    repair: s.shelfRepairWhere,
    hold: s.shelfHoldWhere,
    back: s.shelfBackWhere,
    dispose: s.shelfDisposeWhere,
  }[shelf];
}

/** Units the close will put back to stock, for the closed-parcel line. */
export function stockedUnits(decisions: ReceiveUnitDecision[]): number {
  return groupReceivedUnits(decisions)
    .filter((g) => g.shelf === 'stock')
    .reduce((n, g) => n + g.quantity, 0);
}
