/**
 * List Pagination (#2945)
 *
 * The presentational half of the two-stage total. Renders the range summary
 * and the page controls for a list whose total arrives AFTER its rows.
 *
 * **Pagination degrades per affordance, never as a block.** Disabling the whole
 * pager until the total lands would throw away most of the benefit, so each
 * control is wired to what it actually needs:
 *
 * | Control                 | Needs the total |
 * |-------------------------|-----------------|
 * | Previous                | no  - `offset > 0` is enough                |
 * | Next                    | no  - a full page means more may follow     |
 * | "of 1,234"              | yes - shows the `N+` placeholder until then |
 * | Page numbers, jump-to-last | yes - not rendered by any list today; a list that grows them must gate them on `total !== null`, NOT on this component being present |
 *
 * **The placeholder is `N+`, never a skeleton.** A skeleton says content is
 * coming; the rows are already on screen and only a number is missing, so a
 * skeleton would make the page read as slower than it is.
 *
 * **A failed count leaves the placeholder, and never renders `0`.** Absence and
 * "none matched" are different claims, and only one of them is safe to make
 * from a failed read.
 *
 * @module shared/ui
 * @see shared/hooks/use-paginated-total for the data half
 */
import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { Button } from '../button/button';
import { interpolate } from '../../labels/interpolate';
import { renderRich } from '../../labels/render-rich';
import { useUiFormat, useUiLabels, type UiLabelGroup } from '../../labels/ui-labels';

/**
 * Where the second-stage total is (see `usePaginatedTotal` in the admin app):
 * `known` once it landed, `settling`/`pending` while it is on its way, `idle`
 * before it was asked for and `unavailable` when asking failed.
 */
export type PaginatedTotalState = 'known' | 'settling' | 'pending' | 'idle' | 'unavailable';

/**
 * The total as the pager prints it: the exact number once known, else the
 * rows already reached with a `+`, else a dash. Never `0` as a stand-in.
 */
export function formatPaginatedTotal(
  total: number | null,
  atLeast: number | null,
  formatNumber: (value: number) => string = (value): string => new Intl.NumberFormat('en').format(value),
): string {
  if (total !== null) return formatNumber(total);
  return atLeast !== null ? `${formatNumber(atLeast)}+` : '—';
}

export interface ListPaginationProps extends ComponentPropsWithoutRef<'nav'> {
  /** Zero-based index of the first row on this page. */
  offset: number;
  /** Page size requested. */
  limit: number;
  /**
   * Rows actually returned for this page.
   *
   * **Precondition**: the page must have LOADED. `0` here means "no rows
   * matched", and is rendered as `No results` - it must never stand in for
   * "the rows have not arrived yet", which would print that over a spinner.
   * Every adopter today short-circuits to its own empty state before reaching
   * this component, so the branch is a guard rather than a live path.
   */
  rowCount: number;
  /** The exact total, or `null` when it is not known yet. Never pass `0` for unknown. */
  total: number | null;
  /** What the second stage is doing, from `usePaginatedTotal`. */
  totalState: PaginatedTotalState;
  /** Whether to render the counting affordance, from `usePaginatedTotal`. */
  showTotalLoader: boolean;
  onOffsetChange: (nextOffset: number) => void;

  /**
   * `true` while `rowCount` describes a page OTHER than `offset` (#2957 review
   * round 7, I1).
   *
   * Only a list whose rows query sets `placeholderData: keepPreviousData` can
   * produce that, and only `/listings` does. It matters because
   * `offset + rowCount` then compares a fresh offset against stale rows, so
   * both things this component derives from that sum - the range end and the
   * overrun clause of `hasNext` - are meaningless for the duration.
   *
   * Default `false`, which is the truthful answer for a list that does not keep
   * a placeholder: there, an overrun is a REAL disagreement between the count
   * and the page, and must be shown rather than clamped away.
   */
  rowsArePlaceholder?: boolean;
  /** `quiet` renders secondary, compact buttons for a pager inside a panel (default keeps the primary pair). */
  variant?: 'default' | 'quiet';
  /** Overrides for single labels on this instance; the rest come from `UiLabelsProvider`. */
  labels?: Partial<UiLabelGroup<'pagination'>>;
}

export const ListPagination = forwardRef<HTMLElement, ListPaginationProps>(function ListPagination(
  {
    offset,
    limit,
    rowCount,
    total,
    totalState,
    showTotalLoader,
    onOffsetChange,
    rowsArePlaceholder = false,
    variant = 'default',
    labels,
    className,
    ...rest
  },
  ref
) {
  const hasPrev = offset > 0;
  // Needs no total: a page that came back FULL may have more behind it, and a
  // short page provably does not. Once the total lands it takes over, which
  // is strictly more accurate at the boundary where a full last page has
  // exactly zero rows after it.
  // Next is enabled when the total says more follow, OR when the rows already
  // on screen OVERRUN the total (#2957 review round 5, I1).
  //
  // The second clause exists because the total and the page are now two
  // requests, and one predicate - `slaState` - binds its own `new Date()`, so
  // an order crossing `dispatchByAt` between them is in the rows and not in the
  // count. Gating on the total alone would then kill Next while the list is
  // still returning a full page, leaving rows the operator can see and cannot
  // reach.
  //
  // `>` and not `>=`, deliberately: at an exact multiple of the page size the
  // rows END at the total, which is agreement rather than skew, and enabling
  // Next there would send the operator to a blank page on every well-behaved
  // list. Only a page that runs PAST its own total is evidence the total is
  // stale, and that is the only case worth overruling it for.
  // `rowCount > 0` first: this component documents `rowCount: 0` as a supported
  // state and renders `No results` for it, and without the guard
  // `offset + 0 > total` would enable Next on an empty pager whenever the
  // operator has paged past the end (#2957 review round 6, S2). Unreachable
  // through the four adopters, which short-circuit to an `EmptyState` before
  // rendering this - but the protection belongs where the state is declared.
  // The overrun clause is suppressed while the rows belong to another page
  // (#2957 review round 7, I1): there `offset + rowCount` compares a fresh
  // offset against stale rows, so it overruns for a reason that says nothing
  // about the total. Left in, clicking Next on the last page of `/listings`
  // during a page transition navigated PAST the end.
  const hasNext =
    rowCount > 0 &&
    (total !== null
      ? offset + limit < total || (!rowsArePlaceholder && offset + rowCount > total)
      : rowCount === limit);

  /**
   * The end of the range this page covers, never past the total (#2957 review
   * round 6, I1).
   *
   * `main` clamped this unconditionally and the first version of this component
   * did not clamp at all. Both are wrong, in opposite directions, because
   * `offset + rowCount > total` has TWO causes (#2957 review round 7, I1):
   *
   * - the rows are a PLACEHOLDER from another page while `offset` is already
   *   the new one's. Reachable on `/listings` alone. Clamping is right: the
   *   sum is an artefact and shows a range past its own total.
   * - the total genuinely UNDERCOUNTS the rows - a stale cached count, or the
   *   `slaState` skew the orders port documents. Reachable on all four, and the
   *   only reachable cause on the three with no placeholder. Clamping is a lie:
   *   it renders "1,001-1,005 of 1,005" over ten visible rows with Next
   *   enabled, which is internally contradictory and looks plausible, where the
   *   unclamped "1,001-1,010 of 1,005" at least shows the total is behind.
   *
   * So the caller says which it is, because only the caller can know. With no
   * total there is nothing to clamp against, and `offset + rowCount` is exactly
   * the floor the rows prove.
   */
  const rangeEnd =
    total !== null && rowsArePlaceholder ? Math.min(offset + rowCount, total) : offset + rowCount;

  const totalUnavailable = totalState === 'unavailable';
  const copy = useUiLabels('pagination', labels);
  const { number } = useUiFormat();

  const totalNode =
    total !== null ? (
      <span className="tabular">{formatPaginatedTotal(total, offset + rowCount, number)}</span>
    ) : (
      <span
        className="tabular pagination__total-pending"
        title={totalUnavailable ? copy.totalFailed : copy.counting}
      >
        {formatPaginatedTotal(total, offset + rowCount, number)}
        {showTotalLoader ? <span className="pagination__counting-dot" aria-hidden="true" /> : null}
      </span>
    );

  return (
    <nav
      ref={ref}
      aria-label={copy.label}
      className={['pagination', variant === 'quiet' ? 'pagination--quiet' : '', className]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {/*
          `aria-live` on the summary, not merely `aria-busy`: a busy flag on a
          non-live region announces nothing, so a screen-reader user would never
          learn that `20+` had become `1,234`. Polite, so it waits for a pause.
        */}
      <span className="text-muted" aria-live="polite" aria-busy={showTotalLoader || undefined}>
        {rowCount === 0 ? (
          copy.noResults
        ) : (
          <>
            {renderRich(
              interpolate(copy.showing, { start: number(offset + 1), end: number(rangeEnd) }),
              // One sentence per key: the total sits inside it, styled on its own.
              { total: () => totalNode }
            )}
            {/*
                A FAILED count gets visible, machine-readable text - not just a
                `title`. The hook goes to real trouble to keep `unavailable`
                apart from `pending`, and a tooltip keeps neither promise: it is
                not reliably surfaced to a screen reader, never appears on
                touch, and needs a hover-and-wait on desktop. Without this the
                two states are indistinguishable to the operator, which makes
                the distinction a comment rather than a behaviour.
              */}
            {totalUnavailable ? (
              <span className="pagination__total-failed"> {copy.countUnavailable}</span>
            ) : null}
          </>
        )}
      </span>
      <div className="pagination__actions">
        <Button
          tone={variant === 'quiet' ? 'secondary' : 'primary'}
          className={variant === 'quiet' ? 'button--sm' : undefined}
          disabled={!hasPrev}
          onClick={() => {
            onOffsetChange(Math.max(0, offset - limit));
          }}
        >
          {copy.previous}
        </Button>
        <Button
          tone={variant === 'quiet' ? 'secondary' : 'primary'}
          className={variant === 'quiet' ? 'button--sm' : undefined}
          disabled={!hasNext}
          onClick={() => {
            onOffsetChange(offset + limit);
          }}
        >
          {copy.next}
        </Button>
      </div>
    </nav>
  );
});
