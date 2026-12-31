/**
 * toDataTableColumns
 *
 * Adapter from a page's column registry plus a view onto the existing
 * `DataTable`: columns in the view's order, a stacked column rendering only its
 * visible fields, and a header built from those same fields so hiding a field
 * hides its sort button too. The table stays unaware of views.
 *
 * @module apps/web/src/features/saved-views/lib
 */
import { Fragment, type ReactNode } from 'react';
import { SortField, SortStack, StaticSortLabel } from '@openlinker/ui';
import type { DataTableColumn } from '@openlinker/ui';
import { partsOf } from './column-parts';
import { describeLayoutColumn, layoutFields, layoutFromDefinition, type FieldLayout } from './field-layout';
import type { ViewDefinition } from './saved-view.types';
import type { ColumnDef, ListRegistry, ViewHeaderContext } from './view-registry.types';

function sortField(context: ViewHeaderContext, key: string, label: string): ReactNode {
  const active = context.sort.key === key;
  return (
    <SortField
      key={key + label}
      label={label}
      active={active}
      dir={context.sort.dir}
      ariaLabel={context.sortLabel(label, active, context.sort.dir)}
      onClick={() => context.onSort(key)}
    />
  );
}

function columnSortKeys<Row>(column: ColumnDef<Row>, definition: Pick<ViewDefinition, 'parts'>): string[] {
  if (column.parts) {
    const own = partsOf(column, definition).flatMap((part) => (part.sort ? [part.sort] : []));
    const extra = (column.headerControls ?? []).flatMap((control) => (control.sort ? [control.sort] : []));
    return own.concat(extra);
  }
  return column.sortKey ? [column.sortKey] : [];
}

function columnHeader<Row>(
  column: ColumnDef<Row>,
  definition: Pick<ViewDefinition, 'parts'>,
  context: ViewHeaderContext,
): ReactNode {
  if (column.parts) {
    const labelled: Array<{ id: string; sort?: string; label: string }> = [
      ...partsOf(column, definition)
        .filter((part) => part.headerLabel)
        .map((part) => ({ id: part.id, sort: part.sort, label: part.headerLabel ?? part.label })),
      ...(column.headerControls ?? []),
    ];
    if (labelled.some((part) => part.sort)) {
      return (
        <SortStack end={column.align === 'right'}>
          {labelled.map((part) =>
            part.sort ? (
              sortField(context, part.sort, part.label)
            ) : (
              <StaticSortLabel key={part.id} label={part.label} />
            ),
          )}
        </SortStack>
      );
    }
    return column.header ?? column.label;
  }
  if (column.sortKey) {
    return sortField(context, column.sortKey, typeof column.header === 'string' ? column.header : column.label);
  }
  return column.header ?? column.label;
}

/**
 * Columns for a personal field layout (#4557). A layout column that is a whole
 * registry column renders exactly as `toDataTableColumns` always did; a free
 * stack gets its fields' own labels as the header (sortable ones as buttons)
 * and no width or hideBelow, so the table shares the space.
 */
export function toLayoutColumns<Row>(
  registry: ListRegistry<Row>,
  layout: FieldLayout,
  context: ViewHeaderContext,
): DataTableColumn<Row>[] {
  const ariaSort = (keys: string[]): 'ascending' | 'descending' | undefined =>
    keys.includes(context.sort.key) ? (context.sort.dir === 'asc' ? 'ascending' : 'descending') : undefined;
  const fieldsById = new Map(layoutFields(registry).map((field) => [field.id, field]));

  const locked = registry.locked;
  const result: DataTableColumn<Row>[] = [
    {
      id: locked.id,
      header: typeof locked.header === 'function' ? locked.header(context) : locked.header,
      cell: locked.render,
      width: locked.width,
      hideBelow: locked.hideBelow,
      lines: locked.lines,
      ariaSort: ariaSort(locked.sortKeys ?? []),
    },
  ];

  layout.forEach((ids, index) => {
    const shape = describeLayoutColumn(layout, index, fieldsById);
    if (!shape) return;
    if (shape.kind === 'whole') {
      const { column } = shape;
      const definition = { parts: column.parts ? { [column.id]: shape.partIds } : {} };
      result.push({
        id: column.id,
        header: columnHeader(column, definition, context),
        align: column.align,
        width: column.width,
        hideBelow: column.hideBelow,
        lines: column.lines,
        ariaSort: ariaSort(columnSortKeys(column, definition)),
        cell: (row: Row) => {
          if (!column.parts) return column.render?.(row) ?? null;
          const stack = partsOf(column, definition).map((part) => (
            <Fragment key={part.id}>{part.render(row)}</Fragment>
          ));
          return column.stackClass ? <div className={column.stackClass}>{stack}</div> : <>{stack}</>;
        },
      });
      return;
    }
    const { fields, labels } = shape;
    const right = fields.every((field) => field.column.align === 'right');
    result.push({
      id: `layout:${ids.join('+')}`,
      header:
        labels.length === 0 ? (
          shape.fallbackLabel
        ) : (
          <SortStack end={right}>
            {labels.map((label) =>
              label.sort ? sortField(context, label.sort, label.label) : <StaticSortLabel key={label.id} label={label.label} />,
            )}
          </SortStack>
        ),
      align: right ? 'right' : undefined,
      lines: fields.reduce((sum, field) => sum + (field.part ? 1 : (field.column.lines ?? 1)), 0),
      ariaSort: ariaSort(fields.flatMap((field) => (field.sort ? [field.sort] : []))),
      cell: (row: Row) => (
        <>
          {fields.map((field) => (
            <div key={field.id} className="sv-cellpart">
              {field.render(row)}
            </div>
          ))}
        </>
      ),
    });
  });
  return result;
}

/** Columns in a view's order: the view read as a layout, every column whole. */
export function toDataTableColumns<Row>(
  registry: ListRegistry<Row>,
  definition: Pick<ViewDefinition, 'columns' | 'parts'>,
  context: ViewHeaderContext,
): DataTableColumn<Row>[] {
  return toLayoutColumns(registry, layoutFromDefinition(registry, definition), context);
}
