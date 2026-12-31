/**
 * Orders List Page
 *
 * Operator triage queue for the orders backbone (#778, redesigned #929, #4562).
 * Composes:
 * - built-in views (the health buckets that signal a problem plus the shortcuts
 *   that replaced the "Needs a look" row) in the Views menu; the legacy list
 *   keeps the health tabs, its only way to pick a health;
 * - the toolbar (`OrderListFilterBar` on the shared `ListToolbar`): search,
 *   Filters (a grouped side panel), Columns & sort, Views - all URL-state-backed
 *   through `useOrderListFilters`;
 * - a dense `DataTable` whose rows lead with human identity (the shared
 *   `OrderIdentityCell`, #2091), the customer, the sales channel, ONE status
 *   word whose popover holds the other badges and Retry (#4562), the shipment
 *   state with a late warning, and the money column with the placed date;
 * — loading / error / empty (incl. all-clear) states via shared feedback prims.
 *
 * Pure presentation — all data flows through feature query hooks; no transport
 * logic at this layer.
 *
 * @module pages/orders
 */
import { OrderBuyerMessageHint } from '../../features/buyer-messages';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BulkActionBar, Button, CheckIcon, CheckboxCell, DataTable, EmptyState, ErrorIcon, ErrorState, LabelTagIcon, ListPagination, PageLayout, PauseIcon, StatusBadge, StatusCardBadge, TimeDisplay, TruckIcon, WarningIcon } from '@openlinker/ui';
import type { DataTableColumn, FactRow } from '@openlinker/ui';
import { DataTableSkeleton } from '../../shared/ui/data-table-skeleton';
import { useToast } from '../../shared/ui/toast-provider';
import { formatShipBy } from '../../shared/format/format-ship-by';
import { useSalesSpaceNames } from '../../features/sales-spaces';
import {
  interpolate,
  useActiveLocale,
  useFormat,
  useMessages,
  usePlural,
} from '../../shared/i18n';
import { useOrderRowsQuery } from '../../features/orders/hooks/use-orders-query';
import { useOrdersTotal } from '../../features/orders/hooks/use-orders-total';
import { useOrderStatusSummaryQuery } from '../../features/orders/hooks/use-order-status-summary-query';
import { useOrderSlaSummaryQuery } from '../../features/orders/hooks/use-order-sla-summary-query';
import { useOrderLifecycleSummaryQuery } from '../../features/orders/hooks/use-order-lifecycle-summary-query';
import { OmsAttentionBadges } from '../../features/fulfillment-authority';
import { OrderPackingStage } from '../../features/orders/components/order-packing-stage';
import {
  derivePackerLabel,
  derivePackingStage,
  isHandledInOpenLinker,
  needsPackerNames,
  showsPackingStage,
} from '../../features/orders/lib/handled-in-openlinker';
import { usePackersQuery } from '../../features/users';
import { OrderHoldBadge } from '../../features/orders/components/order-hold-badge';
import {
  OrderDestinationRoutingBadge,
  type OrderDestinationRoutingDisplay,
} from '../../features/orders/components/order-destination-routing-badge';
import { OrderEditedBadge } from '../../features/orders/components/order-edited-badge';
import { useRetryOrderDestinationMutation } from '../../features/orders/hooks/use-retry-order-destination-mutation';
import { ReadOnlyLock } from '../../shared/ui/read-only-lock';
import { useIsAdmin, usePermission, useWriteAccess } from '../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../shared/config/demo-mode';
import { useDemoMode, useStoresPersonalData } from '../../features/system';
import { captureDemoEvent } from '../../features/demo';
import { parseOrderSnapshot } from '../../features/orders/api/order-snapshot.schema';
import { deriveOrderHealth, slaBadge } from '../../features/orders/lib/order-health';
import { paymentBadge } from '../../features/orders/lib/order-row';
import { OrderAmount, OrderItemsMenuCell, OrderPlacedTime } from '../../features/orders';
import { useOrderTagsQuery } from '../../features/orders/hooks/use-order-tags-query';
import { SalesDocumentCell } from '../../features/orders/components/sales-document-cell';
import { TaxRateConflictBadge } from '../../features/orders/components/tax-rate-conflict-badge';
import { UnlinkedCatalogueLinesBadge } from '../../features/orders/components/unlinked-catalogue-lines-badge';
import { WarehouseReleaseBadge } from '../../features/orders/components/warehouse-release-badge';
import { StockAtRiskBadge } from '../../features/orders/components/stock-at-risk-badge';
import { OrderOpenReturnBadge } from '../../features/orders/components/order-open-return-badge';
import { OrderRefundStateBadge } from '../../features/orders/components/order-refund-state-badge';
import { OrderPackedTick } from '../../features/orders/components/order-packed-tick';
import { OrderHiddenBadge } from '../../features/orders/components/order-hidden-badge';
import { OrderBuyerNoteHint } from '../../features/orders/components/order-buyer-note-hint';
import { useFulfilmentOwnedConnectionIds } from '../../features/orders/hooks/use-fulfilment-owned-connection-ids';
import { isFulfilmentOwnedByDestination } from '../../features/orders/lib/fulfilment-ownership';
import { hasLiveOlCarrierRoute } from '../../features/orders/lib/delivery-outcome';
import { OrderPaymentMarker } from '../../features/orders/components/order-payment-marker';
import { PaymentWritebackBulkBar } from '../../features/orders/components/payment-writeback-bulk-bar';
import { capSelectionPerSource } from '../../features/orders/lib/dispatch-input';
import { BulkDispatchDialog } from '../../features/orders/components/bulk-dispatch-dialog';
import { BulkTagPopover } from '../../features/orders/components/bulk-tag-popover';
import { BulkCancelDialog } from '../../features/orders/components/bulk-cancel-dialog';
import { BulkBuyerNoteReadDialog } from '../../features/orders/components/bulk-buyer-note-read-dialog';
import { BulkSendToPackingDialog } from '../../features/orders/components/bulk-send-to-packing-dialog';
import { useOmsRoutingState } from '../../features/fulfillment-authority';
import {
  BULK_ORDER_ACTION_MAX,
  bulkSelectionBlockReason,
  splitBuyerNoteCandidates,
} from '../../features/orders/lib/bulk-order-actions';
import { OrderExportDialog } from '../../features/orders/components/order-export-dialog';
import { useOrderExportBackgroundToast } from '../../features/orders/hooks/use-order-export';
import { OrderColumnVisibilityControl } from '../../features/orders/components/order-column-visibility-control';
import { OrderPeekDetail } from '../../features/orders/components/order-peek-detail';
import { ProductPeekById } from '../products/product-peek-by-id';
import { isSafeHttpUrl } from '../../shared/lib/is-safe-http-url';
import { BULK_DISPATCH_MAX_ITEMS } from '../../features/shipments';
import type {
  OrderRecord,
  OrderSortValue,
  OrderTag,
} from '../../features/orders/api/orders.types';
import { ORDER_LIST_COLUMN_IDS } from '../../features/orders/api/orders.types';
import {
  ColumnsPanel,
  EditedBar,
  RepairBanner,
  ViewDialogs,
  ViewsBar,
  useListView,
} from '../../features/saved-views';
import {
  ORDER_VIEW_IDS,
  createOrdersListRegistry,
} from '../../features/orders/lib/orders.list-config';
import { isOrdersSavedViewsEnabled } from '../../features/orders/lib/orders-saved-views.flag';
import {
  clearLegacyVisibleColumns,
  hasLegacyVisibleColumnsKey,
  readLegacyVisibleColumns,
} from '../../features/orders/lib/legacy-visible-columns';
import { useOrderListFilters } from '../../features/orders/hooks/use-order-list-filters';
import { OrderListFilterBar } from '../../features/orders/components/order-list-filter-bar';
import { OrderStatusTabs } from '../../features/orders/components/order-status-tabs';
import { OrderPeek, type OrderPeekNextStep, type OrderPeekView } from '../../features/orders/components/order-peek';
import {
  canOfferGenerateLabel,
  paymentBlocksDispatch,
} from '../../features/orders/lib/order-peek-next';
import { pickupPointKindLabel } from '../../features/orders/lib/pickup-point-kind';
import { OrderCarrierLine, OrderShippingLine } from '../../features/orders/components/order-shipping-line';
import { bulkShipBlock, countBulkShipBlocks } from '../../features/orders/lib/bulk-ship-block';
import { DisplayStatusBadge, displayStatusGuide, getCarrierDisplayName, type DisplayStatusKind } from '../../features/shipments';
import { CappedBadges, PeekArrow } from '../../shared/ui/capped-badges';
import {
  describeOrderFilterScope,
  type OrderFilterChipContext,
} from '../../features/orders/lib/order-filter-descriptors';
import {
  ConnectionChip,
  useConnectionsQuery,
  type ConnectionChipChannel,
} from '../../features/connections';
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../features/mappings';
import { SyncNowAction } from '../../features/sync-jobs';
import { usePlatforms } from '../../shared/plugins';
import { describeApiError } from '../../shared/api/describe-api-error';

const PAGE_SIZE = 20;

/**
 * Whole hours an overdue order is past its dispatch deadline, `null` unless late.
 * The list shows no countdown (#4562): only a late order says so.
 */
function overdueHoursFor(order: OrderRecord): number | null {
  const dueMs = order.dispatchByAt ? Date.parse(order.dispatchByAt) : Number.NaN;
  return order.slaState === 'overdue' && Number.isFinite(dueMs)
    ? Math.max(1, Math.round((Date.now() - dueMs) / 3_600_000))
    : null;
}

/**
 * Buyer identity for the customer cell (#939). Prefers the shipping-address
 * name; falls back to the buyer email when the source omits a name (so the cell
 * stays useful instead of blanking). `null` only when neither is present.
 */
function customerName(parsed: ReturnType<typeof parseOrderSnapshot>): string | null {
  const a = parsed.shippingAddress;
  const name = [a?.firstName, a?.lastName].filter(Boolean).join(' ').trim();
  if (name.length > 0) return name;
  return parsed.customerEmail ?? null;
}

/**
 * Does any line record a channel rate that disagreed with the shop's (#2254)?
 *
 * `taxRateChannel` is written ONLY on disagreement, so its presence is the
 * conflict - there is nothing to compare here, and nothing to get wrong when
 * only one of the two systems answered.
 */
function hasTaxRateConflict(parsed: ReturnType<typeof parseOrderSnapshot>): boolean {
  return parsed.items.some((item) => Boolean(item.taxRateChannel));
}

/**
 * The status badges (#4026), shared by the status-word popover and the order
 * peek. Every badge sits BESIDE health, never instead of it: `OrderHealthValues`
 * is a partition whose values sum to the health views. `reason` follows
 * `health` unless set, so the popover can keep the cause while the headline
 * word already says the health.
 */
const STATUS_ICON: Record<DisplayStatusKind, ReactElement> = {
  todo: <LabelTagIcon />,
  hold: <PauseIcon />,
  bad: <WarningIcon />,
  sent: <TruckIcon />,
  done: <CheckIcon />,
  off: <ErrorIcon />,
};

/** Does the row carry anything `renderStatusBadges` would draw? */
function hasStatusExtras(order: OrderRecord): boolean {
  const refund = order.refundState?.state;
  return Boolean(
    order.openReturn ??
      order.activeHoldReason ??
      order.hiddenAt ??
      order.destinationRoutingBlockReason ??
      order.reservationShortfalls?.[0] ??
      order.omsAttention?.[0] ??
      order.paymentWriteback?.[0],
  ) || order.editedInOpenLinker === true || refund === 'partial' || refund === 'full';
}

function renderStatusBadges(
  order: OrderRecord,
  routing: OrderDestinationRoutingDisplay,
): ReactElement {
  return (
    <>
      {/* #4289 - only visible on the Hidden view; beside health, never inside it. */}
      <OrderHiddenBadge hiddenAt={order.hiddenAt} personalDataErasedAt={order.personalDataErasedAt} />
      {/* #2350 — a stock shortfall is an exception, so a Status badge. */}
      <StockAtRiskBadge shortfalls={order.reservationShortfalls} />
      {/* #2998 — neutral: a return is routine, not a failure. */}
      <OrderOpenReturnBadge openReturn={order.openReturn} />
      {/* #4130 - derived from refund records; the payment status is the channel's claim. */}
      <OrderRefundStateBadge refundState={order.refundState} compact />
      {/* #2342 — a hold is an exception (style guide § order-row signals). */}
      <OrderHoldBadge reason={order.activeHoldReason} compact />
      {/* #2703 / #2704 - why routing narrowed the destination fan-out. */}
      <OrderDestinationRoutingBadge
        reason={order.destinationRoutingBlockReason}
        sourceConnectionId={order.sourceConnectionId}
        display={routing}
        compact
      />
      {/* #3544 - edited here; the channel keeps the original. */}
      <OrderEditedBadge
        edited={order.editedInOpenLinker}
        needsAttention={order.editsNeedAttention}
        compact
      />
      {/* #2356 — an inert OMS state is an exception too. */}
      <OmsAttentionBadges entries={order.omsAttention ?? []} compact />
      {/* #3963 - only on a row whose payment did not reach a shop. */}
      <OrderPaymentMarker entries={order.paymentWriteback} />
    </>
  );
}

/**
 * The flag is a build-time constant, so `savedViews` never changes while a body
 * is mounted; keying on it makes that explicit rather than assumed, which is
 * what lets the body call `useListView` on one path only.
 */
export function OrdersListPage(): ReactElement {
  const savedViews = isOrdersSavedViewsEnabled();
  return <OrdersListPageBody key={savedViews ? 'views' : 'legacy'} savedViews={savedViews} />;
}

function OrdersListPageBody({ savedViews }: { savedViews: boolean }): ReactElement {
  const locale = useActiveLocale();
  const format = useFormat();
  const plural = usePlural();
  const orders = useMessages('orders');
  const copy = orders.listPage;
  const filterCopy = orders.listFilters;
  const bulkCopy = orders.bulkActions;
  const displayStatusCopy = useMessages('shipments').displayStatus;
  const canShip = usePermission('shipments:write');
  const paymentKindsCopy = useMessages('connections').paymentKinds;
  const { showToast } = useToast();

  // Every URL filter read/write lives in the hook (#3507); the page is layout.
  const filtersApi = useOrderListFilters();
  const { state: filterState, filters, sort, dir, applySort, offset, setOffset, debouncedSearch } =
    filtersApi;
  const health = filterState.health;
  const pagination = { limit: PAGE_SIZE, offset };

  // Two-stage read (#2947): the rows do not wait for the count #2843 measured
  // at 142 ms of a 149 ms request against a million orders.
  const query = useOrderRowsQuery(filters, pagination);
  const totalStage = useOrdersTotal(filters, query.data);

  // Single count endpoint — partitions the set, so segment counts sum to total.
  // Scoped by the same source + date axes as the table (NOT `health`, so the
  // aggregate can't be self-filtered) — keeps the segment counts coherent with
  // an active source/date filter.
  const summaryScope = filtersApi.summaryScope;
  const summaryQuery = useOrderStatusSummaryQuery(summaryScope);
  const summary = summaryQuery.data;
  // SLA KPI counts (#1108) — same scope as the health summary.
  const slaSummaryQuery = useOrderSlaSummaryQuery(summaryScope);
  const slaSummary = slaSummaryQuery.data;
  // Lifecycle-phase chip counts (#2310) — same scope again, so the chips cannot
  // be self-filtered by the phase they set.
  const lifecycleSummaryQuery = useOrderLifecycleSummaryQuery(summaryScope);
  const lifecycleSummary = lifecycleSummaryQuery.data;

  const retryMutation = useRetryOrderDestinationMutation();
  const demoMode = useDemoMode();
  // Per-row "Retry" fires the retry mutation immediately (a direct-write
  // action, no intermediate form) - visible-but-disabled with a read-only
  // tooltip for a demo viewer, per the #1615 precedent.
  const retryWrite = useWriteAccess('orders:write', demoMode);

  // The workspace tag vocabulary (#3532/#3533) — the filter select and the
  // row tags line both resolve a `tagIds` array against this one map.
  const tagsQuery = useOrderTagsQuery();
  const tagById = useMemo(() => {
    const map = new Map<string, OrderTag>();
    for (const t of tagsQuery.data ?? []) {
      map.set(t.id, t);
    }
    return map;
  }, [tagsQuery.data]);
  const lookupTag = useCallback((id: string): OrderTag | undefined => tagById.get(id), [tagById]);

  // Channel lookup: connectionId → platformType, cached app-wide via TanStack.
  const connectionsQuery = useConnectionsQuery();
  const platformByConnection = useMemo(() => {
    const map = new Map<string, string>();
    (connectionsQuery.data ?? []).forEach((c) => {
      map.set(c.id, c.platformType);
    });
    return map;
  }, [connectionsQuery.data]);

  // id → {name, platformType} for the delivery badge's owner resolution (#1776).
  // Presentation-only lookup: it names the connection the BE already routed to.
  const connectionInfoById = useMemo(() => {
    const map = new Map<string, { name: string; platformType: string }>();
    (connectionsQuery.data ?? []).forEach((c) => {
      map.set(c.id, { name: c.name, platformType: c.platformType });
    });
    return map;
  }, [connectionsQuery.data]);

  // id → name only, for SalesDocumentCell — a raw UUID must never reach the
  // operator on the duplicate-record warning or the Provider fact (#2761 review).
  const connectionNames = useMemo(() => {
    const map = new Map<string, string>();
    (connectionsQuery.data ?? []).forEach((c) => {
      map.set(c.id, c.name);
    });
    return map;
  }, [connectionsQuery.data]);

  // Destinations the operator declared as packing and shipping by themselves
  // (#2118). Display-only: it hides OpenLinker's packed tick for orders routed
  // there, nothing else.
  const salesSpaces = useSalesSpaceNames();
  const fulfilmentOwnedIds = useFulfilmentOwnedConnectionIds();

  // Registry-resolved, never a local map: the four-entry `CHANNEL_LABELS` this
  // replaced (#2088) had no row for `erli` or `woocommerce`, so both rendered
  // raw and lowercase here while rendering correctly two pages over.
  const platforms = usePlatforms();

  // A calendar day from the URL (`YYYY-MM-DD`) as a short local date — parsed
  // as a LOCAL date on purpose: `new Date('2026-09-01')` is UTC midnight and
  // renders as 31 Aug west of Greenwich.
  const formatDay = useCallback(
    (ymd: string): string => {
      const [y, m, d] = ymd.split('-').map(Number);
      if (!y || !m || !d) return ymd;
      return format.date(new Date(y, m - 1, d).toISOString());
    },
    [format],
  );
  const chipContext: OrderFilterChipContext = useMemo(
    () => ({
      salesSpaceName: (id) => salesSpaces.find((salesSpace) => salesSpace.id === id)?.name,
      connectionName: (id) => connectionNames.get(id),
      tagById: lookupTag,
      formatDay,
      copy: orders,
    }),
    [salesSpaces, connectionNames, lookupTag, formatDay, orders],
  );
  // One human line for the whole view — the filtered empty state and the
  // export dialog's "Current view" card name exactly what the chips name.
  const scopeDescription = useMemo(
    () => describeOrderFilterScope(filterState, chipContext),
    [filterState, chipContext],
  );
  // G03-14: `false` only once the install is known not to store buyer data —
  // unknown keeps the full promise rather than flickering between the two.
  const storesPersonalData = useStoresPersonalData();

  const channelLabel = (platform: string | undefined): string | undefined =>
    platform ? resolvePlatformLabel(platforms, platform) : undefined;

  const sourceChipChannel = (connectionId: string, label: string): ConnectionChipChannel => {
    const platformType = platformByConnection.get(connectionId);
    return {
      platformType,
      label,
      shortLabel: platformType ? resolvePlatformShortLabel(platforms, platformType) : undefined,
    };
  };

  // Resolve a connectionId to a human channel label (never undefined) for the
  // bulk-dispatch per-row source pill.
  const channelLabelForBulk = (connectionId: string): string =>
    channelLabel(platformByConnection.get(connectionId)) ?? copy.sourceFallback;

  // ── Bulk dispatch selection (#1109) ───────────────────────────────────────
  // Local Set (not URL state — the URL would balloon on every checkbox toggle).
  // The 25-cap is enforced PER SOURCE connection, since the bulk endpoint takes
  // one source per request and the dialog fans out one call per source group.
  const items = query.data?.items ?? [];
  // #3482 - the packer's name under "To pack" / "Packing". The roster is fetched
  // only when a row on this page has an assigned, unpacked work.
  const packersQuery = usePackersQuery({ enabled: needsPackerNames(items) });
  // `null` until the roster has LOADED: a name-dependent label renders nothing
  // while it is loading or after it failed, rather than claiming "Assigned" (which
  // means "this id does not resolve") on the strength of a read that said nothing.
  const packerNameById = useMemo(
    () =>
      packersQuery.isSuccess
        ? new Map(packersQuery.data.packers.map((packer) => [packer.id, packer.username]))
        : null,
    [packersQuery.isSuccess, packersQuery.data]
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // Hidden ids must not stay selected: bulk actions would act on rows the
  // operator cannot see (B-26). Any change of page, sort or filter clears it.
  const selectionScopeKey = JSON.stringify([filters, offset, sort, dir]);
  useEffect(() => {
    setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()));
  }, [selectionScopeKey]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkCancelOpen, setBulkCancelOpen] = useState(false);
  const [bulkReadOpen, setBulkReadOpen] = useState(false);
  // #4463 - "send to packing" only means something while routing is on.
  const [bulkPackingOpen, setBulkPackingOpen] = useState(false);
  const omsRouting = useOmsRoutingState();
  const isAdmin = useIsAdmin();
  const [exportOpen, setExportOpen] = useState(false);
  // D35: admin and operator only — a viewer never sees the Export button.
  const exportAccess = useWriteAccess('orders:export', demoMode);
  // The bulk bar's "Export N" opens the same dialog pre-set to the selection.
  const [exportScope, setExportScope] = useState<'view' | 'selected'>('view');
  // An export closed while still preparing keeps polling here and toasts once
  // it is ready (M5 `background`), so the operator can leave the dialog.
  const exportToast = useOrderExportBackgroundToast();
  // U5 (M5 pin 15): a viewer holds no `orders:write`, so no row checkboxes and
  // no bulk bar — every action in it (dispatch, tag) would answer 403.
  const selectionEnabled = retryWrite.visible;
  // #3530 recovery pass — the list's own column visibility/order. Starts at
  // every optional column shown (the pre-existing behaviour) until
  // `OrderColumnVisibilityControl` resolves the viewer's remembered
  // arrangement or the workspace default, one effect tick after mount.
  const [visibleColumnIds, setVisibleColumnIds] = useState<string[]>([...ORDER_LIST_COLUMN_IDS]);

  // Fire once per successful list load, not on every filter/page refetch —
  // demo-mode analytics only (#1788), no-op elsewhere.
  const hasFiredOrdersViewedRef = useRef(false);
  useEffect(() => {
    if (query.data && !hasFiredOrdersViewedRef.current) {
      hasFiredOrdersViewedRef.current = true;
      captureDemoEvent('demo_orders_viewed', {});
    }
  }, [query.data]);

  // Parse each row's snapshot once per page (#1713) — the order / customer /
  // shipment / money cells and the mobile summary all read the same parse
  // instead of re-parsing per cell. Keyed by internalOrderId over the current
  // page's items.
  const parsedByOrder = useMemo(() => {
    const map = new Map<string, ReturnType<typeof parseOrderSnapshot>>();
    for (const order of query.data?.items ?? []) {
      map.set(order.internalOrderId, parseOrderSnapshot(order.orderSnapshot));
    }
    return map;
  }, [query.data?.items]);
  const parsedFor = useCallback(
    (order: OrderRecord): ReturnType<typeof parseOrderSnapshot> =>
      parsedByOrder.get(order.internalOrderId) ?? parseOrderSnapshot(order.orderSnapshot),
    [parsedByOrder],
  );

  /**
   * ONE renderer for the desktop Order column and the mobile card title (#2091).
   * The two used to be separate hand-rolled `EntityLabel`s that nothing kept in
   * sync — the exact drift the shared cell exists to end (#1996) — so this is a
   * function, not two call sites that happen to agree today.
   *
   * `itemCount` is `parsed.items.length`, deliberately NOT the old
   * `itemsSummary()` count: that helper dropped nameless lines before counting
   * the rest, so the same `+N` chip meant "other NAMED lines" here and "other
   * lines" on Shipments / Invoices, which read the `buildOrderSummary`
   * projection (#1995). `firstItemName` is item[0]'s name verbatim for the same
   * reason — the projection names the FIRST item, not the first named one, so a
   * nameless leading line now renders the cell's "N line items" branch instead
   * of silently promoting a later item's name onto line 2.
   *
   * The convergence is NEAR, not exact, and nobody should later treat the two
   * counts as provably identical: `parseOrderSnapshot` drops any item failing
   * `orderItemSchema` (`id: string`, `quantity: number`, `price: number` are all
   * required) before this reads `items.length`, whereas `buildOrderSummary`
   * counts the RAW array. A snapshot carrying a money-as-string `price` therefore
   * reads lower here than on Shipments / Invoices for the same order.
   *
   * `onNavigate` keeps the row-open demo-analytics event (#1788) that the
   * pre-#2091 `EntityLabel` carried at both call sites.
   */
  const renderOrderIdentity = useCallback(
    (order: OrderRecord): ReactElement => {
      const parsed = parsedFor(order);
      const tags = (order.tagIds ?? [])
        .map((id) => tagById.get(id))
        .filter((t): t is OrderTag => t !== undefined);
      return (
        <OrderItemsMenuCell
          orderId={order.internalOrderId}
          orderNumber={parsed.orderNumber}
          items={parsed.items}
          currency={parsed.totals?.currency}
          buyer={customerName(parsed)}
          city={parsed.shippingAddress?.city}
          onNavigate={() => captureDemoEvent('demo_order_opened', {})}
          tags={tags}
          hasGift={parsed.items.some((item) => item.gift != null)}
          hasBundle={order.hasBundle === true}
          // #4531 - a fault rides on the thumbnail's corner, not as another label.
          thumbnailBadge={
            <OrderDestinationRoutingBadge
              reason={order.destinationRoutingBlockReason}
              sourceConnectionId={order.sourceConnectionId}
              display="mark"
            />
          }
        />
      );
    },
    [parsedFor, tagById],
  );

  // Whether ANY connection exposes a sales-document-issuing capability
  // (#1713, extended #2552 to cover both kinds). When none does, the
  // "Issue…" / "Register…" action degrades to nothing rather than dead-ending.
  // An existing document still renders regardless (the record exists
  // independent of this gate).
  const hasIssuingCapability = useMemo(
    () =>
      (connectionsQuery.data ?? []).some(
        (c) =>
          c.enabledCapabilities.includes('Invoicing') ||
          c.enabledCapabilities.includes('Fiscalization'),
      ),
    [connectionsQuery.data],
  );

  // Selection is decoupled from dispatch (#3619): any row can be selected for
  // cancel, tag or "mark message read" (cap: the backend's 100 per request).
  // The dispatch rules - already-shipped rows excluded, 25 per source - now
  // apply only to the "Dispatch N" button, which sends the eligible subset.
  const selectedOrders = useMemo(
    () => items.filter((o) => selectedIds.has(o.internalOrderId)),
    [items, selectedIds],
  );
  const dispatchOrders = useMemo(
    () =>
      capSelectionPerSource(selectedOrders.filter((o) => bulkShipBlock(o) === null), BULK_DISPATCH_MAX_ITEMS),
    [selectedOrders],
  );
  const leftOut = countBulkShipBlocks(selectedOrders);
  const overCapExcluded =
    selectedOrders.length - dispatchOrders.length - leftOut.reduce((sum, { count }) => sum + count, 0);
  const selectionBlockReason = bulkSelectionBlockReason(selectedOrders.length, bulkCopy);
  const noteSplit = useMemo(() => splitBuyerNoteCandidates(selectedOrders), [selectedOrders]);
  const selectAllTarget = Math.min(items.length, BULK_ORDER_ACTION_MAX);
  const selectedVisibleCount = selectedOrders.length;
  const headerCheckboxState: 'all' | 'some' | 'none' =
    selectedVisibleCount === 0
      ? 'none'
      : selectedVisibleCount >= selectAllTarget
        ? 'all'
        : 'some';
  const distinctSelectedSources = useMemo(
    () => new Set(selectedOrders.map((o) => o.sourceConnectionId)).size,
    [selectedOrders],
  );
  // Demo read-only viewers see the bulk actions locked, like Retry and Export.
  const bulkVisible = retryWrite.visible;
  const bulkLocked = retryWrite.demoReadOnly;
  // Cancel is admin-only by route role, so outside demo a non-admin gets nothing;
  // in demo it is shown locked like its siblings (documented write-affordance rule).

  function toggleSelectRow(order: OrderRecord): void {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const id = order.internalOrderId;
      if (next.has(id)) {
        next.delete(id);
        return next;
      }
      if (prev.size >= BULK_ORDER_ACTION_MAX) return prev;
      next.add(id);
      return next;
    });
  }

  function toggleSelectHeader(): void {
    setSelectedIds((prev) => {
      const target = items.slice(0, BULK_ORDER_ACTION_MAX);
      const allSelected = target.length > 0 && target.every((o) => prev.has(o.internalOrderId));
      if (allSelected) return new Set();
      return new Set(target.map((o) => o.internalOrderId));
    });
  }

  function clearSelection(): void {
    setSelectedIds(new Set());
  }

  /**
   * Per-row selection checkbox (#1109) — shared verbatim by the desktop select
   * column and the mobile card select slot (#1620) so multi-select behaves
   * identically in both layouts (the 100-order cap is enforced on add).
   */
  function renderSelectCheckbox(order: OrderRecord): ReactElement {
    const checked = selectedIds.has(order.internalOrderId);
    const disabled = !checked && selectedIds.size >= BULK_ORDER_ACTION_MAX;
    return (
      <CheckboxCell
        state={checked ? 'all' : 'none'}
        disabled={disabled}
        onToggle={() => { toggleSelectRow(order); }}
        ariaLabel={interpolate(checked ? copy.row.unselect : copy.row.select, {
          id: order.internalOrderId,
        })}
        tooltip={
          disabled
            ? interpolate(bulkCopy.selectionCapTooltip, { max: BULK_ORDER_ACTION_MAX })
            : undefined
        }
      />
    );
  }

  /** Render one per-label sort control for a merged-column header (#1713). */
  const sortLabel = useCallback(
    (label: string, key: OrderSortValue): ReactElement => {
      const active = sort === key;
      return (
        <button
          type="button"
          className={['orders-sortbtn', active ? 'orders-sortbtn--active' : '']
            .filter(Boolean)
            .join(' ')}
          onClick={() => { applySort(key); }}
          aria-pressed={active}
          aria-label={interpolate(
            active
              ? dir === 'asc'
                ? copy.sort.sortAscending
                : copy.sort.sortDescending
              : copy.sort.unsorted,
            { label },
          )}
        >
          {label}
          <span className="orders-sortbtn__ind" aria-hidden="true">
            {active ? (dir === 'asc' ? '↑' : '↓') : '↕'}
          </span>
        </button>
      );
    },
    [sort, dir, applySort, copy],
  );

  // ── Cell renderers shared by the table and the order peek (#4026) ──────────
  // The table wraps the badge part in `CappedBadges`; the peek shows them all.

  /** Snapshot-only carrier (#1617/#1776): method name → method id → pickup name. */
  const carrierFor = useCallback(
    (order: OrderRecord): string | null => {
      const parsed = parsedFor(order);
      return (
        parsed.shipping?.methodName ?? parsed.shipping?.methodId ?? parsed.pickupPoint?.name ?? null
      );
    },
    [parsedFor],
  );

  /**
   * "Generate label" is offered ONLY when OpenLinker has a live own-carrier
   * route (#1799): fulfillment EXPLICITLY not-shipped, the order isn't
   * cancelled (#1713), it is not on the pack bench (D46, #3482 — the bench
   * prints its own label), and routing resolved to an available OL carrier.
   */
  const labelHrefFor = useCallback(
    (order: OrderRecord): string | undefined => {
      // Only an order that is still to be sent gets the button (#4661).
      if (order.displayStatus?.kind !== 'todo') return undefined;
      const parsed = parsedFor(order);
      // #4526 - one rule with the order page: never offer a label the shipping card refuses.
      const can = canOfferGenerateLabel({
        fulfillmentState: order.fulfillmentState,
        cancelled: parsed.status === 'cancelled',
        onPackBench: isHandledInOpenLinker(order),
        paymentStatus: parsed.paymentStatus,
        hasLiveCarrierRoute: hasLiveOlCarrierRoute(order.deliveryResolution),
      });
      return can ? `/orders/${order.internalOrderId}#shipment` : undefined;
    },
    [parsedFor],
  );

  const renderShippingLine = useCallback(
    (order: OrderRecord): ReactElement => {
      const overdueHours = overdueHoursFor(order);
      return (
        <>
          <OrderShippingLine
            order={order}
            who={derivePackerLabel(order.handledInOpenLinker, packerNameById, orders)}
            packedElsewhere={isFulfilmentOwnedByDestination(order.syncStatus, fulfilmentOwnedIds)}
          />
          {overdueHours === null ? null : (
            <span className="orders-shipping__late">{interpolate(copy.overdueBy, { hours: overdueHours })}</span>
          )}
        </>
      );
    },
    [orders, copy, fulfilmentOwnedIds, packerNameById],
  );

  const renderCarrierLine = useCallback(
    (order: OrderRecord): ReactElement => (
      <OrderCarrierLine
        // A bought label says who really carries it; the delivery rule only says who would.
        carrier={
          getCarrierDisplayName(order.parcel?.carrier ?? null) ??
          connectionInfoById.get(order.deliveryResolution?.processorConnectionId ?? '')?.name
        }
        method={carrierFor(order)}
      />
    ),
    [connectionInfoById, carrierFor],
  );

  const renderLabelLink = useCallback(
    (order: OrderRecord): ReactElement | null => {
      const href = labelHrefFor(order);
      return href ? (
        <Link className="orders-row-cta" to={href}>
          <span className="orders-row-cta__plus" aria-hidden="true">
            +
          </span>{' '}
          {copy.generateLabel}
        </Link>
      ) : null;
    },
    [labelHrefFor, copy],
  );

  const renderMoneyBadges = useCallback(
    (order: OrderRecord): ReactElement => {
      const parsed = parsedFor(order);
      return (
        <>
          {/* The total carries the payment state (OrderAmount); the routed sales document (#2552, ADR-065), shared verbatim with
              the mobile card so the two cannot drift. */}
          <SalesDocumentCell
            internalOrderId={order.internalOrderId}
            view={order.salesDocument}
            layout="stack"
            hasIssuingCapability={hasIssuingCapability}
            connectionNames={connectionNames}
          />
          {/* #2254 — its own line: a conflict does not stop the invoice. */}
          {hasTaxRateConflict(parsed) ? <TaxRateConflictBadge /> : null}
          <UnlinkedCatalogueLinesBadge invoice={parsed.invoice} />
          <WarehouseReleaseBadge invoice={parsed.invoice} />
        </>
      );
    },
    [parsedFor, hasIssuingCapability, connectionNames],
  );

  // ── Order peek (#4026): replaces the inline expanded row ───────────────────
  const [peekId, setPeekId] = useState<string | null>(null);
  // A product opened from an order line, shown on top of the order peek; it
  // belongs to the order on screen, so stepping or closing the order drops it.
  const [productPeekId, setProductPeekId] = useState<string | null>(null);
  useEffect(() => {
    setProductPeekId(null);
  }, [peekId]);
  const openPeek = useCallback((internalOrderId: string): void => {
    captureDemoEvent('demo_order_opened', {});
    setPeekId(internalOrderId);
  }, []);
  const peekIndex = peekId === null ? -1 : items.findIndex((o) => o.internalOrderId === peekId);
  // A page, sort or filter change that drops the order closes the peek.
  useEffect(() => {
    if (peekId !== null && query.data && peekIndex === -1) setPeekId(null);
  }, [peekId, peekIndex, query.data]);
  const navigatePeek = useCallback(
    (step: -1 | 1): void => {
      const next = items[peekIndex + step];
      if (next) setPeekId(next.internalOrderId);
    },
    [items, peekIndex],
  );

  /** The Order cell, shared by the legacy column and the saved-views locked column. */
  const renderOrderCell = useCallback(
    (order: OrderRecord): ReactElement => {
      const sourcePlatform = platformByConnection.get(order.sourceConnectionId);
      const source = channelLabel(sourcePlatform);
      return (
        <span className="orders-cell-stack">
          {/* Thumbnail + order ref + item name/`+N`, all owned by the shared
              cell since #2091. The channel fold stays a sibling BELOW it: a
              row affordance rather than part of the order's identity. Retry
              lives in the status popover, beside the reason it fixes (#4562). */}
          {renderOrderIdentity(order)}
          {/* Channel folds under the order name below the Channel column's
              hide breakpoint (#1713) — hidden on wide screens where the
              standalone Channel column is visible. */}
          {source ? (
            <span className="orders-order-channel">
              <ConnectionChip
                connectionId={order.sourceConnectionId}
                name={connectionNames.get(order.sourceConnectionId) ?? null}
                loading={connectionsQuery.isLoading}
                channel={sourceChipChannel(order.sourceConnectionId, source)}
              />
            </span>
          ) : null}
        </span>
      );
    },
    [platforms, platformByConnection, connectionNames, connectionsQuery.isLoading, renderOrderIdentity],
  );

  /** The Status cell (#4661): the one status; exceptions and Retry sit in its panel. */
  const renderStatusCell = useCallback(
    (order: OrderRecord): ReactElement => {
      const failed = order.syncStatus.find((s) => s.status === 'failed');
      const canRetry =
        failed !== undefined &&
        order.recordStatus !== 'awaiting_mapping' &&
        order.recordStatus !== 'source_deleted' &&
        retryWrite.visible;
      const isRetrying =
        retryMutation.isPending &&
        retryMutation.variables?.internalOrderId === order.internalOrderId;
      const extras: ReactNode[] = [];
      if (hasStatusExtras(order)) {
        extras.push(<Fragment key="badges">{renderStatusBadges(order, 'neutral')}</Fragment>);
      }
      if (failed && canRetry) {
        extras.push(
          <ReadOnlyLock key="retry" active={retryWrite.demoReadOnly} message={demoReadOnlyActionMessage()}>
            <Button
              tone="secondary"
              className="button--sm"
              disabled={isRetrying || retryWrite.demoReadOnly}
              onClick={() => { handleRetry(order.internalOrderId, failed.destinationConnectionId); }}
            >
              {isRetrying ? copy.retry.retrying : copy.retry.action}
            </Button>
          </ReadOnlyLock>,
        );
      }
      return (
        <DisplayStatusBadge
          status={order.displayStatus}
          parcel={order.parcel}
          orderId={order.internalOrderId}
          syncError={deriveOrderHealth(order, orders).reason}
          extras={extras}
        />
      );
    },
    [orders, copy, retryMutation.isPending, retryMutation.variables, retryWrite.visible, retryWrite.demoReadOnly],
  );

  const columns: DataTableColumn<OrderRecord>[] = useMemo(
    () => [
      {
        id: 'select',
        // Header rendered manually for the indeterminate (tri-state) checkbox.
        header: (
          <CheckboxCell
            state={headerCheckboxState}
            onToggle={toggleSelectHeader}
            ariaLabel={
              headerCheckboxState === 'all' ? copy.row.unselectAll : copy.row.selectAll
            }
          />
        ),
        cell: (order) => renderSelectCheckbox(order),
        align: 'left',
        width: '2.5rem',
      },
      {
        id: 'order',
        width: '20%',
        // #2538 - OrderIdentityCell stacks a thumbnail, the order number and a meta line.
        lines: 2,
        header: copy.columns.order,
        cell: renderOrderCell,
      },
      {
        id: 'customer',
        width: '13%',
        // Non-sortable in react-table's model (#1713) — the header renders the
        // same per-label sort control as the merged columns, routed through
        // `applySort`, so every sortable header shares one affordance.
        header: <span className="orders-sortstack">{sortLabel(copy.columns.customer, 'customer')}</span>,
        cell: (order) => {
          const parsed = parsedFor(order);
          const name = customerName(parsed);
          if (!name) {
            return order.hasBuyerNote === true || (order.unreadBuyerMessages ?? 0) > 0 ? (
              <span className="orders-cell-stack">
                <OrderBuyerNoteHint hasBuyerNote={order.hasBuyerNote} preview={order.buyerNotePreview} />
                <OrderBuyerMessageHint unread={order.unreadBuyerMessages} />
              </span>
            ) : (
              <span className="text-muted">—</span>
            );
          }
          const city = parsed.shippingAddress?.city;
          return (
            <span className="orders-cell-stack">
              <span>{name}</span>
              {city ? <span className="text-muted orders-cell-sub">{city}</span> : null}
              <OrderBuyerNoteHint hasBuyerNote={order.hasBuyerNote} preview={order.buyerNotePreview} />
              <OrderBuyerMessageHint unread={order.unreadBuyerMessages} />
            </span>
          );
        },
      },
      {
        id: 'channel',
        width: '13%',
        header: copy.columns.channel,
        // Folds under the order name below 1024px (#1713) — the order cell then
        // renders the channel pill inline instead.
        hideBelow: 1024,
        // The sales channel only (#4562); where the order goes is on its page.
        cell: (order) => {
          const source = channelLabel(platformByConnection.get(order.sourceConnectionId));
          if (!source) return <span className="text-muted">—</span>;
          return (
            <span className="orders-cell-stack">
              <ConnectionChip
                connectionId={order.sourceConnectionId}
                name={connectionNames.get(order.sourceConnectionId) ?? null}
                loading={connectionsQuery.isLoading}
                channel={sourceChipChannel(order.sourceConnectionId, source)}
              />
            </span>
          );
        },
      },
      {
        id: 'status',
        width: '15%',
        // Non-sortable in react-table's model (#1713) — header uses the shared
        // per-label sort control (see the customer column).
        header: <span className="orders-sortstack">{sortLabel(copy.columns.status, 'status')}</span>,
        cell: renderStatusCell,
      },
      {
        id: 'shipment',
        width: '17%',
        // Merged dispatch column (#1713): fulfillment status + a late warning +
        // carrier. Not `sortable` - the header renders its own sort button.
        header: (
          <span className="orders-sortstack orders-sortstack--left">
            {sortLabel(copy.columns.shipment, 'fulfillment')}
          </span>
        ),
        cell: (order) => (
            <span className="orders-cell-stack">
              {renderShippingLine(order)}
              {renderCarrierLine(order)}
              {renderLabelLink(order)}
            </span>
        ),
      },
      {
        id: 'money',
        width: '15%',
        // #2538/#2555 - Total, payment badge, the sales-document line, an
        // optional tax-rate-conflict badge, the placed date (one date, #4562).
        lines: 5,
        align: 'right',
        // Merged money column (#1713): total + payment pill + placed,
        // each an independent per-label sort control in the header (#4026 adds
        // Placed). Not `sortable` — the header renders its own sort buttons.
        header: (
          <span className="orders-sortstack orders-sortstack--right">
            {sortLabel(copy.columns.total, 'total')}
            {sortLabel(copy.columns.payment, 'payment')}
            {sortLabel(copy.columns.placed, 'placedAt')}
          </span>
        ),
        cell: (order) => {
          const parsed = parsedFor(order);
          return (
            <span className="orders-cell-stack orders-cell-stack--end">
              <OrderAmount parsed={parsed} />
              <CappedBadges align="end" onMore={() => { openPeek(order.internalOrderId); }}>
                {renderMoneyBadges(order)}
              </CappedBadges>
              <OrderPlacedTime placedAt={parsed.placedAt} createdAt={order.createdAt} />
            </span>
          );
        },
      },
      {
        id: 'peek',
        width: '3rem',
        // #4026 — the arrow says the row opens a panel from the right.
        header: <span className="sr-only">{orders.peek.details}</span>,
        cell: (order) => (
          <PeekArrow
            label={interpolate(orders.peek.detailsAria, { ref: order.internalOrderId })}
            onOpen={() => { openPeek(order.internalOrderId); }}
          />
        ),
      },
    ],
    // Deps: columns rebuild when locale, the channel lookup, or a shared cell
    // renderer changes (the status cell tracks the retry's in-flight state).
    [
      locale,
      // Every header, label and badge word reads the `orders` namespace.
      orders,
      copy,
      format,
      platformByConnection,
      // `channelLabel` closes over the plugin registry as of #2088. The registry
      // array is referentially stable (a provider-level memo over a module
      // constant), so listing it costs no rebuild — but that invariant lives two
      // files away, and a stale closure here would render stale channel labels.
      platforms,
      // #3482 - the packer names under the packing stage.
      packerNameById,
      renderOrderCell,
      renderStatusCell,
      // Selection state — the select column re-renders as checkboxes toggle (#1109).
      selectedIds,
      headerCheckboxState,
      // Sort controls in the merged-column headers (#1713) — rebuild so the
      // active-state arrows track the current sort/dir. `sortLabel` is a
      // useCallback keyed on sort/dir, so this rebuilds exactly on a sort change.
      sortLabel,
      // Per-page snapshot cache + issuing-capability gate (#1713/#2552).
      parsedFor,
      hasIssuingCapability,
      // Which destinations pack for themselves (#2118) - the packed tick is
      // withheld for orders routed there.
      fulfilmentOwnedIds,
      // The shared Order cell renderer (#2091) — a `useCallback` over
      // `parsedFor`, so this rebuilds exactly when the parse cache does.
      renderOrderIdentity,
      // #4026 — the shared cell renderers and the peek opener.
      renderShippingLine,
      renderCarrierLine,
      renderLabelLink,
      renderMoneyBadges,
      labelHrefFor,
      carrierFor,
      openPeek,
    ],
  );

  // #3530 recovery pass — the column-visibility control filters/reorders the
  // OPTIONAL columns only. `select` (bulk-action checkbox) and `order` (row
  // identity) are structural, always first, and never offered as hideable —
  // hiding either would break bulk dispatch and the row's whole reason for
  // being, respectively. Mobile cards are untouched: `cardView` below reads
  // its own `title`/`subtitle` functions, never this `columns` array.
  const visibleColumns = useMemo(() => {
    const byId = new Map(columns.map((c) => [c.id, c] as const));
    const structural = [selectionEnabled ? byId.get('select') : undefined, byId.get('order')].filter(
      (c): c is DataTableColumn<OrderRecord> => c !== undefined,
    );
    const optional = visibleColumnIds
      .map((id) => byId.get(id))
      .filter((c): c is DataTableColumn<OrderRecord> => c !== undefined);
    // The peek arrow always closes the row, whatever the column arrangement.
    const trailing = byId.get('peek');
    return [...structural, ...optional, ...(trailing ? [trailing] : [])];
  }, [columns, visibleColumnIds, selectionEnabled]);

  // ── Saved views (#4241) ──────────────────────────────────────────────────────
  // The registry's cells close over query data (connections, packers, retry
  // state), so it is rebuilt only when that data changes: `useListView` memoizes
  // everything it derives on the registry's identity.
  const savedViewsCopy = orders.savedViews;
  const registry = useMemo(
    () =>
      createOrdersListRegistry({
        labels: {
          order: copy.columns.order,
          orderFields: savedViewsCopy.orderFields,
          customer: orders.listColumns.customer,
          customerName: savedViewsCopy.customerName,
          customerCity: savedViewsCopy.customerCity,
          customerNote: savedViewsCopy.customerNote,
          channel: orders.listColumns.channel,
          channelSource: savedViewsCopy.channelSource,
          channelDestination: savedViewsCopy.channelDestination,
          status: orders.listColumns.status,
          statusFields: savedViewsCopy.statusFields,
          shipment: orders.listColumns.shipment,
          shipmentState: savedViewsCopy.shipmentState,
          shipmentCarrier: savedViewsCopy.shipmentCarrier,
          money: orders.listColumns.money,
          total: copy.columns.total,
          payment: copy.columns.payment,
          document: savedViewsCopy.document,
          placed: copy.columns.placed,
          created: copy.columns.created,
        },
        viewNames: {
          [ORDER_VIEW_IDS.all]: orders.listFilters.anyStatus,
          ...orders.listFilters.healthLabels,
          [ORDER_VIEW_IDS.late]: orders.listFilters.views.late,
          [ORDER_VIEW_IDS.blocked]: orders.listFilters.views.blocked,
          [ORDER_VIEW_IDS.packBench]: orders.listFilters.views.packBench,
          [ORDER_VIEW_IDS.buyerNote]: orders.listFilters.views.buyerNote,
          [ORDER_VIEW_IDS.openReturn]: orders.listFilters.views.openReturn,
        },
        sortLabels: orders.listFilters.sortOptions,
        cells: {
          order: renderOrderCell,
          customerName: (order) => {
            const name = customerName(parsedFor(order));
            if (name) return <span className="orders-cell-stack"><span>{name}</span></span>;
            // A buyer with no name but a note leaves the note to speak for the row.
            return order.hasBuyerNote === true ? null : <span className="text-muted">—</span>;
          },
          customerCity: (order) => {
            const city = parsedFor(order).shippingAddress?.city;
            return city ? (
              <span className="orders-cell-stack">
                <span className="text-muted orders-cell-sub">{city}</span>
              </span>
            ) : null;
          },
          customerNote: (order) =>
            order.hasBuyerNote === true || (order.unreadBuyerMessages ?? 0) > 0 ? (
              <span className="orders-cell-stack">
                <OrderBuyerNoteHint hasBuyerNote={order.hasBuyerNote} preview={order.buyerNotePreview} />
                <OrderBuyerMessageHint unread={order.unreadBuyerMessages} />
              </span>
            ) : null,
          channelSource: (order) => {
            const source = channelLabel(platformByConnection.get(order.sourceConnectionId));
            if (!source) return <span className="text-muted">—</span>;
            return (
              <span className="orders-cell-stack">
                <ConnectionChip
                  connectionId={order.sourceConnectionId}
                  name={connectionNames.get(order.sourceConnectionId) ?? null}
                  loading={connectionsQuery.isLoading}
                  channel={sourceChipChannel(order.sourceConnectionId, source)}
                />
              </span>
            );
          },
          channelDestination: (order) => {
            const destPlatform = order.syncStatus[0]
              ? platformByConnection.get(order.syncStatus[0].destinationConnectionId)
              : undefined;
            // An order OpenLinker handles itself has no destination row; say where it
            // goes rather than leaving the target empty (#3482).
            const dest = isHandledInOpenLinker(order)
              ? orders.handledInOpenLinker.channelDestination
              : channelLabel(destPlatform);
            return dest ? (
              <span className="orders-cell-stack">
                <span className="text-muted orders-cell-sub">→ {dest}</span>
              </span>
            ) : null;
          },
          status: renderStatusCell,
          // The link goes under the carrier although it belongs to this part (`order` in the stylesheet).
          shipmentState: (order) => (
            <span className="orders-shipment-state">
              {renderShippingLine(order)}
              {renderLabelLink(order)}
            </span>
          ),
          shipmentCarrier: renderCarrierLine,
          moneyTotal: (order) => (
            <span className="orders-cell-stack orders-cell-stack--end">
              <OrderAmount parsed={parsedFor(order)} />
            </span>
          ),
          moneyPayment: (order) => {
            const pay = paymentBadge(parsedFor(order).paymentStatus, orders);
            return pay ? (
              <span className="orders-cell-stack orders-cell-stack--end">
                <StatusBadge tone={pay.tone} withDot compact>
                  {pay.label}
                </StatusBadge>
              </span>
            ) : null;
          },
          moneyDocument: (order) => {
            const parsed = parsedFor(order);
            return (
              <span className="orders-cell-stack orders-cell-stack--end">
                <CappedBadges align="end" onMore={() => { openPeek(order.internalOrderId); }}>
                  {/* The routed sales document (#2552, ADR-065), shared verbatim with the mobile card. */}
                  <SalesDocumentCell
                    internalOrderId={order.internalOrderId}
                    view={order.salesDocument}
                    layout="stack"
                    hasIssuingCapability={hasIssuingCapability}
                    connectionNames={connectionNames}
                  />
                  {/* #2254 - its own line: a conflict does not stop the invoice. */}
                  {hasTaxRateConflict(parsed) ? <TaxRateConflictBadge /> : null}
                  <UnlinkedCatalogueLinesBadge invoice={parsed.invoice} />
                  <WarehouseReleaseBadge invoice={parsed.invoice} />
                </CappedBadges>
              </span>
            );
          },
          moneyPlaced: (order) => {
            const placedAt = parsedFor(order).placedAt;
            return placedAt ? (
              <span className="orders-cell-stack orders-cell-stack--end">
                <OrderPlacedTime placedAt={placedAt} createdAt={order.createdAt} />
              </span>
            ) : null;
          },
          moneyCreated: (order) => (
            <span className="orders-cell-stack orders-cell-stack--end">
              <span className="text-muted orders-cell-sub mono tabular">
                <TimeDisplay iso={order.createdAt} format="datetime" />
              </span>
            </span>
          ),
        },
      }),
    // `channelLabel` and `sourceChipChannel` close over these lookups (see the
    // legacy columns memo above for why the registry array is a safe dep).
    [
      orders,
      copy,
      savedViewsCopy,
      format,
      platforms,
      platformByConnection,
      connectionNames,
      connectionsQuery.isLoading,
      parsedFor,
      renderOrderCell,
      renderStatusCell,
      renderShippingLine,
      renderCarrierLine,
      renderLabelLink,
      labelHrefFor,
      carrierFor,
      openPeek,
      hasIssuingCapability,
    ],
  );
  const viewCounts = useMemo<Record<string, number | undefined>>(
    () => ({
      [ORDER_VIEW_IDS.all]: summary?.total,
      [ORDER_VIEW_IDS.needsAttention]: summary?.needsAttention,
      [ORDER_VIEW_IDS.awaitingMapping]: summary?.awaitingMapping,
      [ORDER_VIEW_IDS.awaitingDispatch]: summary?.awaitingDispatch,
      [ORDER_VIEW_IDS.sourceDeleted]: summary?.sourceDeleted,
      [ORDER_VIEW_IDS.late]: slaSummary?.overdue,
      [ORDER_VIEW_IDS.blocked]: lifecycleSummary?.blocked,
      [ORDER_VIEW_IDS.packBench]: summary?.onPackBench,
      [ORDER_VIEW_IDS.buyerNote]: summary?.hasBuyerNote,
      [ORDER_VIEW_IDS.openReturn]: summary?.openReturn,
    }),
    [summary, slaSummary, lifecycleSummary],
  );
  // The flag is constant for this body's lifetime (the wrapper keys on it), so
  // the hook is called on the same path every render.
  const view = savedViews
    ? useListView<OrderRecord>({ registry, pageTitle: copy.title, counts: viewCounts })
    : null;

  // A selection belongs to the rows of one view: switching view swaps the rows underneath it.
  const activeViewId = view?.activeView.id;
  useEffect(() => {
    setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()));
  }, [activeViewId]);

  // One-time hand-over of the column choice the list used to keep in
  // localStorage: it seeds the draft (visible as an edit the operator can save
  // as a view) and the key is removed either way, so there is one source of
  // truth. A viewer who already has a view of their own keeps it untouched.
  const legacyColumnsHandled = useRef(false);
  const viewReady = view?.isReady === true;
  useEffect(() => {
    if (!view || !viewReady || legacyColumnsHandled.current) return;
    legacyColumnsHandled.current = true;
    if (!hasLegacyVisibleColumnsKey()) return;
    const remembered = readLegacyVisibleColumns();
    clearLegacyVisibleColumns();
    if (!remembered || view.activeView.scope !== 'system' || view.isEdited) return;
    const known = new Set<string>(ORDER_LIST_COLUMN_IDS);
    const ids = remembered.filter((id, index) => known.has(id) && remembered.indexOf(id) === index);
    if (ids.length === 0 || ids.join() === view.current.columns.join()) return;
    view.setColumns(ids);
  }, [view, viewReady]);

  const toViewColumns = view?.toColumns;
  const viewColumns = useMemo<DataTableColumn<OrderRecord>[]>(() => {
    if (!toViewColumns) return [];
    const select = columns.find((c) => c.id === 'select');
    const peek = columns.find((c) => c.id === 'peek');
    return [
      ...(selectionEnabled && select ? [select] : []),
      ...toViewColumns(),
      ...(peek ? [peek] : []),
    ];
  }, [toViewColumns, columns, selectionEnabled]);
  const tableColumns = view ? viewColumns : visibleColumns;

  function handleRetry(internalOrderId: string, destinationConnectionId: string): void {
    retryMutation.mutate(
      { internalOrderId, destinationConnectionId },
      {
        onSuccess: () => {
          showToast({
            tone: 'success',
            title: copy.retry.queuedTitle,
            description: copy.retry.queuedDescription,
          });
        },
        onError: (error) => {
          showToast({
            tone: 'error',
            title: copy.retry.failedTitle,
            description: describeApiError(error, 'orders'),
          });
        },
      },
    );
  }

  // Known total needs no page; only the floor ("100+") needs the rows, and only
  // while the total is unknown (#2957 review, S2). `null` = render nothing.
  const resultCount =
    totalStage.total !== null
      ? { value: totalStage.total, atLeast: false }
      : query.data
        ? { value: offset + query.data.items.length, atLeast: true }
        : null;

  const dispatchDefaultHint = interpolate(bulkCopy.dispatchDefaultHint, {
    cap: BULK_DISPATCH_MAX_ITEMS,
  });
  const dispatchHint = interpolate(bulkCopy.dispatchHint, {
    dispatchable: format.number(dispatchOrders.length),
    selected: format.number(selectedOrders.length),
    reasons: format.list(
      [
        ...leftOut.map(({ reason, count }) => plural(count, bulkCopy.leftOut[reason])),
        overCapExcluded > 0
          ? plural(overCapExcluded, bulkCopy.dispatchHintOverCap, { cap: BULK_DISPATCH_MAX_ITEMS })
          : null,
      ].filter((part): part is string => part !== null),
      'unit',
    ),
  });

  const peekOrder = peekIndex >= 0 ? items[peekIndex] : undefined;
  const peekView: OrderPeekView | null = peekOrder ? buildPeekView(peekOrder) : null;

  /**
   * The peek's packing row (#4526): where OpenLinker's own packing has got with
   * the order and who packs it, the time it was packed, or that a shop packs it.
   */
  function renderPeekPacking(order: OrderRecord): ReactNode {
    // An order OpenLinker packs itself links to its packing tasks; the board says who and where.
    const board = order.handledInOpenLinker ? (
      <Link className="peek-stack__link" to="/fulfillment">
        {orders.peek.packingBoard}
      </Link>
    ) : null;
    if (showsPackingStage(order)) {
      const stage = derivePackingStage(order.handledInOpenLinker, orders);
      return (
        <span className="peek-stack">
          <OrderPackingStage
            handled={order.handledInOpenLinker}
            who={derivePackerLabel(order.handledInOpenLinker, packerNameById, orders)}
          />
          {stage ? <span className="peek-stack__sub">{stage.hint}</span> : null}
          {board}
        </span>
      );
    }
    if (isFulfilmentOwnedByDestination(order.syncStatus, fulfilmentOwnedIds)) {
      return <span className="text-muted">{orders.peek.packedByShop}</span>;
    }
    const packedBy = order.packedByUserId ? packerNameById?.get(order.packedByUserId) : undefined;
    return (
      <span className="peek-stack">
        <span className="peek-stack__line">
          <OrderPackedTick
            packedAt={order.packedAt}
            layout="row"
            emptyFallback={<span className="text-muted">{orders.packedControl.notPacked}</span>}
          />
          {order.packedAt && packedBy ? <span className="text-muted">{packedBy}</span> : null}
        </span>
        {board}
      </span>
    );
  }

  /** The side panel's card says what the status says (#4661). */
  function derivePeekNext(order: OrderRecord): OrderPeekNextStep {
    const next = orders.peek.next;
    const extras = renderStatusBadges(order, 'full');
    const status = order.displayStatus;
    const guide = status ? displayStatusGuide(status.reason, displayStatusCopy, canShip) : null;
    if (!status || !guide) {
      return status?.kind === 'done'
        ? { icon: STATUS_ICON.done, title: next.delivered.title, text: next.delivered.text, extras }
        : { icon: STATUS_ICON.off, title: next.cancelled.title, text: next.cancelled.text, extras };
    }
    const dueView = formatShipBy(order.dispatchByAt ?? null);
    const sla = slaBadge(order.slaState, orders);
    const badge =
      status.kind === 'todo' && dueView ? (
        <StatusCardBadge tone={sla?.tone === 'error' ? 'err' : sla?.tone === 'warning' ? 'warn' : 'off'}>
          {dueView.remaining}
        </StatusCardBadge>
      ) : undefined;
    return { icon: STATUS_ICON[status.kind], title: guide.title, text: guide.text, badge, extras };
  }

  function buildPeekView(order: OrderRecord): OrderPeekView {
    const parsed = parsedFor(order);
    const sourcePlatform = platformByConnection.get(order.sourceConnectionId);
    const sourceLabel = channelLabel(sourcePlatform);
    const sourceShort = sourcePlatform
      ? resolvePlatformShortLabel(platforms, sourcePlatform)
      : undefined;
    const facts = orders.peek.facts;
    const shipTo = parsed.shippingAddress;
    const buyer = shipTo
      ? [shipTo.firstName, shipTo.lastName].filter(Boolean).join(' ').trim() || shipTo.company || null
      : null;
    const place = shipTo ? [shipTo.city, shipTo.country].filter(Boolean).join(', ') : '';
    const carrier = carrierFor(order);
    const point = parsed.pickupPoint;
    const pointKind = pickupPointKindLabel(point?.pointType);
    const due = order.dispatchByAt ?? null;
    const unpaid = paymentBlocksDispatch(parsed.paymentStatus);
    const rows: FactRow[] = [
      ...(buyer || place ? [{ key: 'recipient', label: facts.recipient, value: [buyer, place].filter(Boolean).join(', ') }] : []),
      ...(carrier || point
        ? [
            {
              key: 'delivery',
              label: facts.delivery,
              value: (
                <span className="peek-stack">
                  {carrier ? renderCarrierLine(order) : null}
                  {point ? (
                    <span className="peek-stack__sub">
                      <span>
                        {pointKind ?? orders.orderDeliveryPanel.pickup.label}{' '}
                        <span className="mono-text">{point.id}</span>
                        {point.description ? `, ${point.description}` : null}
                      </span>
                    </span>
                  ) : null}
                </span>
              ),
            },
          ]
        : []),
      ...(due ? [{ key: 'ship-by', label: facts.shipBy, value: <TimeDisplay iso={due} format="datetime" /> }] : []),
      // While unpaid the card already says so; the row would repeat it.
      ...(parsed.paymentStatus && !unpaid
        ? [{ key: 'payment', label: facts.payment, value: orders.orderDetailHeader.payment[parsed.paymentStatus] }]
        : []),
      // Packing says nothing while the buyer has not paid.
      ...(unpaid ? [] : [{ key: 'packing', label: facts.packing, value: renderPeekPacking(order) }]),
      {
        key: 'document',
        label: facts.document,
        value: (
          <span className="peek-stack__line">
            <SalesDocumentCell
              internalOrderId={order.internalOrderId}
              view={order.salesDocument}
              layout="row"
              hasIssuingCapability={hasIssuingCapability}
              connectionNames={connectionNames}
            />
            {hasTaxRateConflict(parsed) ? <TaxRateConflictBadge /> : null}
            <UnlinkedCatalogueLinesBadge invoice={parsed.invoice} />
            <WarehouseReleaseBadge invoice={parsed.invoice} />
          </span>
        ),
      },
    ];
    return {
      internalOrderId: order.internalOrderId,
      reference: parsed.orderNumber ?? order.internalOrderId,
      buyer,
      source: sourceLabel ? (
        <ConnectionChip
          connectionId={order.sourceConnectionId}
          name={connectionNames.get(order.sourceConnectionId) ?? null}
          loading={connectionsQuery.isLoading}
          channel={sourceChipChannel(order.sourceConnectionId, sourceLabel)}
        />
      ) : null,
      placed: parsed.placedAt ? (
        <TimeDisplay iso={parsed.placedAt} format="datetime" />
      ) : undefined,
      next: derivePeekNext(order),
      facts: rows,
      hasOpenReturn: order.openReturn != null,
      generateLabelHref: labelHrefFor(order),
      channelUrl:
        parsed.sourceExternalUrl && isSafeHttpUrl(parsed.sourceExternalUrl)
          ? parsed.sourceExternalUrl
          : undefined,
      channelName: sourceLabel,
      detail: (
        <OrderPeekDetail
          order={order}
          thumbLabel={(sourceShort ?? sourceLabel ?? '').slice(0, 1)}
          onOpenProduct={setProductPeekId}
        />
      ),
    };
  }

  return (
    <PageLayout
      eyebrow={copy.eyebrow}
      title={copy.title}
      actions={
        <>
          <div className="button-group">
            {/* #3775 - a plain link, no count: counting only what the map can answer
                needs each source's adapter, too much work for the busiest page. */}
            <Link className="button button--ghost button--sm" to="/orders/payments">
              {paymentKindsCopy.ordersListLink}
            </Link>
            {exportAccess.canWrite || exportAccess.demoReadOnly ? (
              <ReadOnlyLock
                active={exportAccess.demoReadOnly}
                message={demoReadOnlyActionMessage()}
              >
                <Button
                  tone="secondary"
                  className="button--sm"
                  disabled={exportAccess.demoReadOnly}
                  onClick={() => {
                    setExportScope('view');
                    setExportOpen(true);
                  }}
                >
                  {copy.export}
                </Button>
              </ReadOnlyLock>
            ) : null}
            {/* The control hides itself on a phone — cards ignore columns. With
                saved views the Columns panel in the filter row replaces it. */}
            {view ? null : (
              <span className="tour-anchor" data-tour="orders-columns">
                <OrderColumnVisibilityControl
                  visibleColumnIds={visibleColumnIds}
                  onVisibleColumnIdsChange={setVisibleColumnIds}
                />
              </span>
            )}
            <SyncNowAction
              connections={connectionsQuery.data ?? []}
              kind="orders"
              copy={copy.syncNow}
              testId="orders-sync-now"
              className="button--sm"
            />
          </div>
        </>
      }
    >
      {/* With saved views the health buckets and the old "Needs a look" row
          are built-in views (#4562). The legacy list keeps its health tabs:
          there is no other way to pick a health there. */}
      {view ? null : (
        <div className="list-statusbar">
          <OrderStatusTabs
            value={health}
            summary={summary}
            onChange={(next) => {
              filtersApi.setHealth(next);
            }}
          />
        </div>
      )}

      <OrderListFilterBar
        filtersApi={filtersApi}
        salesSpaces={salesSpaces}
        sources={connectionsQuery.data ?? []}
        tags={tagsQuery.data ?? []}
        tagById={lookupTag}
        summary={summary}
        resultCount={resultCount}
        storesPersonalData={storesPersonalData}
        formatDay={formatDay}
        columns={view ? <ColumnsPanel {...view.columnsPanel} /> : undefined}
        views={view ? <ViewsBar {...view.viewsBar} /> : undefined}
      />

      {view?.editedBar ? (
        <div className="sv-applied">
          <EditedBar {...view.editedBar} />
        </div>
      ) : null}
      {view?.repairBanner ? <RepairBanner {...view.repairBanner} /> : null}

      {query.isLoading || (view !== null && !view.isReady) ? (
        <DataTableSkeleton columns={tableColumns} rowAction label={copy.loading} />
      ) : query.error ? (
        <ErrorState
          title={copy.loadError}
          message={describeApiError(query.error, 'orders')}
          action={
            <Button
              onClick={() => {
                void query.refetch();
              }}
            >
              {copy.retry.action}
            </Button>
          }
        />
      ) : (query.data?.items.length ?? 0) === 0 ? (
        health === 'needs_attention' ? (
          // `off`: this arm is reached from the health segment's own click, which is
          // itself the operator-visible signal — no separate announcement is needed.
          <EmptyState
            liveRegion="off"
            title={copy.empty.allClear.title}
            message={copy.empty.allClear.message}
            action={<Button onClick={filtersApi.clearAll}>{copy.empty.allClear.action}</Button>}
          />
        ) : filterState.rateConflict ? (
          /*
            #2254 — sits ABOVE both single-filter arms, because two of them can be
            active at once. With the conflict filter and the invoicing filter both
            on and no rows, an arm claiming "nothing is blocked from invoicing"
            would be a statement about a set the other filter narrowed. So this
            one says "in this view" and offers to clear.

            `liveRegion` stays at the default `polite`, not `off`: like the
            `hasActiveFilters` arm it sits beside, it is reached by a transition
            from a loaded table rather than from the operator's own click on a
            segment that already announced itself.
          */
          <EmptyState
            title={copy.empty.rateConflict.title}
            message={copy.empty.rateConflict.message}
            action={<Button onClick={filtersApi.clearAll}>{copy.empty.rateConflict.action}</Button>}
          />
        ) : filterState.invoicingBlocked ? (
          /*
            #2100 — `invoicing=blocked` gets its own copy ahead of the generic
            `hasActiveFilters` arm below: "no orders matched" is technically true
            but uninformative for a state whose entire point is "nothing is
            currently blocked from invoicing" — a good outcome, not a narrowed
            search coming up empty. Checked before `hasActiveFilters` (which would
            otherwise catch it too, since `salesDocumentBlocked` is one of the
            `FILTER_PARAMS`) so this copy isn't shadowed by the generic one.
          */
          <EmptyState
            liveRegion="off"
            title={copy.empty.invoicingBlocked.title}
            message={copy.empty.invoicingBlocked.message}
            action={<Button onClick={filtersApi.clearAll}>{copy.empty.invoicingBlocked.action}</Button>}
          />
        ) : filterState.waitingInOpenLinker ? (
          /*
            #3482 - nothing waiting is a good outcome, not a narrowed search coming
            up empty. Worded "in this view" because other filters may be on.
          */
          <EmptyState
            title={copy.empty.waiting.title}
            message={copy.empty.waiting.message}
            action={<Button onClick={filtersApi.clearAll}>{copy.empty.waiting.action}</Button>}
          />
        ) : filterState.onPackBench ? (
          /* #3482 - an empty pack bench is a good outcome too. */
          <EmptyState
            title={copy.empty.packBench.title}
            message={copy.empty.packBench.message}
            action={<Button onClick={filtersApi.clearAll}>{copy.empty.packBench.action}</Button>}
          />
        ) : filterState.routingBlocked ? (
          /*
            #2703 / #2704 — `routing=blocked` counts only routing decisions that
            named an unreachable destination, so an empty result is a good
            outcome, not a narrowed search coming up empty. Ahead of the generic
            `hasActiveFilters` arm for the same reason as `invoicingBlocked`
            above, and worded "in this view" because other filters may be on.
          */
          <EmptyState
            title={copy.empty.routingBlocked.title}
            message={copy.empty.routingBlocked.message}
            action={<Button onClick={filtersApi.clearAll}>{copy.empty.routingBlocked.action}</Button>}
          />
        ) : debouncedSearch ? (
          /*
            #3529 (mockup M4 `noresults`) — its own arm, ahead of the generic
            `hasActiveFilters` one below: "no orders match the current
            filters" is technically true but does not quote the query back,
            which the mockup's no-results state does. "Clear search" clears
            ONLY the search param — other filters stay, unlike every other
            arm's "clear filters" action.
          */
          <EmptyState
            title={interpolate(filterCopy.noResults.title, { query: debouncedSearch })}
            message={
              storesPersonalData === false
                ? filterCopy.noResults.messageNoPii
                : filterCopy.noResults.message
            }
            action={
              <Button
                onClick={() => {
                  filtersApi.setSearch('');
                }}
              >
                {filterCopy.noResults.clearSearch}
              </Button>
            }
          />
        ) : filtersApi.hasActiveFilters ? (
          /*
            #2148 — one arm for every narrowing filter, not one arm per param.
            `health` used to be the only filter with an arm, so `due=breaching`,
            `slaState`, `fulfillmentState`, `sourceConnectionId` and the date
            range all fell through to "No order records have been synced yet" —
            a statement about the whole dataset, read by an operator who has
            thousands of orders and simply filtered to a narrow slice. The
            recovery action was a link to /connections, which left the filter
            applied and pointed at an ingestion problem that did not exist.

            No `liveRegion` override here (defaults to "polite"): unlike its
            sibling arms, this one is reached by a transition from a prior loaded
            table (the operator applies a filter and the table is replaced by this
            card), which is exactly the case `feedback-state.tsx` reserves the
            "polite" default for.
          */
          <EmptyState
            title={filterCopy.noFilterResults.title}
            message={
              scopeDescription
                ? interpolate(filterCopy.noFilterResults.message, { summary: scopeDescription })
                : filterCopy.noFilterResults.messageNoSummary
            }
            action={
              <Button onClick={filtersApi.clearAll}>{filterCopy.noFilterResults.clearFilters}</Button>
            }
          />
        ) : (
          // `off`: this arm renders on initial page load with no prior loaded state
          // to transition from (an operator landing on an empty, never-synced deployment).
          <EmptyState
            liveRegion="off"
            title={copy.empty.noOrders.title}
            message={copy.empty.noOrders.message}
            action={
              <Link className="button button--primary" to="/connections">
                {copy.empty.noOrders.action}
              </Link>
            }
          />
        )
      ) : (
        <>
          {/* #3963 - the actions that fix every order the filter shows. */}
          {filterState.paymentNotSent ? (
            <PaymentWritebackBulkBar
              internalOrderIds={(query.data?.items ?? []).map((order) => order.internalOrderId)}
            />
          ) : null}
          <div data-tour="orders-table">
          <DataTable
            caption={copy.tableCaption}
            columns={tableColumns}
            rows={query.data?.items ?? []}
            rowKey={(order) => order.internalOrderId}
            // Top-aligns every cell in the row (#2091, `.orders-table td`). Row
            // height here comes from the money column's four-item stack, so a
            // middle-aligned Order cell sat below the top-aligned expander and
            // beside a centred checkbox — three anchors in one row.
            className="orders-table list-table--fixed list-table--peek"
            stickyLeftColumns={selectionEnabled ? 2 : 1}
            // #4026 — the peek arrow stays pinned right, like the identity
            // columns on the left; only the middle columns scroll.
            stickyRightColumns={1}
            footer={
              selectionEnabled && selectedOrders.length > 0 ? (
              <BulkActionBar
                data-testid="orders-bulk-bar"
                count={selectedOrders.length}
                selectedLabel={copy.bulk.selected}
                hint={
                  <span data-testid="orders-bulk-hint">
                    {selectionBlockReason ??
                      (dispatchOrders.length < selectedOrders.length
                        ? dispatchHint
                        : distinctSelectedSources > 1
                          ? plural(distinctSelectedSources, copy.bulk.multiSourceHint, {
                              hint: dispatchDefaultHint,
                            })
                          : dispatchDefaultHint)}
                  </span>
                }
                actions={
                  <>
                    <Button tone="ghost" onClick={clearSelection}>
                      {copy.bulk.clear}
                    </Button>
                    {bulkVisible ? (
                      <ReadOnlyLock active={bulkLocked} message={demoReadOnlyActionMessage()}>
                        <BulkTagPopover
                          selectedOrders={selectedOrders}
                          disabledReason={bulkLocked ? demoReadOnlyActionMessage() : selectionBlockReason}
                        />
                      </ReadOnlyLock>
                    ) : null}
                    {bulkVisible ? (
                      <ReadOnlyLock active={bulkLocked} message={demoReadOnlyActionMessage()}>
                        <Button
                          tone="secondary"
                          data-testid="orders-bulk-read"
                          disabled={
                            bulkLocked || selectionBlockReason !== null || noteSplit.candidates.length === 0
                          }
                          title={
                            selectionBlockReason ??
                            (noteSplit.candidates.length === 0
                              ? copy.bulk.noUnreadNote
                              : undefined)
                          }
                          onClick={() => { setBulkReadOpen(true); }}
                        >
                          {bulkCopy.read.trigger}
                        </Button>
                      </ReadOnlyLock>
                    ) : null}
                    {bulkVisible && omsRouting === 'on' ? (
                      <ReadOnlyLock active={bulkLocked} message={demoReadOnlyActionMessage()}>
                        <Button
                          tone="secondary"
                          data-testid="orders-bulk-packing"
                          disabled={bulkLocked || selectionBlockReason !== null}
                          title={selectionBlockReason ?? undefined}
                          onClick={() => { setBulkPackingOpen(true); }}
                        >
                          {interpolate(bulkCopy.sendToPacking.trigger, {
                            count: format.number(selectedOrders.length),
                          })}
                        </Button>
                      </ReadOnlyLock>
                    ) : null}
                    {bulkVisible && (isAdmin || bulkLocked) ? (
                      <ReadOnlyLock active={bulkLocked} message={demoReadOnlyActionMessage()}>
                        <Button
                          tone="danger"
                          data-testid="orders-bulk-cancel"
                          disabled={bulkLocked || selectionBlockReason !== null}
                          title={selectionBlockReason ?? undefined}
                          onClick={() => { setBulkCancelOpen(true); }}
                        >
                          {interpolate(bulkCopy.cancel.trigger, {
                            count: format.number(selectedOrders.length),
                          })}
                        </Button>
                      </ReadOnlyLock>
                    ) : null}
                    {exportAccess.canWrite ? (
                      <Button
                        tone="secondary"
                        onClick={() => {
                          setExportScope('selected');
                          setExportOpen(true);
                        }}
                      >
                        {interpolate(copy.exportSelected, {
                          count: format.number(selectedOrders.length),
                        })}
                      </Button>
                    ) : null}
                    <Button
                      tone="primary"
                      data-testid="orders-bulk-dispatch"
                      disabled={dispatchOrders.length === 0}
                      title={dispatchOrders.length === 0 ? copy.bulk.noneDispatchable : undefined}
                      onClick={() => { setBulkOpen(true); }}
                    >
                      {interpolate(copy.bulk.dispatch, { count: format.number(dispatchOrders.length) })}
                    </Button>
                  </>
                }
              />
              ) : undefined
            }
            // Row click or "Details" opens the order peek (#4026), which
            // replaced the inline expanded row; ↑ ↓ / J K walk the rows.
            onRowClick={(order) => {
              openPeek(order.internalOrderId);
            }}
            rowClassName={(order) =>
              order.internalOrderId === peekId ? 'list-row--peek' : undefined
            }
            // Server-side ordering (#944/#1713): every sortable header (customer,
            // status, and the merged shipment/money columns) renders its own
            // per-label sort control that calls `applySort` directly, so no
            // column is react-table-sortable and `onSortChange` never fires.
            // `manualSorting` keeps react-table from client-sorting the page.
            manualSorting
            cardView={{
              // Per-row select stays usable in the mobile card layout (#1109/#1620).
              select: selectionEnabled ? (order) => renderSelectCheckbox(order) : undefined,
              // The SAME renderer as the desktop Order column (#2091). Safe to
              // put a link + Copy button here because this page drives its rows
              // with `expandable` and passes no `rowHref`: `DataTableCard` only
              // wraps `title` + `subtitle` in the row's own `<Link>` when a
              // href exists, and nesting interactive content inside that anchor
              // is what bit Invoices (#2090).
              title: renderOrderIdentity,
              // Same rules as the desktop row (#4562): no destination, only the placed date.
              subtitle: (order) => {
                const source = channelLabel(platformByConnection.get(order.sourceConnectionId));
                const placedAt = parsedFor(order).placedAt;
                return (
                  <span className="orders-card-sub">
                    {source ? (
                      <ConnectionChip
                        connectionId={order.sourceConnectionId}
                        name={connectionNames.get(order.sourceConnectionId) ?? null}
                        loading={connectionsQuery.isLoading}
                        channel={sourceChipChannel(order.sourceConnectionId, source)}
                      />
                    ) : null}
                    <OrderPlacedTime placedAt={placedAt} createdAt={order.createdAt} />
                  </span>
                );
              },
              // Scannable essentials shown before expanding (#1713): a tight
              // facts grid (total / payment / invoice / customer / shipment).
              // The items line that used to head this block moved out with
              // #2091 — the card title now carries the first item name and the
              // `+N` chip, and printing the same two strings twice, 20px apart,
              // is not a summary.
              summary: (order) => {
                const parsed = parsedFor(order);
                const cust = customerName(parsed);
                return (
                  <div className="orders-card-summary">
                    <dl className="orders-card-facts">
                      <div>
                        <dt>{copy.cardFacts.total}</dt>
                        {/* The total carries the payment state, as on the desktop row. */}
                        <dd>
                          <OrderAmount parsed={parsed} />
                        </dd>
                      </div>
                      <div>
                        <dt>{copy.cardFacts.stock}</dt>
                        <dd>
                          {/* SAME component as the desktop status cell. An
                              absent value renders an em dash, never a "fine"
                              claim - see `lib/stock-at-risk.ts`. */}
                          <StockAtRiskBadge
                            shortfalls={order.reservationShortfalls}
                            layout="row"
                            emptyFallback="—"
                          />
                        </dd>
                      </div>
                      <div>
                        <dt>{copy.cardFacts.return}</dt>
                        <dd>
                          {/* SAME component as the desktop status cell (#2998). */}
                          <OrderOpenReturnBadge
                            openReturn={order.openReturn}
                            layout="row"
                            emptyFallback="—"
                          />
                        </dd>
                      </div>
                      <div>
                        <dt>{copy.cardFacts.document}</dt>
                        <dd>
                          {/* SAME component as the desktop cell (#2552) — this
                              used to be a hand-duplicated parallel render
                              path, and the two diverged. */}
                          <SalesDocumentCell
                            internalOrderId={order.internalOrderId}
                            view={order.salesDocument}
                            layout="row"
                            hasIssuingCapability={hasIssuingCapability}
                            connectionNames={connectionNames}
                          />
                          {hasTaxRateConflict(parsed) ? <TaxRateConflictBadge /> : null}
                          <UnlinkedCatalogueLinesBadge invoice={parsed.invoice} />
                          <WarehouseReleaseBadge invoice={parsed.invoice} />
                        </dd>
                      </div>
                      <div>
                        <dt>{copy.cardFacts.customer}</dt>
                        <dd>
                          {cust ?? '—'}
                          <OrderBuyerMessageHint unread={order.unreadBuyerMessages} />
                        </dd>
                      </div>
                      {order.hasBuyerNote === true ? (
                        <div className="orders-card-facts__wide">
                          <dt>{copy.cardFacts.buyerNote}</dt>
                          <dd>
                            <OrderBuyerNoteHint
                              hasBuyerNote={order.hasBuyerNote}
                              preview={order.buyerNotePreview}
                              layout="card"
                            />
                          </dd>
                        </div>
                      ) : null}
                      {showsPackingStage(order) ? (
                        <div>
                          <dt>{copy.cardFacts.packing}</dt>
                          <dd>
                            <OrderPackingStage
                              handled={order.handledInOpenLinker}
                              who={derivePackerLabel(order.handledInOpenLinker, packerNameById, orders)}
                            />
                          </dd>
                        </div>
                      ) : isFulfilmentOwnedByDestination(order.syncStatus, fulfilmentOwnedIds) ? null : (
                        <div>
                          <dt>{copy.cardFacts.packed}</dt>
                          <dd>
                            {/* SAME component as the desktop cell. On a narrow
                                viewport the desktop tick becomes a labelled fact,
                                so the empty case needs a dash rather than nothing —
                                a <dd> may not be empty. */}
                            <OrderPackedTick
                              packedAt={order.packedAt}
                              layout="row"
                              emptyFallback="—"
                            />
                          </dd>
                        </div>
                      )}
                      <div className="orders-card-facts__wide">
                        <dt>{copy.cardFacts.shipment}</dt>
                        <dd>
                          <span className="orders-cell-stack">
                            {renderCarrierLine(order)}
                            {renderLabelLink(order)}
                          </span>
                        </dd>
                      </div>
                    </dl>
                  </div>
                );
              },
              // The SAME status word + popover (Retry inside) as the desktop
              // Status cell, and only the overdue warning, never a countdown (#4562).
              meta: (order) => {
                const overdueHours = overdueHoursFor(order);
                return (
                  <span className="data-table__badge-row">
                    {renderStatusCell(order)}
                    {overdueHours !== null ? (
                      <StatusBadge tone="warning" withDot compact>
                        {interpolate(copy.overdueBy, { hours: overdueHours })}
                      </StatusBadge>
                    ) : null}
                  </span>
                );
              },
            }}
          />
          </div>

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

      <OrderPeek
        view={peekView}
        position={peekIndex + 1}
        count={items.length}
        onNavigate={navigatePeek}
        onOpenChange={(open) => {
          if (!open) setPeekId(null);
        }}
      />
      <ProductPeekById
        productId={productPeekId}
        onClose={() => {
          setProductPeekId(null);
        }}
      />

      <BulkDispatchDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        orders={dispatchOrders}
        channelLabelFor={channelLabelForBulk}
        onComplete={clearSelection}
      />

      <BulkCancelDialog
        open={bulkCancelOpen}
        onOpenChange={setBulkCancelOpen}
        orderIds={selectedOrders.map((o) => o.internalOrderId)}
        onComplete={clearSelection}
        connectionNames={connectionNames}
      />

      <BulkBuyerNoteReadDialog
        open={bulkReadOpen}
        onOpenChange={setBulkReadOpen}
        orders={selectedOrders}
        onComplete={clearSelection}
      />

      <BulkSendToPackingDialog
        open={bulkPackingOpen}
        onOpenChange={setBulkPackingOpen}
        orders={selectedOrders}
        onComplete={clearSelection}
      />

      {view ? <ViewDialogs {...view.dialogs} /> : null}

      <OrderExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        filters={filters}
        filteredCount={totalStage.total}
        selectedOrders={selectedOrders}
        initialScope={exportScope}
        scopeDescription={scopeDescription}
        onContinueInBackground={exportToast.track}
      />
    </PageLayout>
  );
}
