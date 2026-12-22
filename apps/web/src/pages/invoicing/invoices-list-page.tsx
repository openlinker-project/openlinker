/**
 * Invoices List Page (#758, #1240 A1+C2+C3)
 *
 * Paginated `/invoices` list with the AC-6 filters (status, issued date range,
 * connection, regulatory/KSeF status) plus:
 *   - #1240 C2: taxId filter (with/without buyer tax ID)
 *   - #1240 C3: Connection column
 *   - rowHref → `/invoices/:id` (invoice detail page, #1240 A2)
 *   - Status column: derived via `deriveInvoiceDisplayStatus` (surfaces in-doubt)
 *   - Checkbox selection + BulkActionBar + ConfirmDialog for batch retry
 *   - Result banner after batch retry
 *
 * #2090 (epic #2086):
 *   - `invoiceNumber` + `documentType` merged into one `Document type` column
 *     (9 -> 8): the provider number over a LABELLED type, `Not yet issued` when
 *     the record carries neither. The column deliberately has no `hideBelow` -
 *     it hosts #2094's tablet fold of the connection.
 *   - Order column -> the shared `OrderIdentityCell`, fed from `orderSummary`
 *   - Connection column -> the shared `ConnectionCell` (no adornment), replacing
 *     an id hidden in a `title` attribute
 *   - One desktop renderer and one CARD renderer per identity fact. They cannot
 *     be the same function: `DataTableCard` wraps title + subtitle in the row's
 *     `<Link>` (this page sets `rowHref`), so the card's versions are text-only.
 *     Both share the label helper and the same shortening, so neither can drift
 *     back to printing a raw order UUID.
 *
 * Structural mirror: `pages/webhook-deliveries/webhook-deliveries-page.tsx`
 * (layout, pagination, DataTable + cardView, feedback states, setFilter/setOffset
 * URL helpers). Enum-param reading + the date-range widen-to-UTC sub-pattern
 * come from `pages/orders/orders-list-page.tsx` (widen-then-narrow guards, NOT
 * the webhook blind cast). Copy from the `invoicing` namespace.
 *
 * @module apps/web/src/pages/invoicing
 */
import { useState, useCallback, useEffect, useMemo, type ReactElement } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, BulkActionBar, Button, Chip, ConfirmDialog, CopyableId, DataTable, EmptyState, EmptyValue, ErrorState, FilterRange, FilterSection, Input, ListToolbar, PageLayout, shortenId, TimeDisplay } from '@openlinker/ui';
import { ListFilters, RadioFilterSection } from '../../shared/ui/list-filters-panel';
import type { DataTableColumn } from '@openlinker/ui';
import { DataTableSkeleton } from '../../shared/ui/data-table-skeleton';
import { isSafeHttpUrl } from '../../shared/lib/is-safe-http-url';
import { oldestAgeSuffix } from '../../shared/lib/oldest-age-suffix';
import { interpolate, useFormat, useMessages, usePlural } from '../../shared/i18n';
import {
  deriveInvoiceDisplayStatus,
  useBulkIssueInvoicesMutation,
  useRetryInvoicesMutation,
  useInvoicesQuery,
  InvoiceStatusBadge,
  RegulatoryStatusBadge,
  InvoicePdfLink,
  InvoiceStatusValues,
  RegulatoryStatusValues,
  type InvoiceFilters,
  type InvoiceRecord,
  type InvoiceStatus,
  type RegulatoryStatus,
  DOCUMENT_TYPE_LABEL_FALLBACK,
} from '../../features/invoicing';
import { ConnectionCell, ConnectionFold, useConnectionsQuery } from '../../features/connections';
import { OrderBuyerTaxIdValue, OrderIdentityCell, formatOrderRef } from '../../features/orders';
import {
  ColumnsPanel,
  EditedBar,
  RepairBanner,
  ViewDialogs,
  ViewsBar,
  useListView,
} from '../../features/saved-views';
import {
  createInvoicesListRegistry,
} from '../../features/invoicing/lib/invoices.list-config';
import { describeApiError } from '../../shared/api/describe-api-error';

const PAGE_SIZE = 20;

const TAX_ID_VALUES = ['with', 'without'] as const;
type TaxIdFilter = (typeof TAX_ID_VALUES)[number];

/** Widen-then-narrow guard for the `status` URL param. */
function isInvoiceStatus(value: string | null): value is InvoiceStatus {
  return value !== null && (InvoiceStatusValues as readonly string[]).includes(value);
}

/** Widen-then-narrow guard for the `regulatoryStatus` URL param. */
function isRegulatoryStatus(value: string | null): value is RegulatoryStatus {
  return value !== null && (RegulatoryStatusValues as readonly string[]).includes(value);
}

/** Widen-then-narrow guard for the `taxId` URL param. */
function isTaxIdFilter(value: string | null): value is TaxIdFilter {
  return value !== null && (TAX_ID_VALUES as readonly string[]).includes(value);
}

/**
 * Elapsed-time suffix for the "awaiting submission" chip (#3194).
 *
 * `oldestAt` is the OLDEST `issuedAt ?? createdAt` among the currently loaded
 * `pending-submission` rows - an ELAPSED measurement, never an ETA: nothing
 * about a document sitting with the regulator lets OpenLinker predict when it
 * clears (see `docs/plans/mockups/sales-document-eparagony-invoicing.html`
 * "with provider for" note). Deliberately NOT `updatedAt`:
 * `InvoiceRecordRepository.claimPendingSubmission` bumps `updatedAt` on every
 * row the offline-resubmit sweep claims (a plain TypeORM `.update()` appends
 * the `@UpdateDateColumn` to the SET clause unconditionally), so the document
 * that has waited longest is the one the sweep works hardest and would render
 * the FRESHEST - inverted.
 *
 * The day/hour-granularity formatting itself is `oldestAgeSuffix`
 * (`shared/lib`, #3194 review) - shared with the sibling `salesDocumentBlocked`
 * chip on `orders-list-page.tsx`, which this page used to duplicate
 * byte-for-byte under its own name.
 */
const pendingSubmissionAgeSuffix = oldestAgeSuffix;

export function InvoicesListPage(): ReactElement {
  const copy = useMessages('invoicing').invoice;
  const plural = usePlural();
  const { number } = useFormat();
  const [searchParams, setSearchParams] = useSearchParams();

  // Enum params
  const rawStatus = searchParams.get('status');
  const status = isInvoiceStatus(rawStatus) ? rawStatus : undefined;
  const rawRegulatory = searchParams.get('regulatoryStatus');
  const regulatoryStatus = isRegulatoryStatus(rawRegulatory) ? rawRegulatory : undefined;
  const rawTaxId = searchParams.get('taxId');
  const taxId = isTaxIdFilter(rawTaxId) ? rawTaxId : undefined;

  // Passthrough param
  const connectionId = searchParams.get('connectionId') ?? undefined;

  // Date range
  const issuedFrom = searchParams.get('issuedFrom') || undefined;
  const issuedTo = searchParams.get('issuedTo') || undefined;
  const issuedFromIso = issuedFrom ? `${issuedFrom}T00:00:00.000Z` : undefined;
  const issuedToIso = issuedTo ? `${issuedTo}T23:59:59.999Z` : undefined;

  const offset = Number(searchParams.get('offset') ?? '0');

  const filters: InvoiceFilters = {
    status,
    connectionId,
    regulatoryStatus,
    taxId,
    issuedFrom: issuedFromIso,
    issuedTo: issuedToIso,
  };
  const query = useInvoicesQuery(filters, { limit: PAGE_SIZE, offset });

  const connectionsQuery = useConnectionsQuery();
  const connections = connectionsQuery.data ?? [];
  // `{ name, status }`, not just the name: that is `ConnectionCellFacts`, and
  // supplying only part of it used to leave the cell's status note unresolved on
  // exactly the batched path #1996 requires (#2027). A Map so a miss coalesces to
  // `null` - `undefined` reads as "resolve it yourself" and reinstates a per-row
  // fetch.
  const connectionsById = useMemo(
    () => new Map(connections.map((c) => [c.id, { name: c.name, status: c.status }])),
    [connections],
  );

  // Two renderers per identity fact: one for the desktop column, one text-only
  // for the mobile card (see `renderDocumentCardTitle` for why they cannot be the
  // same function). The card used to headline `providerInvoiceNumber ?? r.orderId`
  // - the raw 41-character UUID this issue exists to remove - on every row without
  // a provider number, i.e. every pending / issuing / failed row.
  //
  // What IS single-sourced across the pair: the document-type label
  // (`documentTypeLabel`) and the order-number shortening (`formatOrderRef`,
  // exported from `features/orders` for exactly this reason). Those are the two
  // places the desktop and card renderings could silently disagree.
  const documentTypeLabel = useCallback(
    (r: InvoiceRecord): string =>
      r.documentType
        ? (DOCUMENT_TYPE_LABEL_FALLBACK[r.documentType] ?? r.documentType)
        : // `''` is what `InvoiceService` writes on the pending row, and the failure
          // patch never backfills it - so a raw render left the merged cell's only
          // text blank on exactly the rows a triage filter selects.
          copy.documentType.unknown,
    [copy.documentType.unknown],
  );

  const renderDocumentCell = useCallback((r: InvoiceRecord): ReactElement => {
    const label = documentTypeLabel(r);
    return (
      <span className="invoice-document-cell">
        {r.providerInvoiceNumber ? (
          // `isSafeHttpUrl`, not `r.pdfUrl` truthiness: `InvoicePdfLink` renders an
          // anchor only for an http(s) URL, and nothing validates the scheme
          // server-side - so branching on truthiness left a relative or garbage
          // URL rendering inert plain text, which is the very state this branch
          // exists to remove. KSeF and inFakt hard-null `pdfUrl` outright, so the
          // Copy path is the common one, not the exception.
          r.pdfUrl !== null && isSafeHttpUrl(r.pdfUrl) ? (
            <InvoicePdfLink invoiceNumber={r.providerInvoiceNumber} pdfUrl={r.pdfUrl} />
          ) : (
            <CopyableId
              id={r.providerInvoiceNumber}
              copyLabel={interpolate(copy.copyNumber, { number: r.providerInvoiceNumber })}
            />
          )
        ) : (
          // Not a receipt-only branch: every not-yet-issued record lands here, so
          // line 2 has to carry a real word rather than an empty string.
          <EmptyValue />
        )}
        <span className="text-muted invoice-document-cell__type" title={label}>
          {label}
        </span>
        {/* The Connection column is `hideBelow: 1024`, so below that width the
            issuing provider would vanish. It folds here instead (#2094): what a
            document is and who issued it are the same sentence, and this column
            is deliberately always visible for exactly that reason. No adornment,
            matching the desktop cell on this page. `display: none` above the
            breakpoint keeps exactly one rendering exposed at any width. */}
        <ConnectionFold
          connectionId={r.connectionId}
          connection={connectionsById.get(r.connectionId) ?? null}
          loading={connectionsQuery.isLoading}
        />
      </span>
    );
  }, [copy.copyNumber, documentTypeLabel, connectionsById, connectionsQuery.isLoading]);

  // `DataTableCard` wraps `title` + `subtitle` in the row's `<Link>` whenever
  // `rowHref` is set (`data-table.tsx`), and this page always sets it. So the CARD
  // gets text-only renderers: putting the desktop cells there nested an `<a>` and
  // two `<button>`s inside an anchor - invalid, and worse, the clicks bubbled to
  // the card link, so the PDF number navigated to the invoice instead of opening
  // the PDF and both Copy buttons copied AND navigated away. #2089 never hit this
  // because Shipments uses `expandable` and passes no `rowHref`.
  //
  // Same facts, same single-sourced label - just no affordances, which the card
  // does not need: the whole card already navigates to the document.
  const renderDocumentCardTitle = (r: InvoiceRecord): ReactElement => (
    <span className="invoice-document-cell">
      {r.providerInvoiceNumber ? (
        <span className="mono-text">{r.providerInvoiceNumber}</span>
      ) : (
        <EmptyValue />
      )}
      <span className="text-muted invoice-document-cell__type">{documentTypeLabel(r)}</span>
    </span>
  );

  const renderOrderCardSubtitle = (r: InvoiceRecord): string => {
    const number = r.orderSummary?.orderNumber?.trim();
    // `formatOrderRef` / `shortenId`, never a raw id: the desktop cell shortens
    // both halves, and Allegro's `orderNumber` IS a 36-character `checkoutFormId`
    // that `buildOrderSummary` hands this page raw.
    const identity = number ? formatOrderRef(number) : shortenId(r.orderId);
    const item = r.orderSummary?.firstItemName?.trim();
    return item ? `${identity} · ${item}` : identity;
  };

  const renderOrderCell = useCallback(
    (r: InvoiceRecord): ReactElement => (
      <OrderIdentityCell
        orderId={r.orderId}
        orderNumber={r.orderSummary?.orderNumber}
        firstItemName={r.orderSummary?.firstItemName}
        firstItemImageUrl={r.orderSummary?.firstItemImageUrl}
        itemCount={r.orderSummary?.itemCount}
      />
    ),
    [],
  );

  // Batch retry state
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [retryDialogOpen, setRetryDialogOpen] = useState(false);
  const [retryBanner, setRetryBanner] = useState<{ retried: number; skipped: number } | null>(null);
  const retryMutation = useRetryInvoicesMutation();

  // Bulk-issue state (#1355) - a second batch action reusing the same selection
  // + BulkActionBar. Issues invoices for the selected rows' orders; idempotent
  // per (connection, order) server-side.
  const [issueDialogOpen, setIssueDialogOpen] = useState(false);
  const [issueBanner, setIssueBanner] = useState<{
    issued: number;
    skipped: number;
    failed: number;
    total: number;
  } | null>(null);
  const bulkIssueMutation = useBulkIssueInvoicesMutation();

  function setFilter(key: string, value: string): void {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value);
      else next.delete(key);
      next.delete('offset');
      return next;
    });
  }

  function clearFilters(): void {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const key of ['status', 'regulatoryStatus', 'connectionId', 'taxId', 'issuedFrom', 'issuedTo', 'offset']) {
        next.delete(key);
      }
      return next;
    });
  }

  function setOffset(next: number): void {
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      if (next === 0) p.delete('offset');
      else p.set('offset', String(next));
      return p;
    });
  }

  /**
   * #3194 - the "awaiting submission" chip toggles the SAME `regulatoryStatus`
   * filter the Regulatory status section drives; it is a second affordance for one value,
   * not a second filter dimension.
   */
  function toggleAwaitingSubmission(): void {
    setFilter('regulatoryStatus', regulatoryStatus === 'pending-submission' ? '' : 'pending-submission');
  }

  const toggleRow = useCallback((id: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  function handleRetryConfirm(): void {
    retryMutation.mutate(
      { invoiceIds: Array.from(selected) },
      {
        onSuccess: (result) => {
          setRetryBanner({ retried: result.retried, skipped: result.skipped });
          setSelected(new Set());
          setRetryDialogOpen(false);
        },
        onError: () => {
          setRetryDialogOpen(false);
        },
      },
    );
  }

  // Bulk-issue fans out one call per invoicing connection: the endpoint takes a
  // single connectionId + orderIds[], and the selection can span connections. We
  // derive (orderId, connectionId) from the loaded rows intersected with the
  // selection (a re-submit is idempotent server-side, so an order already issued
  // just comes back `skipped`). Selection beyond the current page is not resolved
  // here - a deferred follow-up if bulk issue needs to cross pages.
  async function handleIssueConfirm(): Promise<void> {
    const rows = query.data?.items ?? [];
    const selectedRows = rows.filter((r) => selected.has(r.id));
    const orderIdsByConnection = new Map<string, Set<string>>();
    for (const row of selectedRows) {
      const set = orderIdsByConnection.get(row.connectionId) ?? new Set<string>();
      set.add(row.orderId);
      orderIdsByConnection.set(row.connectionId, set);
    }

    let issued = 0;
    let skipped = 0;
    let failed = 0;
    let total = 0;
    try {
      for (const [conn, orderIdSet] of orderIdsByConnection) {
        const result = await bulkIssueMutation.mutateAsync({
          connectionId: conn,
          orderIds: Array.from(orderIdSet),
        });
        issued += result.issued;
        skipped += result.skipped;
        failed += result.failed;
        // DEF-21: the server's own count of what was asked, so a gap between
        // asked and accounted-for shows rather than hides.
        total += result.total ?? result.issued + result.skipped + result.failed;
      }
      setIssueBanner({ issued, skipped, failed, total });
      setSelected(new Set());
      setIssueDialogOpen(false);
    } catch {
      setIssueDialogOpen(false);
    }
  }

  // `DataTableColumn.cell` receives the row and no index, but the mockup's
  // declared hook for the buyer-tax-id cell is positional
  // (`invoice-row-tax-id-{i}`), so the position is resolved here rather than by
  // scanning the rows inside every cell render.
  //
  // The index is the row's position in the FETCHED PAGE, which is what the table
  // renders until an operator sorts a column client-side; after that the hook no
  // longer tracks visual order. Stated rather than worked around: a test should
  // assert on the page as loaded, and a hook silently renumbering itself under a
  // sort would be worse than one that plainly does not follow it. A row missing
  // from the map emits NO hook rather than a duplicate `-0`.
  const rowIndexById = useMemo(
    () =>
      new Map<string, number>((query.data?.items ?? []).map((row, index) => [row.id, index])),
    [query.data?.items],
  );

  const registry = useMemo(
    () =>
      createInvoicesListRegistry({
        labels: {
          order: copy.column.orderId,
          orderFields: copy.savedViews.orderFields,
          documentType: copy.column.documentType,
          documentFields: copy.savedViews.documentFields,
          status: copy.column.status,
          regulatory: copy.column.regulatory,
          clearanceRef: copy.column.clearanceRef,
          buyerTaxId: copy.column.buyerTaxId,
          connection: copy.column.connection,
          connectionFields: copy.savedViews.connectionFields,
          issuedAt: copy.column.issuedAt,
        },
        viewNames: {
          all: copy.savedViews.views.all,
          failed: copy.savedViews.views.failed,
          rejected: copy.savedViews.views.rejected,
          awaiting: copy.savedViews.views.awaiting,
          noTaxId: copy.savedViews.views.noTaxId,
        },
        headers: {
          order: copy.column.orderId,
          documentType: copy.column.documentType,
          status: copy.column.status,
          regulatory: copy.column.regulatory,
          clearanceRef: copy.column.clearanceRef,
          buyerTaxId: copy.column.buyerTaxId,
          connection: copy.column.connection,
          issuedAt: copy.column.issuedAt,
        },
        cells: {
          // Was the raw 41-character `orderId` in a `mono-text` span: no truncation,
          // no Copy, no link. `orderSummary` has been on this response since #1995 /
          // PR #2012 and was typed-but-unconsumed until now (#2090).
          order: renderOrderCell,
          // `invoiceNumber` and `documentType` were two columns answering one
          // question - *what document is this?* - in a nine-column budget (#2090).
          // Merged: the number over the type, the number still a working PDF link.
          // Deliberately NOT hidden at a breakpoint: the merged column hosts #2094's
          // tablet fold of the Connection cell.
          documentType: renderDocumentCell,
          // Derive display status (surfaces in-doubt vs failed split)
          status: (r) => <InvoiceStatusBadge status={deriveInvoiceDisplayStatus(r)} />,
          regulatory: (r) => <RegulatoryStatusBadge status={r.regulatoryStatus} />,
          clearanceRef: (r) =>
            r.clearanceReference ? (
              <span className="mono-text" title={r.clearanceReference}>
                {r.clearanceReference}
              </span>
            ) : (
              <span className="text-muted">—</span>
            ),
          // #3188: the value the `taxId=with|without` filter was already asking
          // about. Renders the ORDER DETAIL's own component rather than a second
          // copy of the three-state vocabulary - there is no second render to drift.
          // The record's value is frozen at issue, so this states what the
          // document carries, not what the order asserts today. The positional
          // test id is the mockup's declared hook (`invoice-row-tax-id-{i}`),
          // resolved from the fetched page; a row missing from the map emits NO
          // hook rather than a duplicate `-0`.
          buyerTaxId: (r) => (
            <span
              data-testid={
                rowIndexById.has(r.id) ? `invoice-row-tax-id-${rowIndexById.get(r.id)}` : undefined
              }
            >
              <OrderBuyerTaxIdValue buyerTaxId={r.buyerTaxId} />
            </span>
          ),
          // The id used to live in a `title` attribute - invisible, unselectable and
          // unreachable on touch. No adornment: an invoice's connection IS its
          // issuing provider and the column header already says so (#2090).
          connection: (r) => (
            <ConnectionCell
              connectionId={r.connectionId}
              connection={connectionsById.get(r.connectionId) ?? null}
              loading={connectionsQuery.isLoading}
            />
          ),
          // The mockup's `invoice-row-waiting-{i}` names a "With provider for"
          // column carrying an elapsed duration. This page has no such column and
          // this change does not invent one (#3196) - it hooks the nearest real
          // fact, the `Issued` instant, and emits the hook ONLY on a row that is
          // genuinely awaiting submission.
          issuedAt: (r): ReactElement => {
            const waitingTestId =
              r.regulatoryStatus === 'pending-submission' && rowIndexById.has(r.id)
                ? `invoice-row-waiting-${rowIndexById.get(r.id)}`
                : undefined;
            return r.issuedAt ? (
              <TimeDisplay data-testid={waitingTestId} iso={r.issuedAt} format="date" />
            ) : (
              <span data-testid={waitingTestId} className="text-muted">
                —
              </span>
            );
          },
        },
      }),
    [copy.column, copy.savedViews, renderOrderCell, renderDocumentCell, rowIndexById, connectionsById, connectionsQuery.isLoading],
  );
  const view = useListView<InvoiceRecord>({ registry, pageTitle: copy.list.title });

  // A selection belongs to the rows of one view: switching view swaps the rows underneath it.
  const activeViewId = view.activeView.id;
  useEffect(() => {
    setSelected((previous) => (previous.size === 0 ? previous : new Set()));
  }, [activeViewId]);

  const selectColumn = useMemo<DataTableColumn<InvoiceRecord>>(
    () => ({
      id: 'select',
      header: '',
      cell: (r) => (
        <input
          type="checkbox"
          aria-label={copy.column.select}
          checked={selected.has(r.id)}
          onChange={() => toggleRow(r.id)}
          onClick={(e) => e.stopPropagation()}
        />
      ),
    }),
    [copy.column.select, selected, toggleRow],
  );
  const { toColumns } = view;
  const columns = useMemo<DataTableColumn<InvoiceRecord>[]>(
    () => [
      selectColumn,
      ...toColumns(),
    ],
    [selectColumn, toColumns],
  );

  const total = query.data?.total ?? 0;
  const hasPrev = offset > 0;
  const hasNext = offset + PAGE_SIZE < total;
  const hasFilters = Boolean(status || connectionId || regulatoryStatus || issuedFrom || issuedTo || taxId);

  // #3194 - "awaiting submission" chip: count + elapsed age of the currently
  // loaded `pending-submission` invoices. Scoped to THIS PAGE's fetched rows -
  // there is no separate summary read for invoices (unlike the orders list's
  // backend-aggregated `salesDocumentBlocked`), so the figure describes what
  // is on screen rather than the whole install. `oldestAt` is the OLDEST
  // `issuedAt ?? createdAt` among them (the invoice that has waited longest),
  // never the newest - an "oldest" label reporting the newest would
  // understate the wait. NOT `updatedAt`: the offline-resubmit sweep bumps
  // that column on every row it claims, so the longest-waiting document would
  // read as the freshest - see `pendingSubmissionAgeSuffix`'s docblock.
  const pendingSubmissionItems = (query.data?.items ?? []).filter(
    (r) => r.regulatoryStatus === 'pending-submission',
  );
  const pendingSubmissionCount = pendingSubmissionItems.length;
  const pendingSubmissionOldestAt = pendingSubmissionItems.reduce<string | null>((oldest, r) => {
    const waitingSince = r.issuedAt ?? r.createdAt;
    return oldest === null || waitingSince < oldest ? waitingSince : oldest;
  }, null);

  return (
    <PageLayout
      eyebrow={copy.detail.eyebrow}
      title={copy.list.title}
    >

      {retryMutation.error ? (
        <Alert tone="error" className="invoice-list__retry-error">
          {interpolate(copy.bulk.retryError, {
            message: describeApiError(retryMutation.error, 'invoicing'),
          })}
          <Button
            tone="secondary"
            className="button--sm"
            style={{ marginLeft: 'var(--space-2)' }}
            onClick={() => retryMutation.reset()}
          >
            {copy.bulk.dismiss}
          </Button>
        </Alert>
      ) : null}

      {bulkIssueMutation.error ? (
        <Alert tone="error" className="invoice-list__issue-error">
          {interpolate(copy.bulk.issueError, {
            message: describeApiError(bulkIssueMutation.error, 'invoicing'),
          })}
          <Button
            tone="secondary"
            className="button--sm"
            style={{ marginLeft: 'var(--space-2)' }}
            onClick={() => bulkIssueMutation.reset()}
          >
            {copy.bulk.dismiss}
          </Button>
        </Alert>
      ) : null}

      {retryBanner ? (
        <Alert tone="success" className="invoice-list__retry-banner">
          {copy.bulk.retryResult}{' '}
          {retryBanner.retried > 0
            ? plural(retryBanner.retried, copy.bulk.retried)
            : null}{' '}
          {retryBanner.skipped > 0
            ? plural(retryBanner.skipped, copy.bulk.skipped)
            : null}
          <Button
            tone="secondary"
            className="button--sm"
            style={{ marginLeft: 'var(--space-2)' }}
            onClick={() => setRetryBanner(null)}
          >
            {copy.bulk.dismiss}
          </Button>
        </Alert>
      ) : null}

      {issueBanner ? (
        <Alert tone="success" className="invoice-list__issue-banner">
          {copy.bulk.issueResult}{' '}
          {interpolate(copy.bulk.issuedOfTotal, {
            issued: number(issueBanner.issued),
            total: number(issueBanner.total),
          })}{' '}
          {issueBanner.issued + issueBanner.skipped + issueBanner.failed !== issueBanner.total
            ? copy.bulk.issueUnaccounted
            : null}{' '}
          {issueBanner.skipped > 0
            ? plural(issueBanner.skipped, copy.bulk.issueSkipped)
            : null}{' '}
          {issueBanner.failed > 0
            ? plural(issueBanner.failed, copy.bulk.issueFailed)
            : null}
          <Button
            tone="secondary"
            className="button--sm"
            style={{ marginLeft: 'var(--space-2)' }}
            onClick={() => setIssueBanner(null)}
          >
            {copy.bulk.dismiss}
          </Button>
        </Alert>
      ) : null}

      <ListToolbar
        filters={
          <ListFilters
            activeCount={[status, regulatoryStatus, connectionId, taxId, issuedFrom || issuedTo].filter(Boolean).length}
            onClearAll={clearFilters}
          >
            {/* #3194 - count + elapsed age of invoices currently `pending-submission`
                ("with provider for", per the mockup - never an ETA/completion-time
                estimate, since OpenLinker has no basis for one). Hidden at zero
                unless the filter it drives is already active, matching the
                `salesDocumentBlocked` chip's rule on the orders list: a filter
                an operator applied must stay clearable even once its count drops
                to zero.

                UNLIKE the orders list's `salesDocumentBlocked` chip, this count is
                NOT backend-aggregated - there is no separate summary read for
                invoices, so it counts only the rows on the currently fetched
                page and is capped at `PAGE_SIZE`. Visually the two chips are
                identical, so the `title` tooltip states the scope explicitly
                rather than leaving an operator to infer a whole-install figure
                from a page-scoped one (the number can only ever UNDERSTATE the
                real total). */}
            {pendingSubmissionCount > 0 || regulatoryStatus === 'pending-submission' ? (
              <FilterSection
                title={copy.chip.awaitingSubmission}
                summary={number(pendingSubmissionCount)}
                active={regulatoryStatus === 'pending-submission'}
                defaultOpen
              >
                <Chip
                  data-testid="invoices-chip-awaiting"
                  tone="warning"
                  active={regulatoryStatus === 'pending-submission'}
                  onClick={toggleAwaitingSubmission}
                  title={copy.chip.awaitingSubmissionScope}
                >
                  {copy.chip.awaitingSubmission} {number(pendingSubmissionCount)}
                  {pendingSubmissionAgeSuffix(pendingSubmissionOldestAt)}
                </Chip>
              </FilterSection>
            ) : null}
            <RadioFilterSection<InvoiceStatus>
              title={copy.filter.status.section}
              anyLabel={copy.filter.status.all}
              value={status ?? null}
              options={InvoiceStatusValues.map((s) => ({ value: s, label: copy.status[s] }))}
              onChange={(value) => setFilter('status', value ?? '')}
              defaultOpen
            />
            {/* #3194 reverses a prior deliberate exclusion of `not-applicable`
                (read as noise, since it meant "no regulatory tracking") - it is
                a real, reachable per-provider outcome: `eparagony-invoice.mapper.ts`
                genuinely returns it. `cleared` stays excluded: repo-wide, nothing
                writes it - the eparagony mapper emits
                `not-applicable | rejected | accepted | pending-submission` and
                never `cleared`, neither does KSeF nor inFakt, and the Subiekt
                mapper's own comment reads "reserved/unused for Subiekt". Selecting
                it would filter to a state nothing can be in, and the resulting
                empty list would read as "you have no cleared documents" - a
                positive claim about the operator's data derived from an
                unreachable status. Re-add it once a provider actually emits it. */}
            <RadioFilterSection<RegulatoryStatus>
              title={copy.filter.regulatory.section}
              anyLabel={copy.filter.regulatory.all}
              value={regulatoryStatus ?? null}
              options={RegulatoryStatusValues.filter((s) => s !== 'cleared').map((s) => ({
                value: s,
                label: copy.regulatory[s],
              }))}
              onChange={(value) => setFilter('regulatoryStatus', value ?? '')}
            />
            <RadioFilterSection
              title={copy.filter.connection.section}
              anyLabel={copy.filter.connection.all}
              value={connectionId ?? null}
              options={connections.map((c) => ({ value: c.id, label: c.name }))}
              onChange={(value) => setFilter('connectionId', value ?? '')}
            />
            <RadioFilterSection<'with' | 'without'>
              title={copy.filter.taxId.section}
              anyLabel={copy.filter.taxId.all}
              value={taxId ?? null}
              options={[
                { value: 'with', label: copy.filter.taxId.with },
                { value: 'without', label: copy.filter.taxId.without },
              ]}
              onChange={(value) => setFilter('taxId', value ?? '')}
            />
            <FilterSection
              title={copy.filter.issued.section}
              summary={[issuedFrom, issuedTo].filter(Boolean).join(' - ') || copy.filter.issued.any}
              active={Boolean(issuedFrom || issuedTo)}
              defaultOpen={Boolean(issuedFrom || issuedTo)}
            >
              <FilterRange
                rows={[
                  {
                    label: copy.filter.issued.from,
                    control: (
                      <Input
                        type="date"
                        aria-label={copy.filter.issuedFrom}
                        value={issuedFrom ?? ''}
                        onChange={(e) => setFilter('issuedFrom', e.target.value)}
                      />
                    ),
                  },
                  {
                    label: copy.filter.issued.to,
                    control: (
                      <Input
                        type="date"
                        aria-label={copy.filter.issuedTo}
                        value={issuedTo ?? ''}
                        onChange={(e) => setFilter('issuedTo', e.target.value)}
                      />
                    ),
                  },
                ]}
              />
            </FilterSection>
          </ListFilters>
        }
        columns={<ColumnsPanel {...view.columnsPanel} />}
        views={<ViewsBar {...view.viewsBar} />}
      />

      {view.editedBar ? (
        <div className="sv-applied">
          <EditedBar {...view.editedBar} />
        </div>
      ) : null}
      {view.repairBanner ? <RepairBanner {...view.repairBanner} /> : null}

      {query.isLoading || !view.isReady ? (
        <DataTableSkeleton columns={columns} label={copy.list.loading} />
      ) : query.error ? (
        <ErrorState
          title={copy.list.error}
          message={describeApiError(query.error, 'invoicing')}
          action={<Button onClick={() => void query.refetch()}>{copy.list.retry}</Button>}
        />
      ) : (query.data?.items.length ?? 0) === 0 ? (
        <EmptyState
          liveRegion="off"
          title={copy.list.empty.title}
          message={
            hasFilters
              ? copy.list.empty.filtered
              : copy.list.empty.none
          }
        />
      ) : (
        <>
          <DataTable
            // Scopes the leading-checkbox alignment for the ~60px identity row -
            // `DataTable` lands `className` on its container, so the rule is a
            // descendant selector on this page's table only (see `index.css`).
            className="invoices-table"
            // The literal hooks
            // `docs/plans/mockups/sales-document-eparagony-invoicing.html` and
            // `…tax-number-on-receipt.html` declare for this table and its rows
            // (#3196). Positional, from the SAME `rowIndexById` map the
            // buyer-tax-id cell hook already uses, so the two hooks on one row
            // can never disagree about which row they mean.
            tableTestId="invoices-table"
            rowTestId={(r) =>
              rowIndexById.has(r.id) ? `invoice-row-${rowIndexById.get(r.id)}` : undefined
            }
            caption={copy.list.caption}
            columns={columns}
            rows={query.data?.items ?? []}
            rowKey={(r) => r.id}
            rowHref={(r) => `/invoices/${r.id}`}
            cardView={{
              // Text-only, deliberately - see `renderDocumentCardTitle`. Same
              // facts as the desktop columns, no nested interactive content.
              title: renderDocumentCardTitle,
              subtitle: renderOrderCardSubtitle,
              meta: (r) => <InvoiceStatusBadge status={deriveInvoiceDisplayStatus(r)} />,
            }}
          />

          <div className="pagination">
            <span className="text-muted">
              {interpolate(copy.list.pagination, {
                from: number(offset + 1),
                to: number(Math.min(offset + PAGE_SIZE, total)),
                total: number(total),
              })}
            </span>
            <div className="pagination__actions">
              <Button
                disabled={!hasPrev}
                onClick={() => setOffset(offset - PAGE_SIZE)}
              >
                {copy.list.prev}
              </Button>
              <Button
                disabled={!hasNext}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                {copy.list.next}
              </Button>
            </div>
          </div>
        </>
      )}

      {/* C3: Batch retry bar - auto-hides when count=0 */}
      <BulkActionBar
        count={selected.size}
        selectedLabel={copy.bulk.selectedLabel}
        hint={copy.bulk.hint}
        actions={
          <>
            <Button
              tone="secondary"
              className="button--sm"
              onClick={() => setSelected(new Set())}
            >
              {copy.bulk.clear}
            </Button>
            <Button
              tone="secondary"
              className="button--sm"
              disabled={bulkIssueMutation.isPending}
              onClick={() => setIssueDialogOpen(true)}
            >
              {copy.bulk.issue}
            </Button>
            <Button
              tone="primary"
              className="button--sm"
              disabled={retryMutation.isPending}
              onClick={() => setRetryDialogOpen(true)}
            >
              {copy.bulk.retry}
            </Button>
          </>
        }
      />

      <ConfirmDialog
        open={retryDialogOpen}
        onOpenChange={setRetryDialogOpen}
        title={copy.bulk.retryConfirmTitle}
        description={plural(selected.size, copy.bulk.retryConfirmBody)}
        confirmLabel={copy.bulk.retryConfirmAction}
        cancelLabel={copy.bulk.retryCancel}
        tone="default"
        isConfirming={retryMutation.isPending}
        onConfirm={handleRetryConfirm}
      />

      <ConfirmDialog
        open={issueDialogOpen}
        onOpenChange={setIssueDialogOpen}
        title={copy.bulk.issueConfirmTitle}
        description={plural(selected.size, copy.bulk.issueConfirmBody)}
        confirmLabel={copy.bulk.issueConfirmAction}
        cancelLabel={copy.bulk.issueCancel}
        tone="default"
        isConfirming={bulkIssueMutation.isPending}
        onConfirm={() => void handleIssueConfirm()}
      />

      <ViewDialogs {...view.dialogs} />
    </PageLayout>
  );
}
