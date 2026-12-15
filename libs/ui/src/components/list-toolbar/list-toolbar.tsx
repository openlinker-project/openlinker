/**
 * List Toolbar (#4557)
 *
 * The one row above every list table, in one fixed order: search, Filters,
 * Columns & sort, Views. The order is the component's job, not each page's,
 * so the controls sit in the same place on every list. It carries no result
 * count (the pagination under the table says "Showing X-Y of Z") and no sort
 * control of its own (sorting lives in the Columns & sort panel).
 *
 * The page header above it is `PageLayout`: title on the left, page actions
 * (New, Export, Refresh) on the right through its `actions` prop.
 *
 * Presentational: every slot is the caller's own control; an absent slot is
 * simply left out.
 *
 * @module libs/ui/src/components/list-toolbar
 */
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from 'react';

export interface ListToolbarProps extends Omit<ComponentPropsWithoutRef<'div'>, 'children'> {
  /** The list's search box (usually a `.list-search` input). */
  search?: ReactNode;
  /** The Filters toggle (`FilterToggleButton`). */
  filters?: ReactNode;
  /** The Columns & sort trigger. */
  columns?: ReactNode;
  /** The Views menu. */
  views?: ReactNode;
}

export const ListToolbar = forwardRef<HTMLDivElement, ListToolbarProps>(function ListToolbar(
  { search, filters, columns, views, className = '', ...props },
  ref,
) {
  return (
    <div ref={ref} className={['list-toolbar', className].filter(Boolean).join(' ')} {...props}>
      {search}
      {filters}
      {columns}
      {views}
    </div>
  );
});
