/**
 * ColumnsPanel
 *
 * "Columns & sort": the trigger button and the side panel behind it (#4557).
 * The sort select sits on top; below it the table layout, where every field
 * (a column without parts, or one part of a stacked column) can be dropped on
 * a column to stack it there, or between columns to give it a column of its
 * own. Every drag has a button: "Beside", "Under: <field>", hide, show, and
 * left / right / hide on a column. After a button, focus stays on the moved
 * field (or column) and a polite live region says where it went, so a
 * keyboard user never has to tab back in from the top.
 *
 * Drop gaps are always laid out at their full height and only change colour
 * while a drag is armed, so nothing jumps under the pointer mid-drag.
 *
 * Presentational and controlled: it reports a new layout; the caller decides
 * whether it differs from the suggested one and stores it.
 *
 * @module apps/web/src/features/saved-views/components
 */
import { Fragment, useEffect, useRef, useState, type DragEvent, type HTMLAttributes, type ReactElement } from 'react';
import { interpolate } from '../../../shared/i18n/interpolate';
import { useMessages } from '../../../shared/i18n/use-messages';
import { usePlural } from '../../../shared/i18n/use-plural';
import { Button, Select, SidePanel } from '@openlinker/ui';
import {
  hideColumn,
  hideField,
  mergeUp,
  moveColumn,
  moveFieldToColumn,
  showField,
  splitField,
  type FieldLayout,
} from '../lib/field-layout';
import type { ViewSort } from '../lib/saved-view.types';
import type { LockedColumnDef, SortOption } from '../lib/view-registry.types';
import { ViewIcon } from './view-icons';

/** What the panel needs to know about a field: no renderers, so it stays row-agnostic. */
export interface ColumnsPanelField {
  id: string;
  label: string;
  sortable: boolean;
}

export interface ColumnsPanelProps {
  locked: Pick<LockedColumnDef<unknown>, 'label' | 'description'>;
  /** Every field the list offers, in registry order. */
  fields: ColumnsPanelField[];
  /** The layout on screen. */
  layout: FieldLayout;
  /** The layout matches the suggested one (no layout of the operator's own). */
  isSuggested: boolean;
  sort: ViewSort;
  sortOptions: SortOption[];
  /** Name shown for a sort that is not one of the options (e.g. chosen from a header). */
  sortFallbackLabel: string;
  /** The list keeps built-in views only: say that the choices are saved for this person. */
  showSavedForYouHint: boolean;
  onSortChange: (sort: ViewSort) => void;
  onLayoutChange: (layout: FieldLayout) => void;
  onRestore: () => void;
}

type Drag = { kind: 'field'; id: string } | { kind: 'column'; index: number };
/** What to focus once the new layout renders: a field's first control, or a column's arrow. */
type FocusTarget = { id: string; act?: 'left' | 'right' };
type DragSource = Pick<HTMLAttributes<HTMLElement>, 'draggable' | 'onDragStart' | 'onDragEnd'>;
type DropTarget = Pick<HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'>;

const cx = (...names: Array<string | false | null | undefined>): string => names.filter(Boolean).join(' ');

export function ColumnsPanel(props: ColumnsPanelProps): ReactElement {
  const copy = useMessages('saved-views').columnsPanel;
  const plural = usePlural();
  const [open, setOpen] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const focusAfter = useRef<FocusTarget | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const { layout, fields, onLayoutChange: change } = props;

  useEffect(() => {
    const target = focusAfter.current;
    const root = layoutRef.current;
    focusAfter.current = null;
    if (!target || !root) return;
    const enabled = (scope: Element | undefined, selector: string): HTMLElement | null =>
      scope?.querySelector<HTMLElement>(`${selector}:not(:disabled)`) ?? null;
    const byData = (attribute: 'columnKey' | 'fieldId'): HTMLElement | undefined =>
      Array.from(root.querySelectorAll<HTMLElement>(attribute === 'columnKey' ? '[data-column-key]' : '[data-field-id]')).find(
        (element) => element.dataset[attribute] === target.id,
      );
    const column = target.act ? byData('columnKey') : undefined;
    const element =
      enabled(column, `[data-act="${target.act ?? ''}"]`) ?? enabled(column, '[data-act]') ?? enabled(byData('fieldId'), 'button');
    element?.focus();
  }, [layout]);

  const labelOf = (id: string): string => fields.find((field) => field.id === id)?.label ?? id;
  const shown = new Set(layout.flat());
  const hidden = fields.filter((field) => !shown.has(field.id));
  const sortValue = `${props.sort.key}:${props.sort.dir}`;
  const knownSort = props.sortOptions.some((option) => `${option.key}:${option.dir}` === sortValue);

  const changeOpen = (next: boolean): void => {
    setOpen(next);
    // The panel is opened from a plain button, not a dialog trigger, so focus is handed back by hand.
    if (!next) requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const endDrag = (): void => {
    setDrag(null);
    setOver(null);
  };
  const dragProps = (value: Drag): DragSource => ({
    draggable: true,
    onDragStart: (event: DragEvent): void => {
      event.stopPropagation();
      event.dataTransfer.effectAllowed = 'move';
      // Firefox starts no drag without data; the payload itself is kept in state.
      event.dataTransfer.setData('text/plain', value.kind === 'field' ? value.id : String(value.index));
      setDrag(value);
    },
    onDragEnd: endDrag,
  });
  const dropProps = (key: string, accepts: (value: Drag) => boolean, onDrop: (value: Drag) => void): DropTarget => ({
    onDragOver: (event: DragEvent): void => {
      if (!drag || !accepts(drag)) return;
      event.preventDefault();
      event.stopPropagation();
      if (over !== key) setOver(key);
    },
    onDragLeave: (): void => setOver((current) => (current === key ? null : current)),
    onDrop: (event: DragEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      const value = drag;
      endDrag();
      if (value && accepts(value)) onDrop(value);
    },
  });
  const isField = (value: Drag): boolean => value.kind === 'field';

  /** A keyboard (button) move: apply it, keep focus on what moved, and say where it went. */
  const run = (next: FieldLayout, focus: FocusTarget, message: string): void => {
    focusAfter.current = focus;
    setAnnouncement(message);
    change(next);
  };
  const positionOf = (next: FieldLayout, id: string): number => next.findIndex((ids) => ids.includes(id)) + 2;
  const moveField = (next: FieldLayout, id: string): void =>
    run(next, { id }, interpolate(copy.announceMoved, { name: labelOf(id), position: positionOf(next, id) }));

  const gap = (index: number): ReactElement => (
    <div
      className={cx('sv-fl-gap', drag && 'sv-fl-gap--armed', over === `gap-${index}` && 'sv-fl-gap--over')}
      {...dropProps(
        `gap-${index}`,
        () => true,
        (value) => change(value.kind === 'field' ? splitField(layout, value.id, index) : moveColumn(layout, value.index, index)),
      )}
    >
      <span>{drag?.kind === 'column' ? copy.dropColumnHere : copy.dropOwnColumn}</span>
    </div>
  );

  return (
    <>
      <Button
        ref={triggerRef}
        tone="secondary"
        className="button--sm"
        style={{ height: '2rem' }}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <ViewIcon name="sliders" />
        {copy.trigger}
        {!props.isSuggested ? <span className="sv-fl-dot" role="img" aria-label={copy.ownTag} /> : null}
      </Button>
      <SidePanel
        open={open}
        onOpenChange={changeOpen}
        title={copy.title}
        description={copy.description}
        width={440}
        closeIcon
        closeLabel={copy.done}
        footer={
          <div className="sv-panel-foot">
            <Button tone="secondary" disabled={props.isSuggested} onClick={props.onRestore}>
              {copy.restoreSuggested}
            </Button>
            <Button onClick={() => changeOpen(false)}>{copy.done}</Button>
          </div>
        }
      >
        {/* A list with no sort offers none: an empty select would promise an ordering the list cannot give. */}
        {props.sortOptions.length > 0 ? (
          <div className="sv-panel-sec">
            <div className="sv-field">
              <label className="sv-field__label" htmlFor="sv-columns-sort">
                {copy.sort}
              </label>
              <Select
                id="sv-columns-sort"
                className="sv-select"
                value={knownSort ? sortValue : ''}
                onChange={(event) => {
                  const [key, dir] = event.target.value.split(':');
                  if (key) props.onSortChange({ key, dir: dir === 'asc' ? 'asc' : 'desc' });
                }}
              >
                {!knownSort ? <option value="">{props.sortFallbackLabel}</option> : null}
                {props.sortOptions.map((option) => (
                  <option key={`${option.key}:${option.dir}`} value={`${option.key}:${option.dir}`}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        ) : null}

        <div className="sv-panel-sec" ref={layoutRef}>
          <div className="sr-only" role="status" aria-live="polite">
            {announcement}
          </div>
          <div className="sv-fl-head">
            <span className="sv-field__label">{copy.layout}</span>
            <span className={cx('sv-fl-tag', !props.isSuggested && 'sv-fl-tag--own')}>
              {props.isSuggested ? copy.suggestedTag : copy.ownTag}
            </span>
          </div>
          <p className="sv-fl-hint">{copy.layoutHint}</p>

          <div className="sv-fl-col sv-fl-col--locked">
            <ViewIcon name="lock" size={13} />
            <span className="sv-fld">
              <b>{props.locked.label}</b>
              {props.locked.description ? <span>{props.locked.description}</span> : null}
            </span>
            <span className="sv-fl-muted">{copy.alwaysFirst}</span>
          </div>

          {gap(0)}
          {layout.map((column, ci) => {
            // The locked column is position 1, so the first free column is 2.
            const position = ci + 2;
            return (
              // Keyed by its first field, not its whole content, so a move does not remount the column (and drop focus).
              <Fragment key={column[0]}>
                <div
                  data-column-key={column[0]}
                  role="group"
                  aria-label={interpolate(copy.columnGroup, { position })}
                  className={cx(
                    'sv-fl-col',
                    drag?.kind === 'column' && drag.index === ci && 'sv-fl-col--dragging',
                    over === `col-${ci}` && 'sv-fl-col--over',
                  )}
                  {...dropProps(`col-${ci}`, isField, (value) => value.kind === 'field' && change(moveFieldToColumn(layout, value.id, ci)))}
                >
                  <div className="sv-fl-colhead">
                    <span className="sv-grip sv-fl-grip" {...dragProps({ kind: 'column', index: ci })} aria-hidden="true">
                      <ViewIcon name="grip" />
                    </span>
                    <span className="sv-fl-coltitle">
                      {column.length > 1 ? plural(column.length, copy.stackedFields) : copy.oneField}
                    </span>
                    <button
                      type="button"
                      className="sv-reset sv-icon-btn"
                      disabled={ci === 0}
                      aria-label={interpolate(copy.columnLeft, { position })}
                      title={copy.left}
                      data-act="left"
                      onClick={() =>
                        run(moveColumn(layout, ci, ci - 1), { id: column[0], act: 'left' }, interpolate(copy.announceColumnMoved, { position: position - 1 }))
                      }
                    >
                      <ViewIcon name="up" />
                    </button>
                    <button
                      type="button"
                      className="sv-reset sv-icon-btn"
                      disabled={ci === layout.length - 1}
                      aria-label={interpolate(copy.columnRight, { position })}
                      title={copy.right}
                      data-act="right"
                      onClick={() =>
                        run(moveColumn(layout, ci, ci + 2), { id: column[0], act: 'right' }, interpolate(copy.announceColumnMoved, { position: position + 1 }))
                      }
                    >
                      <ViewIcon name="down" />
                    </button>
                    <button
                      type="button"
                      className="sv-reset sv-icon-btn"
                      aria-label={interpolate(copy.hideColumn, { position })}
                      title={copy.hideColumnTitle}
                      onClick={() => run(hideColumn(layout, ci), { id: column[0] }, interpolate(copy.announceColumnHidden, { position }))}
                    >
                      <ViewIcon name="x" />
                    </button>
                  </div>
                  {column.map((id) => (
                    <div
                      key={id}
                      data-field-id={id}
                      className={cx(
                        'sv-fl-field',
                        drag?.kind === 'field' && drag.id === id && 'sv-fl-field--dragging',
                        over === `field-${id}` && 'sv-fl-field--over',
                      )}
                      {...dragProps({ kind: 'field', id })}
                      {...dropProps(
                        `field-${id}`,
                        (value) => value.kind === 'field' && value.id !== id,
                        (value) => value.kind === 'field' && change(moveFieldToColumn(layout, value.id, ci, id)),
                      )}
                    >
                      <span className="sv-grip sv-fl-grip" aria-hidden="true">
                        <ViewIcon name="grip" />
                      </span>
                      <span className="sv-fl-label">{labelOf(id)}</span>
                      {fields.find((field) => field.id === id)?.sortable ? (
                        <span className="sv-fl-muted" title={copy.sortableTitle}>
                          <ViewIcon name="sort" size={12} />
                        </span>
                      ) : null}
                      <span className="sv-fl-actions">
                        {column.length > 1 ? (
                          <button
                            type="button"
                            className="sv-reset sv-fl-act"
                            aria-label={interpolate(copy.besideLabel, { name: labelOf(id) })}
                            onClick={() => moveField(splitField(layout, id, ci + 1), id)}
                          >
                            {copy.beside}
                          </button>
                        ) : ci > 0 ? (
                          <button
                            type="button"
                            className="sv-reset sv-fl-act"
                            aria-label={interpolate(copy.underLabel, { name: labelOf(id), target: labelOf(layout[ci - 1][0]) })}
                            onClick={() => moveField(mergeUp(layout, id), id)}
                          >
                            {interpolate(copy.under, { name: labelOf(layout[ci - 1][0]) })}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="sv-reset sv-icon-btn"
                          aria-label={interpolate(copy.hideField, { name: labelOf(id) })}
                          title={copy.hideFieldTitle}
                          onClick={() => run(hideField(layout, id), { id }, interpolate(copy.announceHidden, { name: labelOf(id) }))}
                        >
                          <ViewIcon name="x" size={12} />
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
                {gap(ci + 1)}
              </Fragment>
            );
          })}

          {hidden.length > 0 ? (
            <>
              <div className="sv-field__label sv-field__label--hidden">{copy.hiddenFields}</div>
              {hidden.map((field) => (
                <div
                  key={field.id}
                  data-field-id={field.id}
                  className="sv-fl-field sv-fl-field--off"
                  {...dragProps({ kind: 'field', id: field.id })}
                >
                  <span className="sv-grip sv-fl-grip" aria-hidden="true">
                    <ViewIcon name="grip" />
                  </span>
                  <span className="sv-fl-label">{field.label}</span>
                  <span className="sv-fl-actions">
                    <button
                      type="button"
                      className="sv-reset sv-fl-act"
                      aria-label={interpolate(copy.showLabel, { name: field.label })}
                      onClick={() => moveField(showField(layout, field.id), field.id)}
                    >
                      {copy.show}
                    </button>
                  </span>
                </div>
              ))}
            </>
          ) : null}
        </div>
        {props.showSavedForYouHint ? (
          <div className="sv-panel-sec">
            <span className="sv-field__hint">{copy.noCustomViews}</span>
          </div>
        ) : null}
      </SidePanel>
    </>
  );
}
