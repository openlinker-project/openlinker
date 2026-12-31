/**
 * Archived Connections
 *
 * What `?status=archived` shows: every archived connection, whose it was, since
 * when it lies here, and the way to bring it back. The filters and the order
 * live in the address. A link under the sales spaces leads here.
 *
 * @module features/sales-spaces/components
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  Input,
  ListToolbar,
  LoadingState,
  PageLayout,
  TimeDisplay,
  type DataTableColumn,
} from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useMessages } from '../../../shared/i18n';
import { useDebouncedValue } from '../../../shared/hooks/use-debounced-value';
import { useGuide } from '../../../shared/ui/guide-drawer';
import { usePlatforms } from '../../../shared/plugins';
import { SearchableSelect } from '../../../shared/ui/searchable-select';
import {
  ConnectionChip,
  SalesSpaceTagsContext,
  RestoreConnectionButton,
  salesSpaceColorVars,
  useConnectionsQuery,
  type Connection,
  type SalesSpaceTag,
} from '../../connections';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import { useSalesSpacesQuery } from '../hooks/use-sales-spaces-query';
import {
  DEFAULT_ARCHIVE_SORT,
  NO_SALES_SPACE,
  archiveRows,
  readArchiveSort,
  type ArchiveSortKey,
} from '../lib/archive-view';

const SEARCH_DEBOUNCE_MS = 300;

export function ArchivedConnections({ canWrite }: { canWrite: boolean }): ReactElement {
  const { copy, plural, platformName } = useSalesSpaceCopy();
  const list = useMessages('connections').connectionsListPage;
  const { common } = useMessages('ui');
  const words = copy.archive;
  const [params, setParams] = useSearchParams();
  const query = useConnectionsQuery({ status: 'archived' });
  const salesSpaces = useSalesSpacesQuery().data;
  const platforms = usePlatforms();
  const connections = query.data;

  const { salesSpaceNames, tags } = useMemo(() => {
    const bySalesSpace = new Map(
      (salesSpaces ?? []).map((salesSpace): [string, SalesSpaceTag] => [
        salesSpace.id,
        {
          name: salesSpace.name ?? copy.page.mySalesSpace,
          style: salesSpaceColorVars(salesSpace.color) as CSSProperties,
        },
      ])
    );
    return {
      salesSpaceNames: new Map([...bySalesSpace].map(([id, { name }]) => [id, name])),
      // The shell knows the tags of live connections only.
      tags: new Map(
        (connections ?? []).flatMap(({ id, salesSpaceId }): [string, SalesSpaceTag][] => {
          const tag = salesSpaceId ? bySalesSpace.get(salesSpaceId) : undefined;
          return tag ? [[id, tag]] : [];
        })
      ),
    };
  }, [salesSpaces, connections, copy.page.mySalesSpace]);

  const set = (change: Record<string, string>): void =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old);
        for (const [name, value] of Object.entries(change)) {
          if (value) next.set(name, value);
          else next.delete(name);
        }
        return next;
      },
      { replace: true, preventScrollReset: true }
    );
  // The list follows what is typed at once; the address follows when the typing stops.
  const asksFor = params.get('search') ?? '';
  const [typed, setTyped] = useState(asksFor);
  const settled = useDebouncedValue(typed, SEARCH_DEBOUNCE_MS);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== field.current) setTyped(asksFor);
  }, [asksFor]);
  useEffect(() => {
    if (settled !== asksFor) set({ search: settled });
  }, [settled]);
  const filter = {
    search: typed,
    platformType: params.get('platformType') ?? '',
    salesSpaceId: params.get('salesSpaceId') ?? '',
  };
  const sort = readArchiveSort(params.get('sort'));
  const page = (children: ReactNode, description?: string): ReactElement => (
    <div className="c-page">
      <PageLayout
        backTo={{ to: '/connections', label: copy.page.title }}
        title={words.title}
        description={description}
      >
        {children}
      </PageLayout>
    </div>
  );

  if (query.isPending) {
    return page(<LoadingState title={list.loading.title} message={list.loading.message} />);
  }
  if (query.error) {
    return page(
      <ErrorState
        title={list.error.title}
        message={describeApiError(query.error, 'connections')}
        action={<Button onClick={() => void query.refetch()}>{common.retry}</Button>}
      />
    );
  }
  if (query.data.length === 0) {
    return page(<EmptyState title={words.empty} message={words.emptyHint} />);
  }

  const rows = archiveRows(query.data, filter, sort, salesSpaceNames);
  const platformTypes = [...new Set(query.data.map((c) => c.platformType))].sort((a, b) =>
    platformName(a).localeCompare(platformName(b))
  );
  const clear = (): void => {
    setTyped('');
    set({ search: '', platformType: '', salesSpaceId: '' });
  };

  const chip = (c: Connection): ReactElement => (
    <ConnectionChip
      connectionId={c.id}
      name={c.name}
      channel={{
        platformType: c.platformType,
        label: platforms.find((p) => p.platformType === c.platformType)?.displayName ?? null,
      }}
    />
  );
  const salesSpaceOf = (c: Connection): ReactElement =>
    c.salesSpaceId ? (
      <span>{salesSpaceNames.get(c.salesSpaceId)}</span>
    ) : (
      <span className="a-none">{words.noSalesSpace}</span>
    );
  const archived = (c: Connection): ReactElement =>
    c.statusChangedAt ? (
      <TimeDisplay iso={c.statusChangedAt} format="date" />
    ) : (
      <span className="a-none">{words.noDate}</span>
    );
  const restore = (c: Connection): ReactNode =>
    canWrite && <RestoreConnectionButton connection={c} tone="secondary" />;

  const columns: DataTableColumn<Connection>[] = [
    { id: 'name', header: words.connection, cell: chip, sortable: true, width: '32%' },
    {
      id: 'platform',
      header: words.platform,
      cell: (c) => platformName(c.platformType),
      hideBelow: 1280,
    },
    { id: 'sales-space', header: words.salesSpace, cell: salesSpaceOf, sortable: true },
    { id: 'archivedAt', header: words.archivedAt, cell: archived, sortable: true },
    {
      id: 'createdAt',
      header: words.createdAt,
      cell: (c) => <TimeDisplay iso={c.createdAt} format="date" />,
      sortable: true,
      hideBelow: 1024,
    },
    ...(canWrite ? [{ id: 'restore', header: '', cell: restore, align: 'right' as const }] : []),
  ];

  return page(
    <SalesSpaceTagsContext.Provider value={tags}>
      <ListToolbar
        className="a-tools"
        search={
          <div className="list-search">
            <span className="list-search__glyph" aria-hidden="true">
              ⌕
            </span>
            <Input
              ref={field}
              type="search"
              aria-label={words.search}
              placeholder={words.search}
              value={filter.search}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
        }
        filters={
          <>
            <SearchableSelect
              aria-label={words.salesSpace}
              value={filter.salesSpaceId}
              onChange={(event) => set({ salesSpaceId: event.target.value })}
            >
              <option value="">{copy.page.allSalesSpaces}</option>
              {[...salesSpaceNames].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
              {query.data.some((c) => !c.salesSpaceId) && (
                <option value={NO_SALES_SPACE}>{words.noSalesSpace}</option>
              )}
            </SearchableSelect>
            <SearchableSelect
              aria-label={words.platform}
              value={filter.platformType}
              onChange={(event) => set({ platformType: event.target.value })}
            >
              <option value="">{words.allPlatforms}</option>
              {platformTypes.map((type) => (
                <option key={type} value={type}>
                  {platformName(type)}
                </option>
              ))}
            </SearchableSelect>
          </>
        }
      />
      <DataTable
        caption={words.title}
        columns={columns}
        rows={rows}
        rowKey={(c) => c.id}
        manualSorting
        sort={[{ id: sort.key, desc: sort.desc }]}
        onSortChange={(change) => {
          const now = [{ id: sort.key as string, desc: sort.desc }];
          const [next] = typeof change === 'function' ? change(now) : change;
          const { key, desc } = next
            ? { key: next.id as ArchiveSortKey, desc: next.desc }
            : DEFAULT_ARCHIVE_SORT;
          set({ sort: `${key}:${desc ? 'desc' : 'asc'}` });
        }}
        cardView={{
          title: chip,
          summary: (c) => (
            <dl className="a-facts">
              <div>
                <dt>{words.salesSpace}</dt>
                <dd>{salesSpaceOf(c)}</dd>
              </div>
              <div>
                <dt>{words.archivedAt}</dt>
                <dd>{archived(c)}</dd>
              </div>
            </dl>
          ),
          actions: canWrite ? restore : undefined,
        }}
        emptyState={
          <EmptyState
            title={list.empty.title}
            message={list.empty.filtered}
            action={
              <Button tone="secondary" onClick={clear}>
                {copy.page.clear}
              </Button>
            }
          />
        }
      />
    </SalesSpaceTagsContext.Provider>,
    plural(query.data.length, words.count)
  );
}

/** Under the sales spaces: the archive, when something is in it, what can be connected at all, and how it works. */
export function ConnectionLinks(): ReactElement {
  const { page, help } = useMessages('sales-spaces');
  const openGuide = useGuide();
  const integrations = useMessages('adapters').adaptersCatalogPage.title;
  const count = useConnectionsQuery({ status: 'archived' }).data?.length ?? 0;
  return (
    <p className="a-link">
      {count > 0 && (
        <Link className="c-link" to="/connections?status=archived">
          {interpolate(page.archived, { n: count })}
        </Link>
      )}
      <Link className="c-link" to="/adapters">
        {integrations}
      </Link>
      <button type="button" className="c-link" onClick={() => openGuide?.(null)}>
        {help.open}
      </button>
    </p>
  );
}
