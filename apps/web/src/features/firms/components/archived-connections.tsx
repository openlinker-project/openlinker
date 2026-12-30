/**
 * Archived Connections
 *
 * What `?status=archived` shows: every archived connection, whose it was, since
 * when it lies here, and the way to bring it back. The filters and the order
 * live in the address. A link under the firms leads here.
 *
 * @module features/firms/components
 */
import { useMemo, type CSSProperties, type ReactElement, type ReactNode } from 'react';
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
import { usePlatforms } from '../../../shared/plugins';
import { SearchableSelect } from '../../../shared/ui/searchable-select';
import {
  ConnectionChip,
  FirmTagsContext,
  RestoreConnectionButton,
  firmColorVars,
  useConnectionsQuery,
  type Connection,
  type FirmTag,
} from '../../connections';
import { useFirmCopy } from '../hooks/use-firm-copy';
import { useFirmsQuery } from '../hooks/use-firms-query';
import {
  DEFAULT_ARCHIVE_SORT,
  NO_FIRM,
  archiveRows,
  readArchiveSort,
  type ArchiveSortKey,
} from '../lib/archive-view';

export function ArchivedConnections({ canWrite }: { canWrite: boolean }): ReactElement {
  const { copy, plural, platformName } = useFirmCopy();
  const list = useMessages('connections').connectionsListPage;
  const { common } = useMessages('ui');
  const words = copy.archive;
  const [params, setParams] = useSearchParams();
  const query = useConnectionsQuery({ status: 'archived' });
  const firms = useFirmsQuery().data;
  const platforms = usePlatforms();
  const connections = query.data;

  const { firmNames, tags } = useMemo(() => {
    const byFirm = new Map(
      (firms ?? []).map((firm): [string, FirmTag] => [
        firm.id,
        { name: firm.name ?? copy.page.myFirm, style: firmColorVars(firm.color) as CSSProperties },
      ])
    );
    return {
      firmNames: new Map([...byFirm].map(([id, { name }]) => [id, name])),
      // The shell knows the tags of live connections only.
      tags: new Map(
        (connections ?? []).flatMap(({ id, firmId }): [string, FirmTag][] => {
          const tag = firmId ? byFirm.get(firmId) : undefined;
          return tag ? [[id, tag]] : [];
        })
      ),
    };
  }, [firms, connections, copy.page.myFirm]);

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
  const filter = {
    search: params.get('search') ?? '',
    platformType: params.get('platformType') ?? '',
    firmId: params.get('firmId') ?? '',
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

  const rows = archiveRows(query.data, filter, sort, firmNames);
  const platformTypes = [...new Set(query.data.map((c) => c.platformType))].sort((a, b) =>
    platformName(a).localeCompare(platformName(b))
  );
  const clear = (): void => set({ search: '', platformType: '', firmId: '' });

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
  const firmOf = (c: Connection): ReactElement =>
    c.firmId ? (
      <span>{firmNames.get(c.firmId)}</span>
    ) : (
      <span className="a-none">{words.noFirm}</span>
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
    { id: 'firm', header: words.firm, cell: firmOf, sortable: true },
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
    <FirmTagsContext.Provider value={tags}>
      <ListToolbar
        className="a-tools"
        search={
          <div className="list-search">
            <span className="list-search__glyph" aria-hidden="true">
              ⌕
            </span>
            <Input
              type="search"
              aria-label={words.search}
              placeholder={words.search}
              value={filter.search}
              onChange={(event) => set({ search: event.target.value })}
            />
          </div>
        }
        filters={
          <>
            <SearchableSelect
              aria-label={words.firm}
              value={filter.firmId}
              onChange={(event) => set({ firmId: event.target.value })}
            >
              <option value="">{copy.page.allFirms}</option>
              {[...firmNames].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
              {query.data.some((c) => !c.firmId) && <option value={NO_FIRM}>{words.noFirm}</option>}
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
                <dt>{words.firm}</dt>
                <dd>{firmOf(c)}</dd>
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
    </FirmTagsContext.Provider>,
    plural(query.data.length, words.count)
  );
}

/** Under the firms: the archive, when something is in it, and what can be connected at all. */
export function ConnectionLinks(): ReactElement {
  const { archived } = useMessages('firms').page;
  const integrations = useMessages('adapters').adaptersCatalogPage.title;
  const count = useConnectionsQuery({ status: 'archived' }).data?.length ?? 0;
  return (
    <p className="a-link">
      {count > 0 && (
        <Link className="c-link" to="/connections?status=archived">
          {interpolate(archived, { n: count })}
        </Link>
      )}
      <Link className="c-link" to="/adapters">
        {integrations}
      </Link>
    </p>
  );
}
