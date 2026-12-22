/**
 * Field Layout
 *
 * Pure rules for the personal column layout (#4557). A registry's columns are
 * broken into FIELDS - a column without parts is one field, each part of a
 * stacked column is one field (`<column>.<part>`) - and a layout says which
 * fields share a cell: `string[][]`, field ids per column, left to right.
 *
 * The registry's (or the active view's) grouping stays the SUGGESTED layout;
 * the operator may stack any field under another or give it a column of its
 * own. Every move returns a new layout and never mutates its input, so the
 * panel, the hook and the tests share one implementation.
 *
 * @module apps/web/src/features/saved-views/lib
 */
import type { ReactNode } from 'react';
import { partsOf } from './column-parts';
import type { ViewDefinition } from './saved-view.types';
import type { ColumnDef, ListRegistry, PartDef } from './view-registry.types';

/** Field ids per column, left to right. The locked first column is never part of it. */
export type FieldLayout = string[][];

export interface LayoutField<Row> {
  id: string;
  /** Name in the panel and in a header that has no short label. */
  label: string;
  /** Short header label; fields without one add no button to a stacked header. */
  headerLabel?: string;
  sort?: string;
  /** The registry column this field belongs to. */
  column: ColumnDef<Row>;
  /** Set for a field that is one part of a stacked column. */
  part?: PartDef<Row>;
  render: (row: Row) => ReactNode;
}

export const fieldId = (columnId: string, partId?: string): string => (partId ? `${columnId}.${partId}` : columnId);

/** Every field the registry declares, in registry order. */
export function layoutFields<Row>(registry: Pick<ListRegistry<Row>, 'columns'>): LayoutField<Row>[] {
  return registry.columns.flatMap((column): LayoutField<Row>[] =>
    column.parts
      ? column.parts.map((part) => ({
          id: fieldId(column.id, part.id),
          label: part.label,
          headerLabel: part.headerLabel,
          sort: part.sort,
          column,
          part,
          render: part.render,
        }))
      : [
          {
            id: column.id,
            label: column.label,
            headerLabel: typeof column.header === 'string' ? column.header : column.label,
            sort: column.sortKey,
            column,
            render: (row: Row) => column.render?.(row) ?? null,
          },
        ],
  );
}

/** A view's columns and fields read as a layout: one layout column per visible registry column. */
export function layoutFromDefinition<Row>(
  registry: Pick<ListRegistry<Row>, 'columns'>,
  definition: Pick<ViewDefinition, 'columns' | 'parts'>,
): FieldLayout {
  return definition.columns.flatMap((id) => {
    const column = registry.columns.find((candidate) => candidate.id === id);
    if (!column) return [];
    if (!column.parts) return [[id]];
    const ids = partsOf(column, definition).map((part) => fieldId(id, part.id));
    return ids.length > 0 ? [ids] : [];
  });
}

export const sameLayout = (a: FieldLayout, b: FieldLayout): boolean => JSON.stringify(a) === JSON.stringify(b);

const compact = (layout: FieldLayout): FieldLayout => layout.filter((column) => column.length > 0);
const without = (layout: FieldLayout, id: string): FieldLayout => layout.map((column) => column.filter((other) => other !== id));

/**
 * Reads an untrusted value (localStorage) as a layout of known fields. Unknown
 * and repeated ids are dropped. Returns `null` for anything that is not a
 * layout, or one that named fields but none of them still exist, so the caller
 * falls back to the suggested layout.
 */
export function sanitizeLayout(raw: unknown, knownIds: ReadonlySet<string>): FieldLayout | null {
  if (!Array.isArray(raw) || !raw.every((column) => Array.isArray(column))) return null;
  const seen = new Set<string>();
  let named = 0;
  const layout = (raw as unknown[][]).map((column) =>
    column.filter((id): id is string => {
      if (typeof id !== 'string') return false;
      named += 1;
      if (!knownIds.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    }),
  );
  const result = compact(layout);
  return result.length === 0 && named > 0 ? null : result;
}

/** Fields the list shows before anyone changes it: visible columns minus their default-hidden parts. */
export function defaultVisibleFieldIds<Row>(fields: readonly LayoutField<Row>[]): string[] {
  return fields.filter((field) => field.column.defaultVisible && !field.part?.defaultHidden).map((field) => field.id);
}

/**
 * Appends, each as a column of its own at the end, the default-visible fields
 * that did not exist when the layout was saved, so a field a registry gains
 * later still shows for someone with a stored layout. A field the person hid
 * was known at save time, so it stays hidden.
 */
export function appendNewFields(
  layout: FieldLayout,
  knownAtSave: ReadonlySet<string>,
  defaultVisibleIds: readonly string[],
): FieldLayout {
  const placed = new Set(layout.flat());
  const fresh = defaultVisibleIds.filter((id) => !knownAtSave.has(id) && !placed.has(id));
  return fresh.length === 0 ? layout : [...layout, ...fresh.map((id) => [id])];
}

/** Stacks a field in column `column`, before `beforeId` (or last when it is absent). */
export function moveFieldToColumn(layout: FieldLayout, id: string, column: number, beforeId: string | null = null): FieldLayout {
  if (column < 0 || column >= layout.length || id === beforeId) return layout;
  const next = without(layout, id);
  const target = next[column] ?? [];
  const index = beforeId ? target.indexOf(beforeId) : -1;
  target.splice(index < 0 ? target.length : index, 0, id);
  next[column] = target;
  return compact(next);
}

/** Gives a field a column of its own at `gap` (0 = before the first column, `length` = after the last). */
export function splitField(layout: FieldLayout, id: string, gap: number): FieldLayout {
  // Insert first, then drop the old spot, so `gap` means the gap the operator chose.
  const marker = '\u0000';
  const next = layout.map((column) => column.slice());
  next.splice(Math.max(0, Math.min(gap, next.length)), 0, [marker]);
  return compact(without(next, id).map((column) => column.map((other) => (other === marker ? id : other))));
}

/** "Under: <first field of the previous column>": stacks the field at the bottom of the column on its left. */
export function mergeUp(layout: FieldLayout, id: string): FieldLayout {
  const column = layout.findIndex((ids) => ids.includes(id));
  return column > 0 ? moveFieldToColumn(layout, id, column - 1) : layout;
}

/** Moves a whole column to `gap` (same meaning as in `splitField`). */
export function moveColumn(layout: FieldLayout, from: number, gap: number): FieldLayout {
  if (from < 0 || from >= layout.length || gap < 0 || gap > layout.length) return layout;
  const next = layout.slice();
  const [moved] = next.splice(from, 1);
  next.splice(gap > from ? gap - 1 : gap, 0, moved);
  return next;
}

export const hideField = (layout: FieldLayout, id: string): FieldLayout => compact(without(layout, id));
export const hideColumn = (layout: FieldLayout, column: number): FieldLayout => layout.filter((_, index) => index !== column);
/** A hidden field comes back as a column of its own at the end. */
export const showField = (layout: FieldLayout, id: string): FieldLayout =>
  layout.some((column) => column.includes(id)) ? layout : [...layout, [id]];

/** What a layout column renders as: the home column kept whole, or a free stack of fields. */
export type LayoutColumnShape<Row> =
  | { kind: 'whole'; column: ColumnDef<Row>; partIds: string[] }
  | { kind: 'free'; fields: LayoutField<Row>[]; labels: Array<{ id: string; label: string; sort?: string }>; fallbackLabel: string };

/**
 * How one layout column renders. A column whose fields all come from one
 * registry column, which no other layout column shares, is that registry
 * column unchanged (its header, width and hideBelow); anything else is a free
 * stack whose header is its fields' own labels.
 */
export function describeLayoutColumn<Row>(
  layout: FieldLayout,
  index: number,
  fieldsById: ReadonlyMap<string, LayoutField<Row>>,
): LayoutColumnShape<Row> | null {
  const fields = (layout[index] ?? []).flatMap((id) => fieldsById.get(id) ?? []);
  const first = fields[0];
  if (!first) return null;
  const home = first.column;
  const oneHome = fields.every((field) => field.column.id === home.id);
  const unshared = layout.every(
    (ids, other) => other === index || !ids.some((id) => fieldsById.get(id)?.column.id === home.id),
  );
  if (oneHome && unshared) {
    return { kind: 'whole', column: home, partIds: fields.flatMap((field) => (field.part ? [field.part.id] : [])) };
  }
  return {
    kind: 'free',
    fields,
    labels: fields.flatMap((field) => (field.headerLabel ? [{ id: field.id, label: field.headerLabel, sort: field.sort }] : [])),
    fallbackLabel: fields.map((field) => field.label).join(' · '),
  };
}
