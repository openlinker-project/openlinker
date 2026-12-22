/**
 * Receive screen - checking the units of one parcel (#4624 E3)
 *
 * Every step on one screen, the current one lit: condition, what happens to the
 * unit, a photo. The parcel's contents sit beside it with a count of what is
 * checked. Nothing is written here: the decisions go to the summary, and
 * closing the parcel writes them. Ported 1:1 from the RMA v2 mockup (`Inspect`).
 *
 * @module apps/web/src/features/returns/components/receive
 */
import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Button, Input, Switch, Textarea } from '@openlinker/ui';
import { usePlatform } from '../../../../shared/plugins';
import { interpolate, useLocale, useMessages } from '../../../../shared/i18n';
import {
  RETURN_ITEM_CONDITION_VALUES,
  type ReturnItemCondition,
  type ReturnReceiveView,
} from '../../api/return-receive.api';
import { checkUnits, type CheckUnit } from '../../lib/receive-units';
import {
  DEFECT_VERDICT,
  RECEIVE_DEFECT_VALUES,
  RECEIVE_FATE_VALUES,
  RECEIVE_SURPLUS_VALUES,
  SUGGESTED_FATE,
  isVerdictComplete,
  type ReceiveDefect,
  type ReceiveFate,
  type ReceiveSurplus,
  type ReceiveUnitDecision,
  type ReceiveVerdict,
} from '../../lib/receive-plan';
import { Choice, Thumb, Tick } from './receive-shared';

type StepState = 'done' | 'now' | 'later';

export interface ReceiveInspectProps {
  view: ReturnReceiveView;
  /** Called with every unit's decision when the operator finishes checking. */
  onFinish: (decisions: ReceiveUnitDecision[], notes: Record<string, string>) => void;
  onAddPhoto: (lineId: string, file: File) => void;
  photoCounts: Record<string, number>;
  onAddLine: (input: { name: string }) => void;
  /** Decisions to start from, when the operator comes back from the summary. */
  initial?: { decisions: ReceiveUnitDecision[]; notes: Record<string, string> };
}

export function ReceiveInspect({
  view,
  onFinish,
  onAddPhoto,
  photoCounts,
  onAddLine,
  initial,
}: ReceiveInspectProps): ReactElement {
  const copy = useMessages('return-receive');
  const { locale } = useLocale();
  const platform = usePlatform(view.platformType ?? undefined);
  const units = checkUnits(view);
  const seed = initial?.decisions ?? [];

  const [cur, setCur] = useState(0);
  const [v, setV] = useState<Record<string, ReceiveVerdict>>(() => {
    const out: Record<string, ReceiveVerdict> = {};
    for (const d of seed) {
      if (d.pieces) d.pieces.forEach((p, i) => (out[`${d.lineId}#${i}`] = p));
      else out[d.lineId] = d.verdict;
    }
    return out;
  });
  const [counts, setCounts] = useState<Record<string, number>>(() =>
    Object.fromEntries(seed.map((d) => [d.lineId, d.count]))
  );
  const [surplus, setSurplus] = useState<Record<string, ReceiveSurplus>>(() =>
    Object.fromEntries(
      seed.filter((d) => d.surplus).map((d) => [d.lineId, d.surplus as ReceiveSurplus])
    )
  );
  const [split, setSplit] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(seed.filter((d) => d.pieces).map((d) => [d.lineId, true]))
  );
  const [notes, setNotes] = useState<Record<string, string>>(initial?.notes ?? {});
  const [noteOpen, setNoteOpen] = useState(false);
  const [piece, setPiece] = useState(0);
  const [boxOpen, setBoxOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addName, setAddName] = useState('');
  const [dock, setDock] = useState('');
  const photoInput = useRef<HTMLInputElement>(null);

  const unit = units[Math.min(cur, Math.max(0, units.length - 1))];
  if (!unit) return <></>;
  const qtyOf = (u: CheckUnit): number => u.qty;
  const qty = qtyOf(unit);
  const countOf = (u: CheckUnit): number => counts[u.key] ?? qtyOf(u);
  const count = countOf(unit);
  const ordered = unit.ordered;
  const extra = Math.max(0, count - qty);
  const setCount = (n: number): void => setCounts({ ...counts, [unit.key]: Math.max(0, n) });
  const isSplit = qty > 1 && !!split[unit.key];
  const key = isSplit ? `${unit.key}#${piece}` : unit.key;
  const mine = v[key] ?? {};
  const set = (p: Partial<ReceiveVerdict>): void =>
    setV((x) => ({ ...x, [key]: { ...x[key], ...p } }));
  const surplusOk = (u: CheckUnit): boolean => countOf(u) <= qtyOf(u) || !!surplus[u.key];
  const ready = (u: CheckUnit): boolean =>
    qtyOf(u) > 1 && split[u.key]
      ? Array.from({ length: countOf(u) }, (_, i) => isVerdictComplete(v[`${u.key}#${i}`])).every(
          Boolean
        )
      : isVerdictComplete(v[u.key]);
  const checked = units.filter(ready).length;
  const last = cur === units.length - 1;
  const lastPiece = !isSplit || piece >= count - 1;

  const decisions = (): ReceiveUnitDecision[] =>
    units.map((u) => ({
      lineId: u.key,
      ...(u.bundle
        ? {
            bundle: { lineId: u.bundle.lineId, variantId: u.bundle.variantId, sets: u.bundle.sets },
          }
        : {}),
      expected: qtyOf(u),
      count: countOf(u),
      verdict: v[u.key] ?? {},
      pieces:
        qtyOf(u) > 1 && split[u.key]
          ? Array.from({ length: countOf(u) }, (_, i) => v[`${u.key}#${i}`] ?? {})
          : undefined,
      surplus: surplus[u.key],
    }));
  const finish = (): void => onFinish(decisions(), notes);
  const next = (): void => {
    if (isSplit && piece < count - 1) {
      setPiece(piece + 1);
      return;
    }
    if (last) finish();
    else {
      setCur(cur + 1);
      setPiece(0);
      setNoteOpen(false);
    }
  };
  const goTo = (i: number): void => {
    setCur(i);
    setPiece(0);
    setNoteOpen(false);
  };

  const complaint = view.kind === 'complaint';
  const first = complaint ? !!mine.defect : !!mine.condition;
  const s1: StepState = first ? 'done' : 'now';
  const s2: StepState = !first ? 'later' : complaint ? 'now' : 'done';
  const s3: StepState = !first ? 'later' : 'now';
  const needPhoto = complaint
    ? mine.defect === 'yes'
    : mine.condition === 'used' || mine.condition === 'damaged';
  const photoButton = (
    <>
      <button
        type="button"
        className="rv-photo-add"
        disabled={s3 === 'later'}
        onClick={() => photoInput.current?.click()}
      >
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <path
            d="M4 6h2.5l1.5-2h4l1.5 2H16a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z M10 13.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
        {(photoCounts[unit.lineId] ?? 0) > 0
          ? interpolate(copy.photo.added, { count: photoCounts[unit.lineId] ?? 0 })
          : copy.photo.add}
      </button>
      <input
        ref={photoInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onAddPhoto(unit.lineId, file);
          e.target.value = '';
        }}
      />
    </>
  );
  const defects = RECEIVE_DEFECT_VALUES.map((value) => ({ value, label: copy.defect[value] }));

  const conditions = RETURN_ITEM_CONDITION_VALUES.map((value) => ({
    value,
    label: copy.conditions[value],
  }));
  const fates = RECEIVE_FATE_VALUES.map((value) => ({
    value,
    label: copy.fates[value].label,
    hint: copy.fates[value].hint,
  }));
  const fateLabel = (f: ReceiveFate): string => copy.fates[f].label;
  const surplusOptions = RECEIVE_SURPLUS_VALUES.map((value) => ({
    value,
    label: copy.surplus[value].label,
    hint:
      value === 'add'
        ? count > ordered
          ? interpolate(copy.surplus.addCapped, { ordered })
          : interpolate(copy.surplus.add.hint, { count })
        : copy.surplus[value].hint,
  }));
  const meta = [
    view.reasonLabel ?? copy.inspect.noReason,
    view.openedAt ? shortDate(view.openedAt, locale) : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="rv-work">
      <section className="rv-card rv-unit" aria-labelledby="rv-unit-name">
        <div className="rv-ctx">
          <span className="rv-kind">
            {view.kind === 'return' ? copy.inspect.kind : copy.inspect.kinds[view.kind]}
          </span>
          {platform || view.channelName ? (
            <span className="rv-kind rv-kind--plain">
              {platform?.displayName ?? view.channelName}
            </span>
          ) : null}
          {view.buyerName ? <b>{view.buyerName}</b> : null}
        </div>
        {view.buyerComment ? (
          <blockquote className="rv-quote rv-quote--slim">
            {interpolate(copy.inspect.quote, { text: view.buyerComment })}
            <cite>{meta}</cite>
          </blockquote>
        ) : null}

        <header className="rv-unit__head">
          <Thumb src={unit.imageUrl} size={104} />
          <div className="rv-unit__id">
            <h2 id="rv-unit-name">{unit.name}</h2>
            <p className="rv-codes">
              {unit.ean ? (
                <span>
                  EAN <span className="rv-mono">{unit.ean}</span>
                </span>
              ) : null}
              {unit.sku ? (
                <span>
                  SKU <span className="rv-mono">{unit.sku}</span>
                </span>
              ) : null}
            </p>
            {qty > 1 ? (
              <div className="rv-qty">
                <span className="rv-stepper">
                  <button
                    type="button"
                    aria-label={copy.inspect.less}
                    disabled={count <= 0}
                    onClick={() => setCount(count - 1)}
                  >
                    {copy.inspect.lessSign}
                  </button>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    aria-label={copy.inspect.qtyLabel}
                    value={count}
                    onChange={(e) => setCount(Number(e.target.value) || 0)}
                  />
                  <button
                    type="button"
                    aria-label={copy.inspect.more}
                    onClick={() => setCount(count + 1)}
                  >
                    {copy.inspect.moreSign}
                  </button>
                </span>
                <span>{interpolate(copy.inspect.inBox, { advised: qty, ordered })}</span>
                <Switch
                  checked={!isSplit}
                  onCheckedChange={(on) => {
                    setSplit({ ...split, [unit.key]: !on });
                    setPiece(0);
                  }}
                  label={copy.inspect.allSame}
                />
              </div>
            ) : (
              <div className="rv-qty">
                <span
                  className="rv-qty__box"
                  data-on={!mine.missing || undefined}
                  aria-hidden="true"
                >
                  {mine.missing ? null : <Tick />}
                </span>
                <span>
                  <b>{mine.missing ? 0 : 1}</b> {copy.inspect.inBoxOne}
                </span>
                <button
                  type="button"
                  className="rv-link rv-link--quiet"
                  onClick={() => set({ missing: !mine.missing })}
                >
                  {mine.missing ? copy.inspect.missingUndo : copy.inspect.missingToggle}
                </button>
              </div>
            )}
            {unit.serial ? (
              <label className="rv-serial">
                <span>{copy.inspect.serial}</span>
                <Input defaultValue={unit.serial} className="rv-mono" readOnly />
              </label>
            ) : null}
          </div>
        </header>

        {extra > 0 && (
          <div className="rv-surplus" role="group" aria-labelledby="rv-surplus-t">
            <p id="rv-surplus-t" className="rv-surplus__title">
              <b>{interpolate(copy.surplus.title, { count: extra })}</b>
              {count > ordered ? (
                <span>{interpolate(copy.surplus.moreThanOrdered, { ordered })}</span>
              ) : null}
            </p>
            <Choice
              name="surplus"
              label={copy.surplus.label}
              hideLegend
              cols={1}
              options={surplusOptions}
              value={surplus[unit.key] ?? null}
              onChange={(x) => setSurplus({ ...surplus, [unit.key]: x })}
            />
          </div>
        )}
        {mine.missing ? (
          <p className="rv-hint rv-missing">{copy.inspect.missingHint}</p>
        ) : complaint ? (
          <ol className="rv-steplist" key={key}>
            <Step n={1} state={s1} title={copy.steps.defect}>
              <Choice
                name="defect"
                label={copy.steps.defect}
                hideLegend
                cols={1}
                options={defects}
                value={mine.defect ?? null}
                onChange={(d: ReceiveDefect) => set({ defect: d, ...DEFECT_VERDICT[d] })}
              />
            </Step>
            <Step n={2} state={s2} title={copy.steps.defectSeen}>
              <Textarea
                aria-label={copy.steps.defectSeen}
                rows={3}
                placeholder={copy.steps.defectPlaceholder}
                disabled={s2 === 'later'}
                value={notes[unit.lineId] ?? ''}
                onChange={(e) => setNotes({ ...notes, [unit.lineId]: e.target.value })}
              />
            </Step>
            <Step
              n={3}
              state={s3}
              title={needPhoto ? copy.steps.defectPhoto : copy.steps.photo}
              optional={!needPhoto}
              optionalLabel={copy.steps.optional}
            >
              {photoButton}
            </Step>
          </ol>
        ) : (
          <>
            {isSplit && (
              <div className="rv-pieces" role="tablist" aria-label={copy.inspect.pieces}>
                {Array.from({ length: count }, (_, i) => (
                  <button
                    key={i}
                    type="button"
                    role="tab"
                    aria-selected={piece === i}
                    className="rv-piece"
                    data-done={isVerdictComplete(v[`${unit.key}#${i}`]) || undefined}
                    onClick={() => setPiece(i)}
                  >
                    {interpolate(copy.inspect.piece, { n: i + 1 })}
                  </button>
                ))}
              </div>
            )}
            <ol className="rv-steplist" key={key}>
              <Step n={1} state={s1} title={copy.steps.condition}>
                <Choice
                  name="cond"
                  label={copy.steps.condition}
                  hideLegend
                  options={conditions}
                  value={mine.condition ?? null}
                  onChange={(c: ReturnItemCondition) =>
                    set({ condition: c, fate: SUGGESTED_FATE[c] })
                  }
                />
              </Step>
              <Step
                n={2}
                state={s2}
                title={copy.steps.fate}
                note={mine.condition ? copy.steps.fateNote : undefined}
              >
                <Choice
                  name="fate"
                  label={copy.steps.fate}
                  hideLegend
                  options={fates}
                  value={mine.fate ?? null}
                  onChange={(f) => set({ fate: f })}
                  disabled={s2 === 'later'}
                />
              </Step>
              <Step
                n={3}
                state={s3}
                title={copy.steps.photo}
                optional={!needPhoto}
                optionalLabel={copy.steps.optional}
              >
                {photoButton}
              </Step>
            </ol>
          </>
        )}

        {noteOpen ? (
          <Textarea
            aria-label={copy.inspect.addNote}
            rows={2}
            placeholder={copy.inspect.notePlaceholder}
            value={notes[unit.lineId] ?? ''}
            onChange={(e) => setNotes({ ...notes, [unit.lineId]: e.target.value })}
          />
        ) : null}

        <footer className="rv-unit__foot">
          <button
            type="button"
            className="rv-link rv-link--quiet"
            onClick={() => setNoteOpen(!noteOpen)}
          >
            {copy.inspect.addNote}
          </button>
          <Button
            tone="primary"
            disabled={!surplusOk(unit) || (isSplit ? !isVerdictComplete(mine) : !ready(unit))}
            onClick={next}
          >
            {!lastPiece
              ? copy.inspect.nextPiece
              : last
                ? units.length > 1
                  ? copy.inspect.finish
                  : copy.inspect.close
                : copy.inspect.nextProduct}
          </Button>
        </footer>

        <form
          className="rv-dock"
          onSubmit={(e) => {
            e.preventDefault();
            const code = dock.trim();
            const hit = units.findIndex((u) => u.ean === code || u.sku === code);
            if (hit >= 0) goTo(hit);
            setDock('');
          }}
        >
          <label htmlFor="rv-dock-input">{copy.inspect.dock}</label>
          <div className="rv-dock__row">
            <Input
              id="rv-dock-input"
              placeholder={copy.inspect.dockPlaceholder}
              value={dock}
              onChange={(e) => setDock(e.target.value)}
            />
            <button
              type="button"
              className="rv-link"
              onClick={() => {
                const open = units.findIndex((u, i) => i !== cur && !ready(u));
                if (open >= 0) goTo(open);
              }}
            >
              {copy.inspect.dockConfirm}
            </button>
          </div>
        </form>
      </section>

      <aside
        className="rv-card rv-box"
        aria-label={copy.box.title}
        data-open={boxOpen || undefined}
      >
        <header className="rv-box__head">
          <h2>{copy.box.title}</h2>
          <span className="rv-box__count">
            <b>{checked}</b> {interpolate(copy.box.checked, { total: units.length })}
          </span>
          <button
            type="button"
            className="rv-box__toggle rv-link rv-link--quiet"
            aria-expanded={boxOpen}
            onClick={() => setBoxOpen(!boxOpen)}
          >
            {boxOpen ? copy.box.collapse : copy.box.expand}
          </button>
        </header>
        <div className="rv-segs" aria-hidden="true">
          {units.map((u) => (
            <i key={u.key} data-on={ready(u) || undefined} />
          ))}
        </div>
        <ol className="rv-box__list">
          {units.map((u, i) => {
            const a = v[u.key] ?? {};
            const firstOfBundle =
              u.bundle !== undefined && units[i - 1]?.bundle?.lineId !== u.bundle.lineId;
            const uq = qtyOf(u);
            const state = !ready(u)
              ? i === cur
                ? copy.inspect.checking
                : copy.inspect.waiting
              : a.missing
                ? copy.inspect.missing
                : a.fate && !complaint
                  ? fateLabel(a.fate)
                  : copy.inspect.checked;
            return (
              <li key={u.key}>
                {firstOfBundle && u.bundle ? (
                  <span className="rv-box__group">{u.bundle.name}</span>
                ) : null}
                <button
                  type="button"
                  className="rv-box__row"
                  aria-current={i === cur || undefined}
                  data-indent={u.bundle !== undefined || undefined}
                  onClick={() => goTo(i)}
                >
                  <Thumb src={u.imageUrl} size={36} />
                  <span className="rv-box__text">
                    <b>{u.name}</b>
                    <small data-done={ready(u) || undefined}>{state}</small>
                  </span>
                  <span className="rv-box__n" data-over={countOf(u) > uq || undefined}>
                    <b>{ready(u) && !a.missing ? countOf(u) : 0}</b>/{uq}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        {view.kind !== 'return' ? null : adding ? (
          <form
            className="rv-scan__row"
            onSubmit={(e) => {
              e.preventDefault();
              if (addName.trim() === '') return;
              onAddLine({ name: addName.trim() });
              setAddName('');
              setAdding(false);
            }}
          >
            <Input
              aria-label={copy.box.addHint}
              placeholder={copy.box.addHint}
              value={addName}
              autoFocus
              onChange={(e) => setAddName(e.target.value)}
            />
            <Button tone="secondary" type="submit">
              {copy.box.addSubmit}
            </Button>
          </form>
        ) : (
          <button type="button" className="rv-box__add" onClick={() => setAdding(true)}>
            {copy.box.add}
          </button>
        )}
        <footer className="rv-box__foot">
          {complaint ? null : <p>{copy.box.stockNote}</p>}
          <Button tone="secondary" disabled={checked < units.length} onClick={finish}>
            {copy.box.close}
          </Button>
        </footer>
      </aside>
    </div>
  );
}

function Step({
  n,
  state,
  title,
  optional,
  optionalLabel,
  note,
  children,
}: {
  n: number;
  state: StepState;
  title: ReactNode;
  optional?: boolean;
  optionalLabel?: string;
  note?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <li className="rv-step" data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
      <span className="rv-step__n" aria-hidden="true">
        {state === 'done' ? <Tick /> : n}
      </span>
      <div className="rv-step__body">
        <h3>
          {title}
          {optional ? <span className="rv-step__opt">{optionalLabel}</span> : null}
        </h3>
        {children}
        {note ? <p className="rv-step__note">{note}</p> : null}
      </div>
    </li>
  );
}

/** Day and month only: a return is opened within weeks, the year adds nothing on the bench. */
function shortDate(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit' }).format(
    new Date(iso)
  );
}
