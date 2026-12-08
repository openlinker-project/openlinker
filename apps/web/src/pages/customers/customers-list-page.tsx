/**
 * Customers List Page
 *
 * #2093 (epic #2086) — the list leads with a person instead of an identifier:
 *   - `Customer` is now the FIRST column: first + last name, falling back to the
 *     email hash when the projection carries no name.
 *
 *     A nameless row is NOT evidence of `OL_STORE_PII=false`. Identity
 *     resolution creates every projection with `firstName`/`lastName` null
 *     (`customer-identity-resolver.service.ts`), and the names are backfilled
 *     later, only if an order for that customer carries a shipping or billing
 *     name (`order-customer-projection-updater.service.ts`). So a nameless row
 *     is routine on a fully PII-enabled deployment too, and the fallback's
 *     qualifier states the row-level fact ("No name recorded") rather than
 *     asserting a deployment setting the row cannot observe.
 *   - The standalone `Email Hash` column is gone — deliberately. The hash is the
 *     name's fallback here and stays in full on the customer detail page.
 *   - `Customer ID` renders a `CopyableId` with the SHORTENED id (Copy still
 *     writes the full one).
 *   - `Last Source` printed a bare connection UUID because the page held no
 *     connections read at all; it is now the shared `ConnectionCell` (#2027) fed
 *     from ONE batched `useConnectionsQuery()` — never one request per row.
 *     No adornment: the column header already says what the connection is, and
 *     the mockup's frame 03 specifies Customers as the no-adornment caller.
 *
 * The page adds no Orders column: it has none today and the order count lives on
 * the customer detail page's tab heading (#1996, frame 07).
 *
 * @module apps/web/src/pages/customers
 */
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, CopyableId, DataTable, EmptyState, EmptyValue, ErrorState, Input, ListPagination, PageLayout, shortenId, TimeDisplay } from '@openlinker/ui';
import { DataTableSkeleton } from '../../shared/ui/data-table-skeleton';
import { useDebouncedValue } from '../../shared/hooks/use-debounced-value';
import {
  ConnectionCell,
  readConnectionEnvironment,
  useConnectionsQuery,
} from '../../features/connections';
import type { Connection, ConnectionChipChannel } from '../../features/connections';
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../features/mappings';
import { usePlatforms } from '../../shared/plugins';
import { useCustomerRowsQuery } from '../../features/customers/hooks/use-customers-query';
import { useCustomersTotal } from '../../features/customers/hooks/use-customers-total';
import type { CustomerFilters, CustomerProjection } from '../../features/customers/api/customers.types';
import { createCustomersListRegistry } from '../../features/customers/lib/customers.list-config';
import {
  ColumnsPanel,
  EditedBar,
  RepairBanner,
  ViewDialogs,
  ViewsBar,
  useListView,
  type ViewSort,
} from '../../features/saved-views';
import { interpolate, useMessages } from '../../shared/i18n';
import { describeApiError } from '../../shared/api/describe-api-error';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Sort key for a nameless row. Sorting by the rendered label is right, but the
 * label is then a hash, which scatters nameless rows randomly through the name
 * ordering. A sentinel above every ordinary character clusters them at one end
 * deterministically (last ascending, first descending).
 */
const NAMELESS_SORT_KEY = '\uFFFF';

interface CustomerIdentity {
  label: string;
  /** True when the projection carries no name and the label is the email hash. */
  isHashFallback: boolean;
}

/**
 * Single-sourced customer identity. The desktop column and the mobile card both
 * read it, so the two surfaces cannot drift back to headlining different facts —
 * the card used to headline the raw internal id this issue exists to remove.
 */
function customerIdentity(c: CustomerProjection): CustomerIdentity {
  const name = [c.firstName, c.lastName].filter(Boolean).join(' ').trim();
  return name ? { label: name, isHashFallback: false } : { label: c.emailHash, isHashFallback: true };
}

/**
 * Rows are one server page, sorted here: `GET /customers` takes no sort, so a
 * view's sort orders the page on screen, not the whole list.
 */
function sortCustomers(rows: readonly CustomerProjection[], sort: ViewSort): CustomerProjection[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  const value = (c: CustomerProjection): string => {
    if (sort.key === 'name') {
      const { label, isHashFallback } = customerIdentity(c);
      return isHashFallback ? NAMELESS_SORT_KEY : label;
    }
    return c.lastSeenAt;
  };
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    return x === y ? 0 : (x < y ? -1 : 1) * sign;
  });
}

export function CustomersListPage(): ReactElement {
  const [searchParams, setSearchParams] = useSearchParams();
  const copy = useMessages('customers').customersListPage;
  // Row-level fact, never a deployment claim: a projection is born nameless and
  // is only backfilled once an order carries a shipping/billing name, so this is
  // the common case on a fully PII-enabled deployment (see the file header).
  const namelessLabel = copy.nameless.label;

  const urlSearch = searchParams.get('search') ?? '';
  const urlConnectionId = searchParams.get('lastSourceConnectionId') ?? '';
  const offset = Number(searchParams.get('offset') ?? '0');

  const [searchInput, setSearchInput] = useState(urlSearch);
  const [connectionIdInput, setConnectionIdInput] = useState(urlConnectionId);
  // A view (or Back) rewrites the address under the box; keep the box in step with it.
  useEffect(() => {
    setConnectionIdInput(urlConnectionId);
  }, [urlConnectionId]);
  const debouncedSearch = useDebouncedValue(searchInput, SEARCH_DEBOUNCE_MS);
  const debouncedConnectionId = useDebouncedValue(connectionIdInput, SEARCH_DEBOUNCE_MS);

  const filters: CustomerFilters = {
    search: debouncedSearch || undefined,
    lastSourceConnectionId: debouncedConnectionId || undefined,
  };
  const pagination = { limit: PAGE_SIZE, offset };

  // Two-stage read (#2947): the rows do not wait for a count that cannot stop
  // early under this list's four-column `ILIKE` search.
  const query = useCustomerRowsQuery(filters, pagination);
  const totalStage = useCustomersTotal(filters, query.data);

  // ONE batched read for the whole page (#1996): the `Last connection source`
  // column resolves every row out of this map. Deliberately unfiltered — a
  // `status: 'active'` filter would drop a disabled or errored connection from
  // the map, and the cell would then read "Unknown" for a connection that very
  // much exists, hiding the status note that is the whole point of line 2.
  const connectionsQuery = useConnectionsQuery();
  // `{ name, status }` — that is `ConnectionCellFacts`; supplying only the name
  // leaves the cell's status note unresolved on exactly the batched path the AC
  // demands (#2027). A Map so a miss coalesces to `null` below: `undefined`
  // reads as "resolve it yourself" and silently reinstates a per-row fetch.
  const connectionsById = useMemo(() => {
    const map = new Map<string, Connection>();
    (connectionsQuery.data ?? []).forEach((c) => map.set(c.id, c));
    return map;
  }, [connectionsQuery.data]);
  // The connection pill, as on the products list (#4526). Only for a connection the
  // batched read resolved: an unknown one keeps the plain label and its status.
  const platforms = usePlatforms();
  const channelOf = useMemo(
    () =>
      (connection: Connection | undefined): ConnectionChipChannel | undefined =>
        connection
          ? {
              platformType: connection.platformType,
              label: resolvePlatformLabel(platforms, connection.platformType),
              shortLabel: resolvePlatformShortLabel(platforms, connection.platformType),
              environment: readConnectionEnvironment(connection.config),
            }
          : undefined,
    [platforms]
  );

  const registry = useMemo(
    () =>
      createCustomersListRegistry(copy, {
        customer: (c): ReactNode => {
          const { label, isHashFallback } = customerIdentity(c);
          // A hash alone in a column headed "Customer" reads as a bug, so the
          // fallback states the row-level fact that no name was recorded.
          return isHashFallback ? (
            <span className="customer-identity">
              {/* `aria-hidden` + `title`, not `CopyableId`: this cell IS the row
                  link (`DataTable` linkifies the first cell whenever `rowHref`
                  is set), so its text content is the link's accessible name and
                  a 64-character SHA-256 hex would be spelled out character by
                  character — the same reason the Copy button two columns right
                  says the generic "customer ID". A `CopyableId` here would nest
                  a <button> inside that anchor, which `docs/lessons.md` bans.
                  `title` keeps the full hash reachable for a sighted operator:
                  it is the server-side search key (`emailHash ILIKE`, which
                  this page's own search box accepts), the cell truncates it
                  with an ellipsis, and drag-selecting inside the row anchor
                  starts a link drag rather than a text selection. */}
              <span className="mono-text" title={label} aria-hidden="true">
                {label}
              </span>
              {/* Names the link for a screen reader; the visible qualifier below
                  supplies the rest of the accessible name. */}
              <span className="sr-only">{copy.nameless.srPrefix} </span>
              <span className="text-muted customer-identity__note">{namelessLabel}</span>
            </span>
          ) : (
            <span>{label}</span>
          );
        },
        customerId: (c): ReactNode => {
          const { label, isHashFallback } = customerIdentity(c);
          // Named after the person where there is one; a hash spelled out into a
          // screen reader is worse than the generic phrase (the same rule
          // `ConnectionCell` applies to an unresolved connection).
          return (
            <CopyableId
              id={c.internalCustomerId}
              label={shortenId(c.internalCustomerId)}
              copyLabel={
                isHashFallback
                  ? copy.copyId.copy
                  : interpolate(copy.copyId.copyFor, { name: label })
              }
              copiedLabel={
                isHashFallback
                  ? copy.copyId.copied
                  : interpolate(copy.copyId.copiedFor, { name: label })
              }
            />
          );
        },
        lastSource: (c): ReactNode =>
          c.lastSourceConnectionId ? (
            <ConnectionCell
              connectionId={c.lastSourceConnectionId}
              // `.get()` misses with `undefined`, which the cell reads as
              // "resolve it yourself"; `?? null` keeps it on the batched path.
              connection={connectionsById.get(c.lastSourceConnectionId) ?? null}
              // Without this every row reads "Unknown" until the batched query
              // settles — indistinguishable from a genuinely deleted connection.
              loading={connectionsQuery.isLoading}
              channel={channelOf(connectionsById.get(c.lastSourceConnectionId))}
              showId={false}
            />
          ) : (
            <EmptyValue />
          ),
        lastSeen: (c): ReactNode => <TimeDisplay iso={c.lastSeenAt} format="date" />,
      }),
    [channelOf, connectionsById, connectionsQuery.isLoading, copy, namelessLabel],
  );
  const view = useListView<CustomerProjection>({ registry, pageTitle: copy.title });

  const columns = view.toColumns();
  const rows = useMemo(() => sortCustomers(query.data?.items ?? [], view.sort), [query.data, view.sort]);

  function handleFilterChange(key: string, value: string): void {
    if (key === 'search') setSearchInput(value);
    if (key === 'lastSourceConnectionId') setConnectionIdInput(value);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) {
        next.set(key, value);
      } else {
        next.delete(key);
      }
      next.delete('offset');
      return next;
    });
  }

  function setOffset(next: number): void {
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      if (next === 0) {
        p.delete('offset');
      } else {
        p.set('offset', String(next));
      }
      return p;
    });
  }

  function clearFilters(): void {
    setSearchInput('');
    setConnectionIdInput('');
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('search');
      next.delete('lastSourceConnectionId');
      next.delete('offset');
      return next;
    });
  }

  const filtersActive = Boolean(debouncedSearch || debouncedConnectionId);

  return (
    <PageLayout
      eyebrow={copy.eyebrow}
      title={copy.title}
      description={copy.description}
    >
      <ViewsBar {...view.viewsBar} />

      <div className="toolbar toolbar--compact">
        <Input
          aria-label={copy.filters.searchLabel}
          placeholder={copy.filters.searchPlaceholder}
          value={searchInput}
          onChange={(e) => { handleFilterChange('search', e.target.value); }}
        />
        <Input
          aria-label={copy.filters.connectionLabel}
          placeholder={copy.filters.connectionPlaceholder}
          value={connectionIdInput}
          onChange={(e) => { handleFilterChange('lastSourceConnectionId', e.target.value); }}
        />
        <ColumnsPanel {...view.columnsPanel} />
      </div>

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
          title={copy.error.title}
          message={describeApiError(query.error, 'customers')}
          action={
            <Button onClick={() => { void query.refetch(); }}>{copy.error.retry}</Button>
          }
        />
      ) : (query.data?.items.length ?? 0) === 0 ? (
        <EmptyState
          liveRegion="off"
          title={copy.empty.title}
          message={filtersActive ? copy.empty.filtered : copy.empty.none}
          action={
            filtersActive ? (
              <Button onClick={clearFilters}>{copy.empty.clearFilters}</Button>
            ) : (
              <Link className="button button--primary" to="/orders">
                {copy.empty.browseOrders}
              </Link>
            )
          }
        />
      ) : (
        <>
          <DataTable
            caption={copy.caption}
            // `ConnectionCell` made the Source column the tallest thing on the
            // row (~2 lines), so `.data-table td { vertical-align: middle }`
            // would centre the one-line Customer name against it while the
            // connection name sits on line 1. Per the style guide's heuristic,
            // when another column sets the row height you align the whole row.
            className="customers-table"
            columns={columns}
            rows={rows}
            rowKey={(c) => c.internalCustomerId}
            rowHref={(c) => c.internalCustomerId}
            // The `Customer` cell is the row link, and on a nameless row it is a
            // two-line stack. An inline anchor sizes its :focus-visible ring
            // from its own line-box metrics, which paints a band across the row's
            // middle around a composite (see the style guide's listings
            // carve-out); an atomic inline-level box makes it one fragment.
            rowLinkDisplay="block"
            cardView={{
              // TEXT-ONLY, and it has to be: `DataTableCard` wraps `title` and
              // `subtitle` in the row's own `<Link>` whenever `rowHref` is set,
              // which this table always does. Hosting the desktop renderers here
              // would nest the Copy button and the connection link inside an
              // anchor — invalid, and the clicks would bubble to the card link
              // (#2090 shipped exactly that bug). Same facts, same
              // `customerIdentity` helper, no affordances: the card already
              // navigates to the customer.
              //
              // The nameless row gets its OWN branch rather than reusing the
              // desktop label. `.data-table__card-title` is 13.5px/600 with
              // `word-break: break-word` and no cap, so headlining the label
              // there would print a 64-character hash as a three-line bold hex
              // blob — and it would drop the qualifier the desktop cell exists
              // to supply, restoring exactly the "reads as a bug" state.
              title: (c) => {
                const { label, isHashFallback } = customerIdentity(c);
                return isHashFallback ? namelessLabel : label;
              },
              subtitle: (c) => {
                const { label, isHashFallback } = customerIdentity(c);
                return (
                  <>
                    {isHashFallback ? (
                      <>
                        {/* Shortened, and `title`-carried in full: the hash is
                            the only identity a nameless row has, and it is the
                            server-side search key. */}
                        <span className="mono-text" title={label}>
                          {shortenId(label)}
                        </span>
                        <span aria-hidden="true"> · </span>
                      </>
                    ) : null}
                    <span className="mono-text">{shortenId(c.internalCustomerId)}</span>
                  </>
                );
              },
              meta: (c) => <TimeDisplay iso={c.lastSeenAt} format="date" />,
            }}
          />

          <ListPagination
            offset={offset}
            limit={PAGE_SIZE}
            rowCount={query.data?.items.length ?? 0}
            total={totalStage.total}
            totalState={totalStage.state}
            showTotalLoader={totalStage.showLoader}
            onOffsetChange={setOffset}
          />
        </>
      )}
    </PageLayout>
  );
}
