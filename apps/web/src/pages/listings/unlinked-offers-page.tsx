/**
 * Offers without a product (`/listings/unlinked`, #4749)
 *
 * The marketplace offers an offer scan read and could not link, with the reason,
 * and the way to link one by hand. Filters and the page live in the URL.
 *
 * @module apps/web/src/pages/listings
 */
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Button,
  DataTable,
  EmptyState,
  EmptyValue,
  ErrorState,
  ListPagination,
  ListToolbar,
  PageLayout,
  type DataTableColumn,
} from '@openlinker/ui';
import { ConnectionCell, useConnectionsQuery } from '../../features/connections';
import { UNLINKED_OFFER_REASONS } from '../../features/listings/api/unlinked-offers.types';
import type { UnlinkedOffer, UnlinkedOfferReason } from '../../features/listings/api/unlinked-offers.types';
import { LinkOfferDialog } from '../../features/listings/components/link-offer-dialog';
import { useUnlinkedOffersQuery } from '../../features/listings/hooks/use-unlinked-offers-queries';
import { describeApiError } from '../../shared/api/describe-api-error';
import { usePermission } from '../../shared/auth/use-permission';
import { useDebouncedValue } from '../../shared/hooks/use-debounced-value';
import { useMessages } from '../../shared/i18n';
import { DataTableSkeleton } from '../../shared/ui/data-table-skeleton';
import { ListFilters, ListSearch, RadioFilterSection } from '../../shared/ui/list-filters-panel';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;

function isReason(value: string | null): value is UnlinkedOfferReason {
  return (UNLINKED_OFFER_REASONS as readonly string[]).includes(value ?? '');
}

export function UnlinkedOffersPage(): ReactElement {
  const copy = useMessages('listings').unlinkedOffersPage;
  const canLink = usePermission('listings:write');
  const [searchParams, setSearchParams] = useSearchParams();
  const connectionId = searchParams.get('connectionId') ?? '';
  const reasonParam = searchParams.get('reason');
  const reason = isReason(reasonParam) ? reasonParam : null;
  const includeEnded = searchParams.get('ended') === 'true';
  const search = searchParams.get('search') ?? '';
  const offset = Math.max(0, Number(searchParams.get('offset')) || 0);

  const [searchInput, setSearchInput] = useState(search);
  const debouncedSearch = useDebouncedValue(searchInput, SEARCH_DEBOUNCE_MS);
  const [linking, setLinking] = useState<UnlinkedOffer | null>(null);

  const setParams = (patch: Record<string, string | null>, replace = false): void => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (!('offset' in patch)) next.delete('offset');
        for (const [key, value] of Object.entries(patch)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace },
    );
  };

  useEffect(() => {
    if (debouncedSearch !== search) setParams({ search: debouncedSearch }, true);
    // Only a settled keystroke writes the URL.
  }, [debouncedSearch]);

  const query = useUnlinkedOffersQuery(
    {
      ...(connectionId ? { connectionId } : {}),
      ...(reason ? { reason } : {}),
      ...(search ? { search } : {}),
      ...(includeEnded ? { includeEnded } : {}),
    },
    { limit: PAGE_SIZE, offset },
  );
  const rows = query.data?.items ?? [];

  const connectionsQuery = useConnectionsQuery();
  const connections = useMemo(() => connectionsQuery.data ?? [], [connectionsQuery.data]);
  const connectionsById = useMemo(() => new Map(connections.map((c) => [c.id, c])), [connections]);
  const channels = connections.filter((c) => c.enabledCapabilities.includes('OfferManager'));

  const activeFilters = [connectionId, reason, includeEnded ? 'ended' : ''].filter(Boolean).length;
  const filtered = activeFilters > 0 || search !== '';
  const clearFilters = (): void => {
    setSearchInput('');
    setSearchParams(new URLSearchParams());
  };

  const reasonText = (offer: UnlinkedOffer): { label: string; hint: string } =>
    isReason(offer.reason) ? copy.reasons[offer.reason] : copy.reasons.unknown;
  const linkButton = (offer: UnlinkedOffer): ReactElement | null =>
    canLink ? (
      <Button
        tone="secondary"
        className="button--sm"
        onClick={() => {
          setLinking(offer);
        }}
      >
        {copy.link}
      </Button>
    ) : null;
  const reasonCell = (offer: UnlinkedOffer): ReactElement => {
    const { label, hint } = reasonText(offer);
    return (
      <span className="unlinked-offer__reason">
        <span>{label}</span>
        <span className="muted-text">
          {hint}
          {offer.reason === 'catalogue_not_set' ? (
            <>
              {' '}
              <Link to={`/connections/${encodeURIComponent(offer.connectionId)}`}>
                {copy.openConnection}
              </Link>
            </>
          ) : null}
        </span>
      </span>
    );
  };

  const columns: DataTableColumn<UnlinkedOffer>[] = [
    {
      id: 'offer',
      header: copy.columns.offer,
      cell: (offer) => (
        <span className="unlinked-offer__name">
          {offer.name ? <span>{offer.name}</span> : null}
          <span className="mono-text muted-text">{offer.externalOfferId}</span>
        </span>
      ),
    },
    {
      id: 'channel',
      header: copy.columns.channel,
      hideBelow: 1024,
      cell: (offer) => (
        <ConnectionCell
          connectionId={offer.connectionId}
          connection={connectionsById.get(offer.connectionId) ?? null}
          loading={connectionsQuery.isLoading}
          showId={false}
        />
      ),
    },
    {
      id: 'sku',
      header: copy.columns.sku,
      cell: (offer) => (offer.sku ? <span className="mono-text">{offer.sku}</span> : <EmptyValue />),
    },
    {
      id: 'barcode',
      header: copy.columns.barcode,
      hideBelow: 1024,
      cell: (offer) =>
        offer.barcode ? <span className="mono-text">{offer.barcode}</span> : <EmptyValue />,
    },
    { id: 'reason', header: copy.columns.reason, cell: reasonCell },
    ...(canLink ? [{ id: 'link', header: copy.columns.action, cell: linkButton }] : []),
  ];

  return (
    <PageLayout title={copy.title} description={copy.description}>
      <ListToolbar
        search={
          <ListSearch
            label={copy.filters.searchLabel}
            placeholder={copy.filters.searchPlaceholder}
            value={searchInput}
            onChange={setSearchInput}
          />
        }
        filters={
          <ListFilters activeCount={activeFilters} onClearAll={clearFilters}>
            <RadioFilterSection
              title={copy.filters.channel}
              anyLabel={copy.filters.anyChannel}
              value={connectionId || null}
              options={channels.map((c) => ({ value: c.id, label: c.name }))}
              onChange={(value) => {
                setParams({ connectionId: value });
              }}
              defaultOpen
            />
            <RadioFilterSection
              title={copy.filters.reason}
              anyLabel={copy.filters.anyReason}
              value={reason}
              options={UNLINKED_OFFER_REASONS.map((value) => ({
                value,
                label: copy.reasons[value].label,
              }))}
              onChange={(value) => {
                setParams({ reason: value });
              }}
              defaultOpen
            />
            <RadioFilterSection
              title={copy.filters.ended}
              anyLabel={copy.filters.hideEnded}
              value={includeEnded ? 'true' : null}
              options={[{ value: 'true', label: copy.filters.showEnded }]}
              onChange={(value) => {
                setParams({ ended: value });
              }}
            />
          </ListFilters>
        }
      />

      {query.isPending ? (
        <DataTableSkeleton columns={columns} label={copy.loading} />
      ) : query.error ? (
        <ErrorState
          title={copy.errorTitle}
          message={describeApiError(query.error, 'listings')}
          action={
            <Button
              onClick={() => {
                void query.refetch();
              }}
            >
              {copy.retry}
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={filtered ? copy.empty.filteredTitle : copy.empty.title}
          message={filtered ? copy.empty.filtered : copy.empty.none}
          action={
            filtered ? (
              <Button onClick={clearFilters}>{copy.empty.clearFilters}</Button>
            ) : (
              <Link className="button button--primary" to="/listings">
                {copy.empty.backToListings}
              </Link>
            )
          }
        />
      ) : (
        <>
          <DataTable
            caption={copy.title}
            columns={columns}
            rows={rows}
            rowKey={(offer) => offer.id}
            cardView={{
              title: (offer) => offer.name ?? offer.externalOfferId,
              subtitle: (offer) => (
                <>
                  <span className="mono-text">{offer.externalOfferId}</span>{' '}
                  {connectionsById.get(offer.connectionId)?.name}
                </>
              ),
              summary: reasonCell,
              actions: canLink ? linkButton : undefined,
            }}
          />
          <ListPagination
            offset={offset}
            limit={PAGE_SIZE}
            rowCount={rows.length}
            total={query.data?.total ?? null}
            totalState="known"
            showTotalLoader={false}
            onOffsetChange={(next) => {
              setParams({ offset: next > 0 ? String(next) : null });
            }}
          />
        </>
      )}

      {linking ? (
        <LinkOfferDialog
          key={linking.id}
          offer={linking}
          channelName={connectionsById.get(linking.connectionId)?.name ?? copy.theChannel}
          onClose={() => {
            setLinking(null);
          }}
        />
      ) : null}
    </PageLayout>
  );
}
