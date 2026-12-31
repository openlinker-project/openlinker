/**
 * ShopProductLinksTable (#4729)
 *
 * The compared products of a shop, one tab per outcome, each beside what it matches in
 * the catalogue. Clear pairs are linked by selection. An unclear one is linked by picking
 * one of its candidates, when picking can settle it.
 *
 * @module features/connections/components
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  BulkActionBar,
  Button,
  CheckboxCell,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  ListPagination,
  LoadingState,
  type DataTableColumn,
} from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import type { WriteAccess } from '../../../shared/auth/use-permission';
import { useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { StatusTabs } from '../../../shared/ui/status-tabs';
import { useToast } from '../../../shared/ui/toast-provider';
import type {
  ShopProductLinkApproval,
  ShopProductLinkRow,
  ShopProductLinkStatus,
  ShopProductLinkVariant,
} from '../api/connections.types';
import { useShopProductLinkAction } from '../hooks/use-shop-product-link-action';
import { useShopProductLinksPageQuery } from '../hooks/use-shop-product-links-query';

const PAGE_SIZE = 25;
const STATUSES = ['suggested', 'unclear', 'unmatched', 'linked'] as const;
/** Reasons a pick of one candidate can settle. The others would add a second product. */
const PICKABLE = ['several-in-catalogue', 'several-in-shop'];

export function ShopProductLinksTable({
  connectionId,
  checkId,
  counts,
  write,
}: {
  connectionId: string;
  checkId: string;
  counts: Record<ShopProductLinkStatus, number>;
  write: WriteAccess;
}): ReactElement {
  const copy = useMessages('connections').shopProductLinks;
  const format = useFormat();
  const plural = usePlural();
  const { showToast } = useToast();
  // The first tab with something to do, else the products that are done.
  const [status, setStatus] = useState<ShopProductLinkStatus>(
    STATUSES.find((candidate) => candidate !== 'unmatched' && counts[candidate] > 0) ?? 'suggested'
  );
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [toRemove, setToRemove] = useState<ShopProductLinkRow | null>(null);

  const query = useShopProductLinksPageQuery(
    connectionId,
    { status, limit: PAGE_SIZE, offset },
    `${checkId}:${STATUSES.map((id) => counts[id]).join(':')}`
  );
  const approve = useShopProductLinkAction<
    ShopProductLinkApproval[],
    { linked: number; refused: number }
  >(connectionId, (api, links) => api.approveShopProductLinks(connectionId, links));
  const remove = useShopProductLinkAction<string>(connectionId, (api, linkId) =>
    api.removeShopProductLink(connectionId, linkId)
  );

  const rows = query.data ?? [];
  const canWrite = write.visible && !write.demoReadOnly;
  const showError = (error: Error): void =>
    showToast({ tone: 'error', description: describeApiError(error, 'connections') });

  function show(next: ShopProductLinkStatus, nextOffset: number): void {
    setStatus(next);
    setOffset(nextOffset);
    setSelected(new Set());
  }

  function link(links: ShopProductLinkApproval[]): void {
    approve.mutate(links, {
      onError: showError,
      onSuccess: ({ linked, refused }) => {
        // A full page that is gone would leave the pager past the end.
        show(status, linked === rows.length ? Math.max(0, offset - PAGE_SIZE) : offset);
        if (linked > 0) {
          showToast({
            tone: 'success',
            description: plural(linked, copy.linkedToast, { n: format.number(linked) }),
          });
        }
        if (refused > 0) {
          showToast({
            tone: 'warning',
            description: plural(refused, copy.refusedToast, { n: format.number(refused) }),
          });
        }
      },
    });
  }

  const columns: DataTableColumn<ShopProductLinkRow>[] = [
    ...(status === 'suggested' && canWrite
      ? [
          {
            id: 'select',
            width: '2.5rem',
            header: (
              <CheckboxCell
                state={
                  selected.size === 0 ? 'none' : selected.size === rows.length ? 'all' : 'some'
                }
                onToggle={() =>
                  setSelected(
                    selected.size === rows.length ? new Set() : new Set(rows.map(({ id }) => id))
                  )
                }
                ariaLabel={copy.selectAll}
              />
            ),
            cell: (row: ShopProductLinkRow) => (
              <CheckboxCell
                state={selected.has(row.id) ? 'all' : 'none'}
                onToggle={() => setSelected(toggled(selected, row.id))}
                ariaLabel={row.name}
              />
            ),
          },
        ]
      : []),
    { id: 'shop', header: copy.columns.shop, lines: 3, cell: (row) => <ShopSide row={row} /> },
    ...(status === 'unmatched'
      ? []
      : [
          {
            id: 'catalog',
            header: copy.columns.catalog,
            lines: 3,
            cell: (row: ShopProductLinkRow) => (
              <CatalogSide
                row={row}
                pick={
                  canWrite && row.reason !== null && PICKABLE.includes(row.reason)
                    ? (variant) => link([{ linkId: row.id, variantId: variant.variantId }])
                    : undefined
                }
                isPending={approve.isPending}
              />
            ),
          },
        ]),
    ...(status === 'linked' && canWrite
      ? [
          {
            id: 'remove',
            header: '',
            align: 'right' as const,
            cell: (row: ShopProductLinkRow) =>
              row.removable ? (
                <Button tone="ghost" className="button--sm" onClick={() => setToRemove(row)}>
                  {copy.unlink}
                </Button>
              ) : (
                <span className="muted-text">{copy.publishedHere}</span>
              ),
          },
        ]
      : []),
  ];

  return (
    <div className="shop-product-links__list">
      <StatusTabs
        aria-label={copy.tabsLabel}
        value={status}
        onChange={(next) => show(next ?? 'suggested', 0)}
        tabs={STATUSES.map((key) => ({
          key,
          label: copy.tabs[key],
          count: counts[key],
          tone: key === 'unclear' ? ('warning' as const) : null,
        }))}
      />
      <p className="connection-sync-status__note">
        {copy.tabHelp[status]} {status === 'suggested' ? copy.linkEffect : null}
      </p>
      {query.isLoading ? (
        <LoadingState title={copy.loadingTitle} message={copy.loadingMessage} />
      ) : null}
      {query.error ? (
        <ErrorState
          title={copy.errorTitle}
          message={describeApiError(query.error, 'connections')}
          action={
            <Button tone="secondary" onClick={() => void query.refetch()}>
              {copy.retry}
            </Button>
          }
        />
      ) : null}
      {query.data && rows.length === 0 ? (
        <EmptyState title={copy.emptyTitle} message={copy.emptyBody} />
      ) : null}
      {rows.length > 0 ? (
        <>
          <DataTable
            caption={copy.tabs[status]}
            columns={columns}
            rows={rows}
            rowKey={(row) => row.id}
          />
          <ListPagination
            offset={offset}
            limit={PAGE_SIZE}
            rowCount={rows.length}
            total={counts[status]}
            totalState="known"
            showTotalLoader={false}
            onOffsetChange={(next) => show(status, next)}
          />
        </>
      ) : null}
      <BulkActionBar
        count={selected.size}
        selectedLabel={copy.selected}
        actions={
          <Button
            className="button--sm"
            disabled={approve.isPending}
            onClick={() => link([...selected].map((linkId) => ({ linkId })))}
          >
            {copy.link}
          </Button>
        }
      />
      <ConfirmDialog
        open={toRemove !== null}
        onOpenChange={(open) => (open ? undefined : setToRemove(null))}
        title={copy.unlinkTitle}
        description={copy.unlinkEffect}
        confirmLabel={copy.unlink}
        isConfirming={remove.isPending}
        onConfirm={() => {
          if (toRemove !== null) {
            remove.mutate(toRemove.id, { onSuccess: () => setToRemove(null), onError: showError });
          }
        }}
      />
    </div>
  );
}

function ShopSide({ row }: { row: ShopProductLinkRow }): ReactElement {
  return (
    <ProductLines choice={row.variantName} sku={row.sku} barcode={row.barcode}>
      {row.url ? (
        <a href={row.url} target="_blank" rel="noreferrer">
          {row.name}
        </a>
      ) : (
        row.name
      )}
    </ProductLines>
  );
}

function CatalogSide({
  row,
  pick,
  isPending,
}: {
  row: ShopProductLinkRow;
  pick: ((variant: ShopProductLinkVariant) => void) | undefined;
  isPending: boolean;
}): ReactElement {
  const copy = useMessages('connections').shopProductLinks;

  return (
    <div className="shop-product-links__matches">
      {row.reason ? <p>{copy.reasons[row.reason]}</p> : null}
      {row.variants.length === 0 && row.reason === null ? (
        <span className="muted-text">{copy.notInCatalog}</span>
      ) : null}
      {row.variants.map((variant) => (
        <div key={variant.variantId} className="shop-product-links__match">
          <ProductLines
            choice={Object.values(variant.attributes ?? {}).join(', ') || null}
            sku={variant.sku}
            barcode={variant.barcode}
          >
            <Link to={`/products/${variant.productId}`}>{variant.productName}</Link>
          </ProductLines>
          {pick ? (
            <Button
              tone="secondary"
              className="button--sm"
              disabled={isPending}
              onClick={() => pick(variant)}
            >
              {copy.pick}
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function ProductLines({
  choice,
  sku,
  barcode,
  children,
}: {
  choice: string | null;
  sku: string | null;
  barcode: string | null;
  children: ReactNode;
}): ReactElement {
  const copy = useMessages('connections').shopProductLinks;

  return (
    <div className="shop-product-links__product">
      <span>{children}</span>
      {choice ? <span className="muted-text">{choice}</span> : null}
      <span className="mono-text">
        {[sku && `${copy.sku} ${sku}`, barcode && `${copy.barcode} ${barcode}`]
          .filter(Boolean)
          .join(' · ')}
      </span>
    </div>
  );
}

function toggled(selected: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(selected);
  if (!next.delete(id)) {
    next.add(id);
  }
  return next;
}
