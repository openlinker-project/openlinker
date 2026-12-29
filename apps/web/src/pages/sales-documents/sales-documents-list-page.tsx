/**
 * Sales Documents List Page (#3307)
 *
 * The merged, kind-aware replacement for the `/invoices` LIST — every invoice
 * AND fiscal-receipt record, newest-first, across connections. Backs
 * `GET /sales-documents` (#3306), which is keyset-paginated (no `total`, no
 * `offset`): pagination here is a Previous/Next cursor STACK, not a
 * "Load more" accumulator (this page replaces its rows on every step, it
 * never appends to them) and not the page-number pagination
 * `InvoicesListPage` uses, because a merged financial list must not silently
 * skip or duplicate a row when a new document lands mid-walk (see the
 * backend's own docblock).
 *
 * Deliberately scoped down from the full mockup for this first slice — no
 * KPI strip, no aggregate summary read. Filters, columns and the reinstated
 * per-row popover (`SalesDocumentListCell`, `docs/plans/mockups/sales-documents.html`)
 * are the MVP; the rest is a stated follow-up.
 *
 * Bulk actions are NOT reproduced here (#3309 review, BLOCKING 1):
 * `InvoicesListPage` — still mounted at `/invoices` — carries the ONLY batch
 * retry and bulk-issue (#1355) flows in the product, and bulk issue is the
 * documented primary remediation path for a `salesDocumentBlocked` order
 * (`docs/architecture-overview.md` §14 Invoicing: excluding a blocked order
 * from bulk issuance "would break the primary remediation path for the
 * state this surfacing exists to reveal"). Retiring that page in the same
 * change that ships this one would have removed the remedy while keeping
 * the alarm, so `/invoices` stays live and this page links out to it.
 *
 * @module apps/web/src/pages/sales-documents
 */
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useIsAdmin } from '../../shared/auth/use-permission';
import { Button, DataTable, DocumentKindGlyph, EmptyState, EmptyValue, ErrorState, FilterRange, FilterSection, Input, ListToolbar, PageLayout, TimeDisplay } from '@openlinker/ui';
import { ListFilters, ListSearch, RadioFilterSection } from '../../shared/ui/list-filters-panel';
import { DataTableSkeleton } from '../../shared/ui/data-table-skeleton';
import { useDebouncedValue } from '../../shared/hooks/use-debounced-value';
import {
  useSalesDocumentsListQuery,
  SalesDocumentListCell,
  SALES_DOCUMENT_KIND_VALUES,
  type ConcreteDocumentKind,
  type SalesDocumentListItem,
} from '../../features/sales-documents';
import { createSalesDocumentsListRegistry } from '../../features/sales-documents/lib/sales-documents.list-config';
import {
  ColumnsPanel,
  EditedBar,
  RepairBanner,
  ViewDialogs,
  ViewsBar,
  useListView,
} from '../../features/saved-views';
import { ConnectionCell, useConnectionsQuery } from '../../features/connections';
import { OrderIdentityCell } from '../../features/orders';
import { InvoiceStatusValues } from '../../features/invoicing';
import { FiscalRegistrationStatusValues } from '../../features/fiscalization';
import { interpolate, useFormat, useMessages } from '../../shared/i18n';
import { describeApiError } from '../../shared/api/describe-api-error';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;

const TAX_ID_VALUES = ['with', 'without'] as const;
type TaxIdFilter = (typeof TAX_ID_VALUES)[number];

// 'both' is a CONNECTION-config sentinel (#3195) — it never labels an actual
// document record, so it can never be a legal filter value on this
// record-driven list (`SalesDocumentListFilters.kind` is concrete-only).
const CONCRETE_DOCUMENT_KIND_VALUES = SALES_DOCUMENT_KIND_VALUES.filter(
  (k): k is ConcreteDocumentKind => k !== 'both',
);

function isSalesDocumentKind(value: string | null): value is ConcreteDocumentKind {
  return value !== null && (CONCRETE_DOCUMENT_KIND_VALUES as readonly string[]).includes(value);
}

function isTaxIdFilter(value: string | null): value is TaxIdFilter {
  return value !== null && (TAX_ID_VALUES as readonly string[]).includes(value);
}

// Status is matched against whichever vocabulary `kind` selects (backend
// DTO docblock: "with `kind` unset it must accept EITHER vocabulary"). The
// options offered here are therefore kind-scoped, so an operator is never
// shown a status word that cannot match a single row on the current
// filter — with no `kind` selected, both vocabularies are offered, since
// the backend accepts either.
function statusOptionsForKind(kind: ConcreteDocumentKind | undefined): readonly string[] {
  if (kind === 'invoice') return InvoiceStatusValues;
  if (kind === 'fiscal-receipt') return FiscalRegistrationStatusValues;
  return [...new Set([...InvoiceStatusValues, ...FiscalRegistrationStatusValues])];
}

export function SalesDocumentsListPage(): ReactElement {
  const messages = useMessages('sales-documents');
  const copy = messages.salesDocumentsListPage;
  const format = useFormat();
  const kindLabels = useMemo<Record<string, string>>(
    () => ({
      invoice: messages.documentKind.invoice,
      'fiscal-receipt': messages.documentKind.fiscalReceipt,
    }),
    [messages.documentKind.invoice, messages.documentKind.fiscalReceipt],
  );
  const statusLabels: Record<string, string> = copy.status;
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdmin = useIsAdmin();

  const rawKind = searchParams.get('kind');
  const kind = isSalesDocumentKind(rawKind) ? rawKind : undefined;
  const status = searchParams.get('status') ?? undefined;
  const connectionId = searchParams.get('connectionId') ?? undefined;
  const rawTaxId = searchParams.get('taxId');
  const taxId = isTaxIdFilter(rawTaxId) ? rawTaxId : undefined;

  const issuedFrom = searchParams.get('issuedFrom') || undefined;
  const issuedTo = searchParams.get('issuedTo') || undefined;
  const issuedFromIso = issuedFrom ? `${issuedFrom}T00:00:00.000Z` : undefined;
  const issuedToIso = issuedTo ? `${issuedTo}T23:59:59.999Z` : undefined;

  // Search is debounced BEFORE it ever reaches the query or the URL (#3309
  // review, IMPORTANT): typing "order id, document number..." fires neither a
  // request nor a history entry per keystroke. `searchInput` is the input's
  // live value; `search` (what the query and `hasFilters` read) only catches
  // up once typing pauses for SEARCH_DEBOUNCE_MS.
  const [searchInput, setSearchInput] = useState(searchParams.get('search') ?? '');
  const search = useDebouncedValue(searchInput, SEARCH_DEBOUNCE_MS) || undefined;

  const filters = { kind, status, connectionId, taxId, search, issuedFrom: issuedFromIso, issuedTo: issuedToIso };

  // Cursor stack — index 0 is "no cursor" (first page). Reset whenever a
  // filter changes (setFilter clears it, or the search-debounce effect
  // below), since a keyset walk is only valid for the filter set it was
  // fetched under.
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const currentCursor = cursorStack[cursorStack.length - 1];

  const query = useSalesDocumentsListQuery(filters, { limit: PAGE_SIZE, cursor: currentCursor });

  const connectionsQuery = useConnectionsQuery();
  const connections = useMemo(() => connectionsQuery.data ?? [], [connectionsQuery.data]);
  const connectionsById = useMemo(
    () => new Map(connections.map((c) => [c.id, { name: c.name, status: c.status }])),
    [connections],
  );
  const connectionNames = useMemo(() => new Map(connections.map((c) => [c.id, c.name])), [connections]);

  function setFilter(key: string, value: string): void {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
    setCursorStack([]);
  }

  // `status` is scoped to the vocabulary `kind` selects (see `statusOptionsForKind`),
  // so narrowing `kind` can leave a previously-picked `status` unmatchable by
  // either vocabulary. Clear it in the same update rather than leaving a stale
  // value that would silently return zero rows with no visible cause.
  function setKindFilter(value: string): void {
    const nextKind = isSalesDocumentKind(value) ? value : undefined;
    const validStatuses = statusOptionsForKind(nextKind);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('kind', value);
      else next.delete('kind');
      const currentStatus = next.get('status');
      if (currentStatus && !validStatuses.includes(currentStatus)) next.delete('status');
      return next;
    });
    setCursorStack([]);
  }

  // Search stays in the toolbar, so clearing the panel leaves it alone.
  function clearPanelFilters(): void {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const key of ['kind', 'status', 'connectionId', 'taxId', 'issuedFrom', 'issuedTo']) next.delete(key);
      return next;
    });
    setCursorStack([]);
  }

  // Syncs the debounced search value to the URL (shareable/bookmarkable,
  // like every other filter here) and resets the cursor stack for it — once
  // per debounce settle, not once per keystroke. `replace: true` so a typed
  // search term never spams Back with one entry per pause.
  useEffect(() => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (search) next.set('search', search);
        else next.delete('search');
        return next;
      },
      { replace: true },
    );
    setCursorStack([]);
    // Deliberately depends only on `search` (the debounced value). `setSearchParams`
    // is a `useCallback` that changes identity with `searchParams` (#3309 review,
    // SUGGESTION) — omitting it from the deps is still correct because React always
    // runs the LATEST closure when `search` changes, so there's no staleness; the
    // real reason it's omitted is that including it would re-run this effect once
    // per URL change and defeat the whole point of debouncing.
  }, [search]);

  function goNext(): void {
    const next = query.data?.nextCursor;
    if (next) setCursorStack((prev) => [...prev, next]);
  }

  function goPrev(): void {
    setCursorStack((prev) => prev.slice(0, -1));
  }

  const registry = useMemo(() => {
    const renderAmount = (item: SalesDocumentListItem): ReactElement => {
      if (!item.amount) return <EmptyValue />;
      // `formatAmount` (#3309 review, SUGGESTION), not a hardcoded
      // `.toFixed(2)`: a bare two-decimal render is wrong for a zero-decimal
      // currency (JPY) and short a digit for a three-decimal one (KWD).
      return <span className="mono-text tabular">{format.money(item.amount.value, item.amount.currency)}</span>;
    };
    return createSalesDocumentsListRegistry(
      copy,
      {
        order: (item): ReactNode => <OrderIdentityCell orderId={item.orderId} />,
        kind: (item): ReactNode => (
          <span className="invoice-document-cell">
            <DocumentKindGlyph kind={item.document.kind} />
            <span>{kindLabels[item.document.kind] ?? item.document.kind}</span>
          </span>
        ),
        status: (item): ReactNode => (
          <SalesDocumentListCell
            orderId={item.orderId}
            document={item.document}
            otherRecordCount={item.otherRecordCount}
            connectionNames={connectionNames}
          />
        ),
        amount: renderAmount,
        connection: (item): ReactNode => (
          <ConnectionCell
            connectionId={item.connectionId}
            connection={connectionsById.get(item.connectionId) ?? null}
            loading={connectionsQuery.isLoading}
          />
        ),
        created: (item): ReactNode => <TimeDisplay iso={item.document.identity.createdAt} format="date" />,
      },
      {
        isKind: (raw) => isSalesDocumentKind(raw),
        isTaxId: (raw) => isTaxIdFilter(raw),
      },
    );
  }, [copy, kindLabels, connectionNames, connectionsById, connectionsQuery.isLoading, format]);
  const view = useListView<SalesDocumentListItem>({ registry, pageTitle: copy.title });
  const columns = view.toColumns();

  // A different view is a different result set, and a keyset walk is only valid
  // for the filters it was fetched under; the cursor never belongs to a view.
  const viewKey = view.activeView.id;
  useEffect(() => {
    setCursorStack([]);
  }, [viewKey]);

  const hasFilters = Boolean(kind || status || connectionId || taxId || search || issuedFrom || issuedTo);
  const items = query.data?.items ?? [];

  return (
    <PageLayout
      eyebrow={copy.eyebrow}
      title={copy.title}
      actions={
        <div className="toolbar__group">
          {/* Admin-only because the routing page is (#3656): anyone else would
              click through to "Admin role required". */}
          {isAdmin ? (
            <Link className="button button--secondary" to="/settings/sales-documents">
              {copy.manageRouting}
            </Link>
          ) : null}
          {/* Bulk actions (batch retry, bulk issue) live only on the per-kind
              `/invoices` list today — see the file header — so this stays
              reachable rather than silently dropped. */}
          <Link className="button button--secondary" to="/invoices">
            {copy.manageInvoices}
          </Link>
        </div>
      }
    >
      <ListToolbar
        search={
          <ListSearch
            label={copy.filters.search}
            placeholder={copy.filters.searchPlaceholder}
            value={searchInput}
            onChange={setSearchInput}
          />
        }
        filters={
          <ListFilters
            activeCount={[kind, status, connectionId, taxId, issuedFrom || issuedTo].filter(Boolean).length}
            onClearAll={clearPanelFilters}
          >
            <RadioFilterSection<ConcreteDocumentKind>
              title={copy.filters.kindSection}
              anyLabel={copy.filters.allKinds}
              value={kind ?? null}
              options={CONCRETE_DOCUMENT_KIND_VALUES.map((k) => ({ value: k, label: kindLabels[k] ?? k }))}
              onChange={(value) => { setKindFilter(value ?? ''); }}
              defaultOpen
            />
            <RadioFilterSection
              title={copy.filters.statusSection}
              anyLabel={copy.filters.allStatuses}
              value={status ?? null}
              options={statusOptionsForKind(kind).map((s) => ({ value: s, label: statusLabels[s] ?? s }))}
              onChange={(value) => { setFilter('status', value ?? ''); }}
              defaultOpen
            />
            <RadioFilterSection
              title={copy.filters.connectionSection}
              anyLabel={copy.filters.allConnections}
              value={connectionId ?? null}
              options={connections.map((c) => ({ value: c.id, label: c.name }))}
              onChange={(value) => { setFilter('connectionId', value ?? ''); }}
            />
            <RadioFilterSection<'with' | 'without'>
              title={copy.filters.taxIdSection}
              anyLabel={copy.filters.allTaxIds}
              value={taxId ?? null}
              options={[
                { value: 'with', label: copy.filters.withTaxId },
                { value: 'without', label: copy.filters.withoutTaxId },
              ]}
              onChange={(value) => { setFilter('taxId', value ?? ''); }}
            />
            <FilterSection
              title={copy.filters.issuedSection}
              summary={[issuedFrom, issuedTo].filter(Boolean).join(' - ') || copy.filters.issuedAny}
              active={Boolean(issuedFrom || issuedTo)}
              defaultOpen={Boolean(issuedFrom || issuedTo)}
            >
              <FilterRange
                rows={[
                  {
                    label: copy.filters.from,
                    control: (
                      <Input
                        type="date"
                        aria-label={copy.filters.issuedFrom}
                        value={issuedFrom ?? ''}
                        onChange={(e) => setFilter('issuedFrom', e.target.value)}
                      />
                    ),
                  },
                  {
                    label: copy.filters.to,
                    control: (
                      <Input
                        type="date"
                        aria-label={copy.filters.issuedTo}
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
      <ViewDialogs {...view.dialogs} />

      {query.isLoading ? (
        <DataTableSkeleton columns={columns} label={copy.loading} />
      ) : query.error ? (
        <ErrorState
          title={copy.loadError}
          message={describeApiError(query.error, 'sales-documents')}
          action={<Button onClick={() => void query.refetch()}>{copy.retry}</Button>}
        />
      ) : items.length === 0 && cursorStack.length > 0 ? (
        // Reached only by clicking Next off a loaded table (#3309 review,
        // BLOCKING 2) — the backend's keyset walk can legitimately answer
        // an empty page carrying no `nextCursor` (the walk's true last
        // page), and NOT because the operator has no documents. Rendering
        // the never-issued copy here would be a false claim about their
        // data on the exact screen where they were just reading it.
        // `liveRegion` stays at the default "polite": this is a transition
        // from a prior loaded table, not an initial-load landing.
        <EmptyState
          title={copy.end.title}
          message={copy.end.message}
          action={<Button onClick={goPrev}>{copy.end.back}</Button>}
        />
      ) : items.length === 0 ? (
        <EmptyState
          // "off" only for the true virgin landing (no filters, first page —
          // nothing to transition from); every other empty arm here is
          // reached from a prior loaded table and keeps the "polite" default.
          liveRegion={hasFilters ? undefined : 'off'}
          title={copy.empty.title}
          message={hasFilters ? copy.empty.filtered : copy.empty.none}
        />
      ) : (
        <>
          <DataTable
            caption={copy.title}
            columns={columns}
            rows={[...items]}
            rowKey={(item) => `${item.document.kind}:${item.document.identity.recordId}`}
          />

          <div className="pagination">
            <span className="text-muted">
              {interpolate(copy.showing, { count: format.number(items.length) })}
            </span>
            <div className="pagination__actions">
              <Button disabled={cursorStack.length === 0} onClick={goPrev}>
                {copy.previous}
              </Button>
              <Button disabled={!query.data?.nextCursor} onClick={goNext}>
                {copy.next}
              </Button>
            </div>
          </div>
        </>
      )}
    </PageLayout>
  );
}
