import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type OnChangeFn,
  type Row as TanStackRow,
  type SortingState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Fragment,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Key,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type UIEvent,
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMediaQuery } from '../../hooks/use-media-query';
import { useUiLabels, type UiLabelGroup } from '../../labels/ui-labels';
import { SortArrow } from '../sort-field/sort-field';
import { interpolate } from '../../labels/interpolate';

/** A cell's width in layout pixels, so it stays right under the text size zoom. */
function layoutWidth(el: HTMLElement): number {
  const rect = el.getBoundingClientRect().width;
  const zoom = rect / el.offsetWidth;
  return Number.isFinite(zoom) && zoom > 0 ? rect / zoom : rect;
}

export type DataTableHideBreakpoint = 480 | 768 | 1024 | 1280;

/** A controlled sort (`sort` + `manualSorting`), so a page can sort before it pages. */
export type DataTableSort = SortingState;

export interface DataTableColumn<Row> {
  align?: 'left' | 'right';
  cell: (row: Row) => ReactNode;
  header: ReactNode;
  hideBelow?: DataTableHideBreakpoint;
  id: string;
  /**
   * Used for client-side sorting. `null` / `undefined` are coerced to '' and
   * therefore sort to the top of an ascending sort — document this for callers
   * whose users may expect "nulls last".
   */
  accessor?: (row: Row) => string | number | boolean | null | undefined;
  sortable?: boolean;
  /**
   * `aria-sort` for a column that draws its own sort controls in `header` and
   * so is not `sortable` here (saved views, #4241). Ignored when `sortable`.
   */
  ariaSort?: 'ascending' | 'descending';
  /**
   * How many text lines this column's cell renders at its tallest (#2538).
   * Read only by `DataTableSkeleton`, so a two-line identity cell reserves its
   * real height and the table does not grow on load. Defaults to 1; declare it
   * on the column that SETS the row's height, not on every column.
   */
  lines?: number;
  /**
   * Fixed column width (any CSS length, e.g. `'22%'`), applied to the header
   * cell. Set it on every column together with a `table-layout: fixed` table
   * class so switching a filter or a page never resizes a column (#4026).
   */
  width?: string;
}

export interface DataTableCardView<Row> {
  meta?: (row: Row) => ReactNode;
  subtitle?: (row: Row) => ReactNode;
  title: (row: Row) => ReactNode;
  /**
   * Leading selection slot (e.g. a checkbox), rendered outside the card's
   * navigation Link so toggling it never navigates. Keeps multi-select usable
   * in the mobile card layout (#1620).
   */
  select?: (row: Row) => ReactNode;
  /**
   * Full field set for the card body — the mobile counterpart of the desktop
   * expandable detail panel. Rendered below the meta row so a card shows every
   * field without an expand step (#1620), unless `collapsibleDetail` is set.
   */
  detail?: (row: Row) => ReactNode;
  /**
   * Always-visible summary block rendered between the meta row and the detail
   * (#1713) — the handful of facts worth showing before expanding. Distinct
   * from `detail`, which carries the full long-form field set.
   */
  summary?: (row: Row) => ReactNode;
  /**
   * When true, `detail` is collapsed behind a "View full details" disclosure
   * (#1713) instead of always rendered — so the card leads with `title` /
   * `subtitle` / `meta` / `summary` and the long field set is opt-in. Defaults
   * to false: existing consumers keep the always-expanded card body.
   */
  collapsibleDetail?: boolean;
  /**
   * Per-row action controls, rendered as a card footer OUTSIDE the card's
   * navigation Link and below the detail (#2629 review).
   *
   * The card view renders solely from this contract — there is no `columns`
   * fallback — so a row action that lives only in an actions COLUMN simply does
   * not exist below the mobile breakpoint. `summary` is the wrong home for it:
   * that slot is always-visible *facts*, and a remediation control is not a
   * fact. Rendered last so a tap target never sits between the card's identity
   * and its detail.
   */
  actions?: (row: Row) => ReactNode;
  /**
   * Stable test hook for the card list root, the mobile counterpart of
   * `tableTestId` (#3568). Opt-in.
   */
  listTestId?: string;
  /**
   * Per-card attribute hook, the mobile counterpart of `rowAttributes`
   * (#3568), spread onto the card's `<li>`. `className` and `onClick` are
   * owned by the primitive and are not applied.
   */
  attributes?: (row: Row) => Record<string, string>;
}

/**
 * Per-row expandable detail (#1620). When provided, the desktop table renders a
 * leading toggle column; clicking a row (or its toggle) reveals `renderDetail`
 * in an accordion panel beneath the row instead of navigating. Interactive
 * elements inside the row (links, buttons, checkboxes) still short-circuit the
 * toggle. Expandable takes precedence over `rowHref` for the row-level click.
 *
 * **Not supported together with `virtualize`.** The virtualizer forces every
 * row to a fixed `estimateRowHeight`, which a variable-height detail panel
 * would break. Rather than silently rendering a toggle that does nothing,
 * `DataTable` disables virtualization (falls back to rendering every row) for
 * as long as `expandable` is set, and logs a dev-only console warning so a
 * future caller who reaches for both on the same table notices immediately
 * instead of shipping a table whose expand affordance quietly does nothing.
 * If a future table genuinely needs both at once, teach the virtualizer to
 * measure dynamic row heights (e.g. `virtualizer.measureElement`) rather than
 * re-enabling this combination as-is.
 */
export interface DataTableExpandable<Row> {
  renderDetail: (row: Row) => ReactNode;
  /** aria-label for the per-row toggle button. */
  toggleLabel?: (row: Row, expanded: boolean) => string;
}

interface DataTableProps<Row> {
  /** Overrides for single labels on this instance; the rest come from UiLabelsProvider. */
  labels?: Partial<UiLabelGroup<'dataTable'>>;
  caption?: ReactNode;
  cardView?: DataTableCardView<Row>;
  className?: string;
  columns: DataTableColumn<Row>[];
  /** Fixed scroll-container height when virtualize is enabled. Default 560. */
  containerHeight?: number;
  emptyState?: ReactNode;
  /** Per-row expandable detail panel (desktop accordion). See {@link DataTableExpandable}. */
  expandable?: DataTableExpandable<Row>;
  /**
   * Slot rendered as a bottom rail on the table — a bulk action bar is the
   * canonical use. The rail is `position: fixed`, positioned imperatively and
   * clamped to the table's box: it pins to the bottom of the viewport whenever
   * any part of the table is on screen, and rests at the table's end (above
   * whatever follows, e.g. pagination) once you scroll there — never below the
   * table, never above its top. `fixed` (not `sticky`) because an ancestor's
   * `overflow` would otherwise capture the sticky context. Typically a
   * self-hiding bar (e.g. `BulkActionBar`, which goes `aria-hidden` + fades out
   * at count 0) so the rail is inert when idle. While the footer is shown the
   * wrap reserves the rail's height below the table, so the resting bar never
   * covers the last row.
   */
  footer?: ReactNode;
  /** Per-row height estimate used by the virtualizer. Default 36. */
  estimateRowHeight?: number;
  /**
   * Server-controlled sorting (#944). When true, the table does not reorder
   * rows itself — it renders `rows` as-given and only tracks the active sort
   * column/direction for the header affordance, firing `onSortChange` on click.
   * Use when the backend already applied the sort (e.g. a paginated list where
   * client sort would only reorder the visible page). Default false (client
   * sort, unchanged for existing consumers).
   */
  manualSorting?: boolean;
  onSortChange?: OnChangeFn<SortingState>;
  rowHref?: (row: Row) => string;
  /**
   * Row activation without navigation (#4026): a click on the row (desktop)
   * or the card (mobile) that does not land on a control. Wins over
   * `expandable` and `rowHref` for the row-level click.
   */
  onRowClick?: (row: Row) => void;
  /**
   * Per-row class hook (#3237). The result is APPENDED to the primitive's own
   * computed `data-table__row …` class list, never replacing it — a caller
   * cannot accidentally drop the expandable/linked/expanded state classes the
   * primitive relies on for its own styling and behaviour. Desktop `<tr>`
   * only; the mobile card view has no per-row class hook (`DataTableCardView`
   * renders solely from its own slots — see that type's own docblock).
   */
  rowClassName?: (row: Row) => string | undefined;
  /**
   * Per-row attribute hook (#3237), spread onto the `<tr>` — e.g. `id`,
   * `data-testid`, `data-state`, for a caller that needs a stable per-row DOM
   * handle (an E2E spec, a `data-state` binding). `key`, `className`,
   * `onClick` and `style` are reserved: the primitive owns all four (identity,
   * its own computed classes, row navigation/expand, and virtualized row
   * height) and a caller supplying one would silently override behaviour the
   * primitive depends on, so those keys are dropped rather than applied (a
   * dev-only `console.warn` fires when one is, review follow-up #3327).
   *
   * `tabIndex` is deliberately NOT reserved: on a table that also sets
   * `rowHref`, keyboard reachability lives on the in-cell navigation `<a>`,
   * not the `<tr>` itself, so a caller may pass `tabIndex` through without
   * disturbing anything the primitive owns.
   */
  rowAttributes?: (row: Row) => Record<string, string>;
  /**
   * How the first cell's navigation `<a>` participates in layout.
   *
   * `'inline'` (default) is right for the common case — the link wraps plain
   * text, so its own inline metrics match the row's height and the
   * `:focus-visible` box-shadow ring encloses it.
   *
   * `'block'` is required when the first cell renders a **tall composite**
   * (thumbnail + a name line + a meta line, e.g. the listings identity cell).
   * An inline anchor's line box takes its height from its own inline metrics,
   * not from a block child, so the focus ring painted around a shrunken box
   * crossing the row's vertical middle instead of enclosing it (#2023). This
   * makes the anchor a full-width `inline-flex` box so the ring is one
   * correctly-sized fragment.
   */
  rowLinkDisplay?: 'inline' | 'block';
  rowKey: (row: Row) => Key;
  rows: Row[];
  /**
   * Stable test hook for the `<table>` element (#3196). Opt-in: a table without
   * one renders exactly as before.
   *
   * It sits on the table rather than on the surrounding container because that
   * is what the sales-document mockups declare (`invoices-table`), and because
   * a hook on a wrapper would still be present when the mobile card view has
   * replaced the table entirely — asserting the presence of something that is
   * not rendered.
   */
  tableTestId?: string;
  /**
   * Stable test hook per rendered `<tr>` (#3196). Returning `undefined` for a
   * row emits no attribute, so a partial mapping is expressible rather than
   * forced to invent a hook for every row.
   *
   * Desktop table rows only — the card view is a different DOM and carries no
   * equivalent, which a spec must not read as "the row is missing".
   */
  rowTestId?: (row: Row) => string | undefined;
  sort?: SortingState;
  /**
   * Freeze the leading N data columns to the left edge while the rest of the
   * row scrolls horizontally underneath them (desktop table layout only — the
   * mobile card view ignores it). Counts entries in `columns`; the auto
   * expander column, when `expandable` is set, is frozen alongside them as part
   * of the identity cluster. `0` (default) keeps every column scrolling.
   *
   * The freeze boundary is inert until content is actually hidden beneath it:
   * once the container is scrolled right, the last frozen column gains an
   * accent hairline + a shadow cast rightward, so the affordance appears
   * exactly when it carries meaning.
   *
   * **Works with `virtualize`.** The scroll handler that toggles the boundary
   * is wired to the virtual scroller as well as the plain container, and the
   * frozen cells use CSS `position: sticky` inside whichever scroll box is
   * active — so freezing behaves identically in virtualized and non-virtualized
   * tables. (It does not combine with the mobile card view, which ignores it.)
   */
  stickyLeftColumns?: number;
  /**
   * Freeze the trailing N data columns to the right edge (#4026), the mirror
   * of `stickyLeftColumns`: a row action column stays reachable while the
   * middle columns scroll. Desktop table only; the card view ignores it. Its
   * boundary appears only while content is hidden beneath it.
   */
  stickyRightColumns?: number;
  /**
   * When true, the table body renders only rows visible inside a fixed-height
   * scroll container. Use for lists that commonly exceed ~200 rows.
   *
   * Rows are forced to `estimateRowHeight` pixels — content taller than that
   * clips. Only enable on surfaces whose row content you control.
   */
  virtualize?: boolean;
}

const INTERACTIVE_SELECTOR = 'a, button, input, select, textarea, details, summary, [role="button"]';

/**
 * Keys `rowAttributes` may not override — see the prop's own docblock.
 *
 * `key` is genuinely load-bearing here, not defensive documentation: it is
 * stripped from the plain object `rowAttributes(row)` returns BEFORE that
 * object is spread onto the `<tr>` (`{...extraRowAttributes}`), and if it
 * were left in, a caller-supplied `key` would silently win over the row's
 * own `key={key}` for React reconciliation — React only warns ("A props
 * object containing a 'key' prop is being spread into JSX") and currently
 * still HONOURS the spread value. Verified empirically against this
 * project's React 19: an object literal `{key: 'x', ...}` spread after a
 * literal `key={perRenderValue}` attribute wins reconciliation identity, so
 * an un-sanitized `key` would desync the row's own identity across
 * re-renders (stale state, lost animations, or a silently wrong row being
 * reused) rather than merely failing to reach the DOM as a rendered
 * attribute — `key` never renders as a DOM attribute either way, which is
 * why this hazard is invisible in a DOM-only assertion.
 */
const RESERVED_ROW_ATTRIBUTE_KEYS = new Set(['key', 'className', 'onClick', 'style']);

function sanitizeRowAttributes(attrs: Record<string, string> | undefined): Record<string, string> {
  if (!attrs) return {};
  const result: Record<string, string> = {};
  for (const [attrKey, value] of Object.entries(attrs)) {
    if (RESERVED_ROW_ATTRIBUTE_KEYS.has(attrKey)) {
      if (import.meta.env.DEV) {
        // eslint-disable-next-line no-console -- dev-only guard, see RESERVED_ROW_ATTRIBUTE_KEYS JSDoc
        console.warn(
          `[DataTable] rowAttributes() returned reserved key "${attrKey}" - it was dropped, ` +
            'not applied. The primitive owns key/className/onClick/style; see ' +
            'RESERVED_ROW_ATTRIBUTE_KEYS in data-table.tsx.',
        );
      }
      continue;
    }
    result[attrKey] = value;
  }
  return result;
}

function shouldIgnoreRowClick(event: MouseEvent): boolean {
  if (event.defaultPrevented) return true;
  if (event.button !== 0) return true;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return true;
  const target = event.target as Element | null;
  if (target?.closest(INTERACTIVE_SELECTOR)) return true;
  return false;
}

export function DataTable<Row>({
  caption,
  cardView,
  className = '',
  columns,
  containerHeight = 560,
  emptyState,
  expandable,
  footer,
  estimateRowHeight = 36,
  manualSorting = false,
  onSortChange,
  labels,
  onRowClick,
  rowHref,
  rowAttributes,
  rowClassName,
  rowLinkDisplay = 'inline',
  rowKey,
  rows,
  tableTestId,
  rowTestId,
  sort,
  stickyLeftColumns = 0,
  stickyRightColumns = 0,
  virtualize = false,
}: DataTableProps<Row>): ReactElement {
  const copy = useUiLabels('dataTable', labels);
  const navigate = useNavigate();
  const scrollRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // Base for the per-row expandable-detail panel ids, so the desktop toggle can
  // point `aria-controls` at the panel it opens (the mobile card path already
  // did). Suffixed per row below — one base id is unique per DataTable instance.
  const detailIdBase = useId();
  const defs = useMemo(() => buildColumnDefs(columns), [columns]);
  const columnById = useMemo(() => {
    const map = new Map<string, DataTableColumn<Row>>();
    for (const column of columns) map.set(column.id, column);
    return map;
  }, [columns]);

  const [internalSort, setInternalSort] = useState<SortingState>([]);
  const effectiveSort = sort ?? internalSort;
  const effectiveOnSortChange = onSortChange ?? setInternalSort;
  const isMobile = useMediaQuery('(max-width: 767.98px)');
  const renderCards = Boolean(cardView) && isMobile;

  // Expansion state (#1620) — keyed by `rowKey`, so it survives re-sorts and
  // page-data churn as long as the same row stays present.
  const [expandedKeys, setExpandedKeys] = useState<Set<Key>>(new Set());
  const toggleExpanded = useCallback((key: Key): void => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  // Leading toggle column widens the desktop body/header/padding colSpans.
  const columnCount = columns.length + (expandable ? 1 : 0);

  // ── Horizontal sticky (frozen) leading columns ──────────────────────────
  // The expander cell (when present) leads the identity cluster, so it freezes
  // together with the first `stickyLeftColumns` data columns. Left offsets are
  // measured from the header row because column widths are content-driven.
  const leadCellCount = expandable ? 1 : 0;
  const stickyCount = Math.min(Math.max(stickyLeftColumns, 0), columns.length);
  const stickyLeftActive = stickyCount > 0 && !renderCards;
  const frozenCellCount = stickyLeftActive ? leadCellCount + stickyCount : 0;
  const rightCount = Math.min(Math.max(stickyRightColumns, 0), columns.length - stickyCount);
  const stickyRightActive = rightCount > 0 && !renderCards;
  const frozenRightCount = stickyRightActive ? rightCount : 0;
  const stickyActive = stickyLeftActive || stickyRightActive;
  const [stickyOffsets, setStickyOffsets] = useState<number[]>([]);
  const [stickyRightOffsets, setStickyRightOffsets] = useState<number[]>([]);
  const [stickyScrolled, setStickyScrolled] = useState(false);
  const [stickyRightHidden, setStickyRightHidden] = useState(false);

  useLayoutEffect(() => {
    if (!stickyActive) {
      setStickyOffsets((prev) => (prev.length === 0 ? prev : []));
      setStickyRightOffsets((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const tableEl = tableRef.current;
    if (!tableEl) return;
    const measure = (): void => {
      const headRow = tableEl.querySelector('thead tr');
      if (!headRow) return;
      const cells = Array.from(headRow.children) as HTMLElement[];
      const offsets: number[] = [];
      let acc = 0;
      for (let i = 0; i < frozenCellCount && i < cells.length; i += 1) {
        offsets.push(acc);
        acc += layoutWidth(cells[i]);
      }
      setStickyOffsets((prev) =>
        prev.length === offsets.length && prev.every((v, i) => v === offsets[i]) ? prev : offsets,
      );
      // Right offsets, indexed from the row's end: the last cell sits at 0.
      const right: number[] = [];
      let accRight = 0;
      for (let i = 0; i < frozenRightCount && i < cells.length; i += 1) {
        right.push(accRight);
        accRight += layoutWidth(cells[cells.length - 1 - i]);
      }
      setStickyRightOffsets((prev) =>
        prev.length === right.length && prev.every((v, i) => v === right[i]) ? prev : right,
      );
      const container = tableEl.parentElement;
      if (container) {
        const hidden =
          frozenRightCount > 0 &&
          container.scrollLeft + container.clientWidth < container.scrollWidth - 1;
        setStickyRightHidden((prev) => (prev === hidden ? prev : hidden));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(tableEl);
    return () => {
      observer.disconnect();
    };
  }, [stickyActive, frozenCellCount, frozenRightCount, columns, rows]);

  const handleStickyScroll = useCallback(
    (event: UIEvent<HTMLDivElement>): void => {
      if (!stickyActive) return;
      const el = event.currentTarget;
      const next = el.scrollLeft > 0;
      setStickyScrolled((prev) => (prev === next ? prev : next));
      const hidden = frozenRightCount > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setStickyRightHidden((prev) => (prev === hidden ? prev : hidden));
    },
    [stickyActive, frozenRightCount],
  );

  // `cellIndex` is the cell's position in the rendered row, counting the
  // leading expander cell (when present) as index 0.
  const stickyCellProps = useCallback(
    (cellIndex: number): { className: string; style?: CSSProperties } => {
      const fromEnd = columnCount - 1 - cellIndex;
      if (fromEnd < frozenRightCount) {
        const isFirstRight = fromEnd === frozenRightCount - 1;
        return {
          className: isFirstRight
            ? 'data-table__sticky-col data-table__sticky-col--right data-table__sticky-col--first-right'
            : 'data-table__sticky-col data-table__sticky-col--right',
          style: { right: stickyRightOffsets[fromEnd] ?? 0 },
        };
      }
      if (!stickyLeftActive || cellIndex >= frozenCellCount) return { className: '' };
      const isLast = cellIndex === frozenCellCount - 1;
      return {
        className: isLast
          ? 'data-table__sticky-col data-table__sticky-col--last'
          : 'data-table__sticky-col',
        style: { left: stickyOffsets[cellIndex] ?? 0 },
      };
    },
    [
      stickyLeftActive,
      frozenCellCount,
      stickyOffsets,
      frozenRightCount,
      stickyRightOffsets,
      columnCount,
    ],
  );

  const table = useReactTable<Row>({
    data: rows,
    columns: defs,
    state: { sorting: effectiveSort },
    onSortingChange: effectiveOnSortChange,
    manualSorting,
    getCoreRowModel: getCoreRowModel(),
    // Skip the client sorted-row model in server-sort mode so the table renders
    // `rows` in the order the backend returned them (#944).
    ...(manualSorting ? {} : { getSortedRowModel: getSortedRowModel() }),
  });

  if (import.meta.env.DEV && expandable && virtualize) {
    // eslint-disable-next-line no-console -- dev-only guard, see DataTableExpandable JSDoc
    console.warn(
      '[DataTable] `expandable` and `virtualize` were both provided; `virtualize` is ' +
        'ignored while `expandable` is set (a variable-height detail row cannot live ' +
        'inside a fixed-height virtualized row). See the DataTableExpandable JSDoc in ' +
        'data-table.tsx.',
    );
  }

  const tableRows = table.getRowModel().rows;
  const isEmpty = tableRows.length === 0;
  // `expandable` wins over `virtualize` — see the DataTableExpandable JSDoc.
  const virtualizeActive = virtualize && !renderCards && !isEmpty && !expandable;
  const containerClasses = [
    'data-table__container',
    cardView ? 'data-table__container--with-cards' : '',
    virtualizeActive ? 'data-table__container--virtual' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  // Footer rail = a popover-style bar fixed to the viewport, clamped to the
  // table's box. `position: sticky` can't be used because an ancestor
  // (.shell-content, overflow-x: hidden) captures the sticky context and never
  // scrolls. Instead the bar is `position: fixed` and positioned imperatively:
  // anchored to the bottom of the viewport, then clamped so it never leaves the
  // table's top/bottom edges, and matched to the table's left/width. Updated on
  // scroll/resize by mutating style directly (no React re-render → smooth).
  const hasFooter = footer != null;
  useLayoutEffect(() => {
    if (!hasFooter) return;
    const wrap = wrapRef.current;
    const rail = railRef.current;
    if (!wrap || !rail) return;

    const GAP = 12; // rest distance from the viewport bottom edge
    const update = (): void => {
      // The rail rests at the wrap's bottom edge, so without this reserve it
      // covers the last row of a short list (1280x720, #4570). The CSS applies
      // it only while the footer is not self-hidden.
      wrap.style.setProperty('--data-table-footer-rail-reserve', `${rail.offsetHeight + GAP}px`);
      const box = wrap.getBoundingClientRect();
      // No layout yet (or a non-rendering environment like jsdom, where every
      // rect is 0) — leave the rail as-is (visible, unpositioned) so it stays in
      // the accessibility tree; don't mistake "not measured" for "off-screen".
      if (box.width === 0 && box.height === 0) return;
      // Hide while the table is genuinely scrolled entirely off-screen.
      if (box.bottom <= 0 || box.top >= window.innerHeight) {
        rail.style.visibility = 'hidden';
        return;
      }
      rail.style.visibility = 'visible';
      // Rects are screen pixels; the rail is styled inside the zoomed subtree.
      const zoom = box.width / wrap.offsetWidth || 1;
      const barHeight = rail.offsetHeight;
      const bottomAnchored = window.innerHeight / zoom - barHeight - GAP;
      // Clamp between the table's top edge and bottom edge.
      const top = Math.min(Math.max(bottomAnchored, box.top / zoom), box.bottom / zoom - barHeight);
      rail.style.top = `${Math.round(top)}px`;
      rail.style.left = `${Math.round(box.left / zoom)}px`;
      rail.style.width = `${Math.round(box.width / zoom)}px`;
    };

    update();
    // Capture phase so scrolls in any scroll container (incl. .shell-content) fire.
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    const observer = new ResizeObserver(update);
    observer.observe(wrap);
    observer.observe(rail);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
      observer.disconnect();
    };
  }, [hasFooter, rows.length]);

  // Publish the scroll container's visible width so an expanded accordion detail
  // can pin itself to the viewport (sticky-left, that width) instead of stretching
  // to the full — often horizontally-scrolled — table width. Keeps the drawer
  // fully readable and out from under the frozen columns.
  const hasExpandable = expandable != null;
  useLayoutEffect(() => {
    if (!hasExpandable || renderCards) return;
    const container = containerRef.current;
    if (!container) return;
    const publish = (): void => {
      container.style.setProperty('--dt-visible-width', `${container.clientWidth}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(container);
    return () => {
      observer.disconnect();
    };
  }, [hasExpandable, renderCards, rows.length]);

  const emptyNode = emptyState ?? (
    <div className="empty-state">
      <h2>{copy.emptyTitle}</h2>
      <p>{copy.emptyMessage}</p>
    </div>
  );

  const makeRowClickHandler = useCallback(
    (href: string) =>
      (event: MouseEvent<HTMLTableRowElement | HTMLLIElement>): void => {
        if (shouldIgnoreRowClick(event)) return;
        void navigate(href);
      },
    [navigate],
  );

  const makeRowActivateHandler = useCallback(
    (row: Row) =>
      (event: MouseEvent<HTMLTableRowElement | HTMLLIElement>): void => {
        if (shouldIgnoreRowClick(event)) return;
        onRowClick?.(row);
      },
    [onRowClick],
  );

  const makeRowExpandHandler = useCallback(
    (key: Key) =>
      (event: MouseEvent<HTMLTableRowElement>): void => {
        if (shouldIgnoreRowClick(event)) return;
        toggleExpanded(key);
      },
    [toggleExpanded],
  );

  const virtualizer = useVirtualizer({
    count: virtualizeActive ? tableRows.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimateRowHeight,
    overscan: 8,
  });

  const renderBodyRow = (
    tanstackRow: TanStackRow<Row>,
    style?: CSSProperties,
    withDetail = true,
  ): ReactElement => {
    const row = tanstackRow.original;
    const key = rowKey(row);
    const href = rowHref?.(row);
    // Expandable takes precedence over rowHref for the row-level click.
    const expanded = expandable ? expandedKeys.has(key) : false;
    // Auto-link the first cell only in pure-navigation mode (no expand toggle).
    const linkifyFirstCell = Boolean(href) && !expandable;
    const detailId = `${detailIdBase}-${String(key)}`;
    const rowClasses = [
      'data-table__row',
      onRowClick
        ? 'data-table__row--activatable'
        : expandable
          ? 'data-table__row--expandable'
          : href
            ? 'data-table__row--linked'
            : '',
      expanded ? 'data-table__row--expanded' : '',
      rowClassName?.(row) ?? '',
    ]
      .filter(Boolean)
      .join(' ');
    const onClick = onRowClick
      ? makeRowActivateHandler(row)
      : expandable
        ? makeRowExpandHandler(key)
        : href
          ? makeRowClickHandler(href)
          : undefined;
    const extraRowAttributes = sanitizeRowAttributes(rowAttributes?.(row));

    const bodyRow = (
      <tr
        key={key}
        data-testid={rowTestId?.(row)}
        className={rowClasses}
        onClick={onClick}
        style={style}
        {...extraRowAttributes}
      >
        {expandable ? (
          <td
            className={['data-table__expand-cell', stickyCellProps(0).className]
              .filter(Boolean)
              .join(' ')}
            style={stickyCellProps(0).style}
          >
            <button
              type="button"
              className="data-table__expand-toggle"
              aria-expanded={expanded}
              aria-controls={detailId}
              aria-label={
                expandable.toggleLabel?.(row, expanded) ??
                (expanded ? copy.collapseRow : copy.expandRow)
              }
              onClick={(event) => {
                event.stopPropagation();
                toggleExpanded(key);
              }}
            >
              <span className="data-table__expand-icon" aria-hidden="true">
                {expanded ? '▾' : '▸'}
              </span>
            </button>
          </td>
        ) : null}
        {columns.map((column, index) => {
          const sticky = stickyCellProps(leadCellCount + index);
          const cellClasses = [
            column.align ? `data-table__cell--${column.align}` : '',
            column.hideBelow ? `data-table__cell--hide-below-${column.hideBelow}` : '',
            sticky.className,
          ]
            .filter(Boolean)
            .join(' ');

          const content =
            linkifyFirstCell && href && index === 0 ? (
              <Link
                to={href}
                className={
                  rowLinkDisplay === 'block'
                    ? 'data-table__row-link data-table__row-link--block'
                    : 'data-table__row-link'
                }
              >
                {column.cell(row)}
              </Link>
            ) : (
              column.cell(row)
            );

          return (
            <td key={column.id} className={cellClasses || undefined} style={sticky.style}>
              {content}
            </td>
          );
        })}
      </tr>
    );

    if (!expandable || !withDetail) return bodyRow;

    return (
      <Fragment key={key}>
        {bodyRow}
        {expanded ? (
          <tr className="data-table__detail-row">
            <td className="data-table__detail-cell" colSpan={columnCount}>
              <div id={detailId} className="data-table__detail">
                {expandable.renderDetail(row)}
              </div>
            </td>
          </tr>
        ) : null}
      </Fragment>
    );
  };

  const renderTable = (): ReactElement => {
    const expanderSticky = stickyCellProps(0);
    return (
    <table
      ref={tableRef}
      data-testid={tableTestId}
      className={[
        'data-table',
        stickyScrolled ? 'data-table--sticky-scrolled' : '',
        stickyRightHidden ? 'data-table--sticky-right-hidden' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {caption ? <caption className="sr-only">{caption}</caption> : null}
      <thead>
        {table.getHeaderGroups().map((headerGroup) => (
          <tr key={headerGroup.id}>
            {expandable ? (
              <th
                scope="col"
                className={['data-table__expand-cell', expanderSticky.className]
                  .filter(Boolean)
                  .join(' ')}
                style={expanderSticky.style}
              >
                <span className="sr-only">{copy.expandRowShort}</span>
              </th>
            ) : null}
            {headerGroup.headers.map((header, headerIndex) => {
              const column = columnById.get(header.column.id);
              const canSort = column?.sortable ?? false;
              const sortDir = header.column.getIsSorted();
              const sticky = stickyCellProps(leadCellCount + headerIndex);
              const classes = [
                column?.align ? `data-table__cell--${column.align}` : '',
                column?.hideBelow ? `data-table__cell--hide-below-${column.hideBelow}` : '',
                canSort ? 'data-table__header--sortable' : '',
                sticky.className,
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <th
                  key={header.id}
                  scope="col"
                  className={classes || undefined}
                  style={column?.width ? { ...sticky.style, width: column.width } : sticky.style}
                  aria-sort={
                    canSort
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : sortDir === 'desc'
                          ? 'descending'
                          : 'none'
                      : column?.ariaSort
                  }
                >
                  {canSort ? (
                    <button
                      type="button"
                      className="data-table__header-button"
                      onClick={header.column.getToggleSortingHandler()}
                    >
                      {flexRender(header.column.columnDef.header, header.getContext())}
                      <SortArrow active={sortDir !== false} dir={sortDir === 'desc' ? 'desc' : 'asc'} />
                    </button>
                  ) : (
                    flexRender(header.column.columnDef.header, header.getContext())
                  )}
                </th>
              );
            })}
          </tr>
        ))}
      </thead>
      <tbody>
        {isEmpty ? (
          <tr className="data-table__empty-row">
            <td className="data-table__empty-cell" colSpan={columnCount}>
              {emptyNode}
            </td>
          </tr>
        ) : virtualizeActive ? (
          renderVirtualRows()
        ) : (
          tableRows.map((tanstackRow) => renderBodyRow(tanstackRow))
        )}
      </tbody>
    </table>
    );
  };

  function renderVirtualRows(): ReactElement[] {
    const virtualItems = virtualizer.getVirtualItems();
    const totalSize = virtualizer.getTotalSize();
    const paddingTop = virtualItems[0]?.start ?? 0;
    const paddingBottom =
      virtualItems.length > 0 ? totalSize - (virtualItems[virtualItems.length - 1]?.end ?? 0) : 0;

    const rows: ReactElement[] = [];
    if (paddingTop > 0) {
      rows.push(
        <tr key="__padding_top" aria-hidden="true" style={{ height: paddingTop }}>
          <td colSpan={columnCount} />
        </tr>,
      );
    }
    for (const virtualItem of virtualItems) {
      const tanstackRow = tableRows[virtualItem.index];
      // This path only runs when `expandable` is absent (virtualizeActive is
      // forced false while `expandable` is set — see the DataTableExpandable
      // JSDoc), so `withDetail=false` here is defensive, not load-bearing.
      rows.push(renderBodyRow(tanstackRow, { height: virtualItem.size }, false));
    }
    if (paddingBottom > 0) {
      rows.push(
        <tr key="__padding_bottom" aria-hidden="true" style={{ height: paddingBottom }}>
          <td colSpan={columnCount} />
        </tr>,
      );
    }
    return rows;
  }

  const plainScrollable = !renderCards && !virtualizeActive;

  const scrollRegion = (
    <div
      ref={containerRef}
      className={containerClasses}
      onScroll={stickyActive ? handleStickyScroll : undefined}
      tabIndex={plainScrollable ? 0 : undefined}
      role={plainScrollable ? 'region' : undefined}
      aria-label={
        plainScrollable
          ? typeof caption === 'string'
            ? interpolate(copy.scrollableNamed, { caption })
            : copy.scrollable
          : undefined
      }
    >
      {!renderCards ? (
        virtualizeActive ? (
          <div
            ref={scrollRef}
            className="data-table__virtual-scroller"
            onScroll={stickyActive ? handleStickyScroll : undefined}
            style={{ height: containerHeight }}
            tabIndex={0}
            role="region"
            aria-label={
              typeof caption === 'string'
                ? interpolate(copy.scrollableNamed, { caption })
                : copy.scrollable
            }
          >
            {renderTable()}
          </div>
        ) : (
          renderTable()
        )
      ) : null}

      {renderCards && cardView ? (
        <ul className="data-table__cards" data-testid={cardView.listTestId}>
          {isEmpty ? (
            <li className="data-table__cards-empty">{emptyNode}</li>
          ) : (
            tableRows.map((tanstackRow) => {
              const row = tanstackRow.original;
              const href = rowHref?.(row);
              return (
                <DataTableCard
                  key={rowKey(row)}
                  row={row}
                  cardView={cardView}
                  href={href}
                  labels={labels}
                  onClick={
                    onRowClick
                      ? makeRowActivateHandler(row)
                      : href
                        ? makeRowClickHandler(href)
                        : undefined
                  }
                />
              );
            })
          )}
        </ul>
      ) : null}
    </div>
  );

  // The footer rail is wrapped together with the table so the imperatively
  // positioned `position: fixed` bar is clamped to the table's box: it pins to
  // the viewport bottom whenever any part of the table is on screen, and rests
  // at the table's end once scrolled there — never below the table, never above
  // its top. `fixed` (not `sticky`) because .shell-content's overflow would
  // capture the sticky context. Whatever the page puts after DataTable
  // (pagination) sits outside the wrap, so it's never covered.
  if (footer) {
    return (
      <div className="data-table__wrap" ref={wrapRef}>
        {scrollRegion}
        <div className="data-table__footer-rail" ref={railRef}>
          {footer}
        </div>
      </div>
    );
  }

  return scrollRegion;
}

function sanitizeCardAttributes(attributes: Record<string, string> | undefined): Record<string, string> {
  if (!attributes) return {};
  const reserved = new Set(['className', 'onClick', 'style', 'key']);
  return Object.fromEntries(Object.entries(attributes).filter(([name]) => !reserved.has(name)));
}

interface DataTableCardProps<Row> {
  row: Row;
  cardView: DataTableCardView<Row>;
  href?: string;
  labels?: Partial<UiLabelGroup<'dataTable'>>;
  onClick?: (event: MouseEvent<HTMLLIElement>) => void;
}

/**
 * One mobile card (#1713). Holds its own `detailOpen` state so the full detail
 * can collapse behind a "View full details" disclosure when
 * `cardView.collapsibleDetail` is set; otherwise the detail renders inline as
 * before. The always-visible `summary` sits between the meta row and the
 * disclosure.
 */
function DataTableCard<Row>({
  row,
  cardView,
  href,
  labels,
  onClick,
}: DataTableCardProps<Row>): ReactElement {
  const copy = useUiLabels('dataTable', labels);
  const [detailOpen, setDetailOpen] = useState(false);
  const detailId = useId();
  const detail = cardView.detail;
  const collapsible = cardView.collapsibleDetail ?? false;
  const showDetail = detail !== undefined && (!collapsible || detailOpen);

  const mainContent = (
    <>
      <strong className="data-table__card-title">{cardView.title(row)}</strong>
      {cardView.subtitle ? (
        <span className="data-table__card-subtitle">{cardView.subtitle(row)}</span>
      ) : null}
    </>
  );

  return (
    <li
      {...sanitizeCardAttributes(cardView.attributes?.(row))}
      className={href ? 'data-table__card data-table__card--linked' : 'data-table__card'}
      onClick={onClick}
    >
      <div className="data-table__card-head">
        {cardView.select ? (
          <div className="data-table__card-select">{cardView.select(row)}</div>
        ) : null}
        {href ? (
          <Link to={href} className="data-table__card-main data-table__card-main--link">
            {mainContent}
          </Link>
        ) : (
          <div className="data-table__card-main">{mainContent}</div>
        )}
        {cardView.meta ? (
          <div className="data-table__card-meta">{cardView.meta(row)}</div>
        ) : null}
      </div>
      {cardView.summary ? (
        <div className="data-table__card-summary">{cardView.summary(row)}</div>
      ) : null}
      {detail !== undefined && collapsible ? (
        <button
          type="button"
          className="data-table__card-disclosure"
          aria-expanded={detailOpen}
          aria-controls={detailId}
          onClick={(event) => {
            // Never bubble to the card-level navigation handler.
            event.stopPropagation();
            setDetailOpen((open) => !open);
          }}
        >
          <span className="data-table__card-disclosure-chev" aria-hidden="true">
            {detailOpen ? '⌄' : '›'}
          </span>
          {detailOpen ? copy.hideDetails : copy.viewDetails}
        </button>
      ) : null}
      {showDetail && detail ? (
        <div id={detailId} className="data-table__card-detail">
          {detail(row)}
        </div>
      ) : null}
      {cardView.actions ? (
        <div
          className="data-table__card-actions"
          // Never bubble to the card-level navigation handler — the same guard
          // the disclosure button above carries. A card with `rowHref` navigates
          // on click, so without this a remediation control would fire its own
          // action AND leave the page, which is precisely the outcome the
          // operator did not ask for.
          onClick={(event) => event.stopPropagation()}
        >
          {cardView.actions(row)}
        </div>
      ) : null}
    </li>
  );
}

function buildColumnDefs<Row>(columns: DataTableColumn<Row>[]): ColumnDef<Row>[] {
  return columns.map((column) => {
    const accessor = column.accessor;
    return {
      id: column.id,
      header: () => column.header,
      cell: (info) => column.cell(info.row.original),
      enableSorting: column.sortable ?? false,
      // react-table only treats a column as sortable when it has an accessorFn,
      // so a `sortable` column with no `accessor` (server-sorted columns under
      // `manualSorting` — #944) still needs one. Fall back to a constant: it's
      // unused for ordering in manual mode and a no-op for client sort.
      accessorFn: accessor
        ? (row) => accessor(row) ?? ''
        : column.sortable
          ? () => ''
          : undefined,
    };
  });
}
