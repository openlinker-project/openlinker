/**
 * Orders List Page
 *
 * Operator triage queue for the orders backbone (#778, redesigned #929;
 * filter/sort bar + identity-cell fixes #939). Composes:
 * — status segments (5 clickable `MetricCard`s backed by the single
 *   `/orders/status-summary` count endpoint) that **partition** the order set,
 *   so the counts sum to the total and double as the `health` URL-state filter;
 * — the search + filter bar (`OrderListFilterBar`, #3507 / mockup
 *   m4b-orders-filters): search, "Filters (n)" disclosing a grouped panel (a
 *   bottom sheet on a phone), active filter chips and one quick-filter row —
 *   all URL-state-backed through `useOrderListFilters`;
 * — a dense `DataTable` whose rows lead with human identity — the shared
 *   `OrderIdentityCell` since #2091, so this page, Shipments and Invoices answer
 *   "which order is this row?" with one renderer instead of three (#1996) —
 *   surface customer + contents (parsed from `orderSnapshot`, with an email
 *   fallback when the source omits a buyer name — #939), the source→destination
 *   channel, one reconciled health `StatusBadge` (`deriveOrderHealth`, replacing
 *   the per-destination list and the blank "—"), a "Created" time, a **Ship-by**
 *   SLA countdown (#927; server-sorted soonest-first, with a
 *   "breaching ≤24h / overdue" filter chip), a ghost Payment column (#928), and
 *   an inline Retry for failed rows;
 * — loading / error / empty (incl. all-clear) states via shared feedback prims.
 *
 * Pure presentation — all data flows through feature query hooks; no transport
 * logic at this layer.
 *
 * @module pages/orders
 */
import { OrderBuyerMessageHint } from '../../features/buyer-messages';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArchiveIcon, BulkActionBar, Button, CheckIcon, CheckboxCell, DataTable, EmptyState, ErrorIcon, ErrorState, LabelTagIcon, ListPagination, PageLayout, PauseIcon, StatusBadge, StatusCardBadge, TimeDisplay, TruckIcon, WarningIcon } from '@openlinker/ui';
import type { DataTableColumn, FactRow, StatusBadgeTone } from '@openlinker/ui';
import { DataTableSkeleton } from '../../shared/ui/data-table-skeleton';
import { useToast } from '../../shared/ui/toast-provider';
import { formatShipBy, type ShipByLevel } from '../../shared/format/format-ship-by';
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
import { OrderPhaseOrWaitingBadge } from '../../features/orders/components/order-phase-or-waiting-badge';
import { OrderPackingStage } from '../../features/orders/components/order-packing-stage';
import {
  derivePackerLabel,
  derivePackingStage,
  deriveWaiting,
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
import { useIsAdmin, useWriteAccess } from '../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../shared/config/demo-mode';
import { useDemoMode, useStoresPersonalData } from '../../features/system';
import { captureDemoEvent } from '../../features/demo';
import { parseOrderSnapshot } from '../../features/orders/api/order-snapshot.schema';
import { deriveOrderHealth, slaBadge, fulfillmentBadge } from '../../features/orders/lib/order-health';
import { paymentBadge } from '../../features/orders/lib/order-row';
import { OrderIdentityCell } from '../../features/orders';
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
import { deriveDeliveryOutcome, hasLiveOlCarrierRoute } from '../../features/orders/lib/delivery-outcome';
import { DeliveryOutcomeChip } from '../../features/orders/components/delivery-chip';
import { OrderPaymentMarker } from '../../features/orders/components/order-payment-marker';
import { PaymentWritebackBulkBar } from '../../features/orders/components/payment-writeback-bulk-bar';
import { resolveDeliveryOwner } from '../../features/orders/lib/delivery-owner';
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
import { GiftsGuide } from '../../features/gifts';
import { OrderListFilterBar } from '../../features/orders/components/order-list-filter-bar';
import { OrderStatusTabs } from '../../features/orders/components/order-status-tabs';
import { OrderAttentionSummary } from '../../features/orders/components/order-attention-summary';
import { OrderPeek, type OrderPeekNextStep, type OrderPeekView } from '../../features/orders/components/order-peek';
import {
  canOfferGenerateLabel,
  paymentBlocksDispatch,
  selectOrderPeekNextKind,
} from '../../features/orders/lib/order-peek-next';
import { pickupPointKindLabel } from '../../features/orders/lib/pickup-point-kind';
import { OrderShipmentPopover } from '../../features/orders/components/order-shipment-popover';
import { CappedBadges, PeekArrow } from '../../shared/ui/capped-badges';
import {
  describeOrderFilterScope,
  type OrderFilterChipContext,
} from '../../features/orders/lib/order-filter-descriptors';
import {
  ConnectionChip,
  readConnectionEnvironment,
  useConnectionsQuery,
  type ConnectionChipChannel,
  type ConnectionEnvironment,
} from '../../features/connections';
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../features/mappings';
import { SyncNowAction } from '../../features/sync-jobs';
import { usePlatforms } from '../../shared/plugins';
import { describeApiError } from '../../shared/api/describe-api-error';

const PAGE_SIZE = 20;

/**
 * Whether the row's delivery rider is one OpenLinker could take over (#1776) —
 * drives the quiet accent-edge + caret marker on a shop-fulfilled chip. The list
 * stays button-free; the fix-it action lives on the order detail.
 */
function isTakeoverRider(rider: OrderRecord['deliveryRider']): boolean {
  return (
    rider?.rider === 'unmapped' || rider?.rider === 'not-connected' || rider?.rider === 'disabled'
  );
}

/** Map the neutral ship-by urgency level (#927) to a StatusBadge tone. */
const SHIP_BY_TONE: Record<ShipByLevel, StatusBadgeTone> = {
  ok: 'info',
  soon: 'warning',
  overdue: 'error',
};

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
 * Cockpit "data freshness" instant - the freshest `updatedAt` across visible
 * rows, or `null` when there is none. The page renders it as a locale-aware
 * time through `useFormat`.
 */
function freshestUpdate(items: readonly OrderRecord[]): string | null {
  let mostRecentMs = 0;
  for (const item of items) {
    const ms = Date.parse(item.updatedAt);
    if (Number.isFinite(ms) && ms > mostRecentMs) mostRecentMs = ms;
  }
  return mostRecentMs === 0 ? null : new Date(mostRecentMs).toISOString();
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
 * The Status cell's badges (#4026), shared by the table (capped) and the order
 * peek (all of them). Every badge sits BESIDE health, never instead of it:
 * `OrderHealthValues` is a partition whose values sum to the status tabs.
 */
function renderStatusBadges(
  order: OrderRecord,
  options: { phase?: boolean; health?: boolean; routing?: OrderDestinationRoutingDisplay } = {},
): ReactElement {
  const h = deriveOrderHealth(order);
  return (
    <>
      {options.health === false ? null : (
        <StatusBadge tone={h.tone} withDot compact>
          {h.label}
        </StatusBadge>
      )}
      {/* #4289 - only visible on the Hidden view; beside health, never inside it. */}
      <OrderHiddenBadge hiddenAt={order.hiddenAt} personalDataErasedAt={order.personalDataErasedAt} />
      {/* #2310 — the phase says what stage it is at (ADR-059). */}
      {options.phase === false ? null : <OrderPhaseOrWaitingBadge order={order} compact />}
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
        display={options.routing ?? 'full'}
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
      {h.reason && options.health !== false ? (
        <span className="orders-status-reason" title={h.reason}>
          {h.reason}
        </span>
      ) : null}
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
      connectionName: (id) => connectionNames.get(id),
      tagById: lookupTag,
      formatDay,
      copy: orders,
    }),
    [connectionNames, lookupTag, formatDay, orders],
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

  // id → sandbox/production for the source chip (#3670): two Allegro connections
  // share a platform label and a dot hue, so the environment is what tells a
  // sandbox row from a production one at a glance.
  const environmentByConnection = useMemo(() => {
    const map = new Map<string, ConnectionEnvironment | null>();
    (connectionsQuery.data ?? []).forEach((c) => {
      map.set(c.id, readConnectionEnvironment(c.config));
    });
    return map;
  }, [connectionsQuery.data]);

  const sourceChipChannel = (connectionId: string, label: string): ConnectionChipChannel => {
    const platformType = platformByConnection.get(connectionId);
    return {
      platformType,
      label,
      shortLabel: platformType ? resolvePlatformShortLabel(platforms, platformType) : undefined,
      environment: environmentByConnection.get(connectionId),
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
      const firstItem = parsed.items[0];
      const tags = (order.tagIds ?? [])
        .map((id) => tagById.get(id))
        .filter((t): t is OrderTag => t !== undefined);
      return (
        <OrderIdentityCell
          orderId={order.internalOrderId}
          orderNumber={parsed.orderNumber}
          firstItemName={firstItem?.name}
          firstItemImageUrl={firstItem?.imageUrl}
          itemCount={parsed.items.length}
          onNavigate={() => captureDemoEvent('demo_order_opened', {})}
          tags={tags}
          hasGift={parsed.items.some((item) => item.gift != null)}
          hasBundle={order.hasBundle === true}
          thumbnailSize="md"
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
  const isDispatchable = (order: OrderRecord): boolean =>
    order.fulfillmentState !== 'dispatched' && order.fulfillmentState !== 'delivered';

  const selectedOrders = useMemo(
    () => items.filter((o) => selectedIds.has(o.internalOrderId)),
    [items, selectedIds],
  );
  const dispatchOrders = useMemo(
    () =>
      capSelectionPerSource(selectedOrders.filter(isDispatchable), BULK_DISPATCH_MAX_ITEMS),
    [selectedOrders],
  );
  const shippedExcluded = selectedOrders.filter((o) => !isDispatchable(o)).length;
  const overCapExcluded = selectedOrders.length - shippedExcluded - dispatchOrders.length;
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

  const deliveryOutcomeFor = useCallback(
    (order: OrderRecord) =>
      deriveDeliveryOutcome({
        processorKind: order.deliveryResolution?.processorKind,
        hasMethod: Boolean(order.sourceDeliveryMethodId ?? order.sourceDeliveryMethodName),
        // Snapshot-only divergence (documented, not silent): the list uses the
        // rollup `fulfillmentState`; the detail uses booked-shipment presence.
        isFulfilled:
          order.fulfillmentState === 'dispatched' || order.fulfillmentState === 'delivered',
        processorAvailable: order.deliveryResolution?.processorAvailable,
        cancelled: parsedFor(order).status === 'cancelled',
      }),
    [parsedFor],
  );

  const renderShipmentBadges = useCallback(
    (order: OrderRecord): ReactElement => {
      const f = fulfillmentBadge(order.fulfillmentState, orders);
      // BE-owned SLA bucket drives the badge (#1108); the live countdown stays
      // client-side, falling back to the client-derived urgency for older
      // payloads without slaState.
      const sla = slaBadge(order.slaState, orders);
      const due = order.dispatchByAt ?? null;
      const view = formatShipBy(due);
      // Estimated ship-by qualifier (#1776): "est." when the deadline is an
      // OL-side estimate (Erli), absent for marketplace commitments (Allegro).
      const estMark = order.dispatchByEstimated ? (
        <span
          className="text-muted"
          aria-label={copy.estimated.aria}
          title={copy.estimated.title}
        >
          {copy.estimated.mark}{' '}
        </span>
      ) : null;
      // Mapping-aware delivery chip (#1793): outcome + rider stacked.
      const deliveryOutcome = deliveryOutcomeFor(order);
      const canGenerateLabel = labelHrefFor(order) !== undefined;
      return (
        <>
          {/* Packed sits FIRST: the shipment cell reads as time (packed →
              shipped → due → carrier). */}
          {isFulfilmentOwnedByDestination(order.syncStatus, fulfilmentOwnedIds) ? null : (
            <OrderPackedTick packedAt={order.packedAt} layout="stack" emptyFallback={null} />
          )}
          {/* #3482 - where an order OpenLinker handles itself has got in packing. */}
          {showsPackingStage(order) ? (
            <OrderPackingStage
              handled={order.handledInOpenLinker}
              who={derivePackerLabel(order.handledInOpenLinker, packerNameById, orders)}
            />
          ) : null}
          {/* With "Generate label" on offer the passive fulfillment badge
              steps aside: the CTA resolves the state it would describe. */}
          {canGenerateLabel ? null : (
            <StatusBadge tone={f.tone} withDot compact>
              {f.label}
            </StatusBadge>
          )}
          {sla ? (
            <span className="orders-shipby-row">
              <StatusBadge tone={sla.tone} withDot compact>
                {sla.label}
              </StatusBadge>
              {view ? (
                <span className="text-muted orders-cell-sub mono tabular">
                  {estMark}
                  {view.remaining}
                </span>
              ) : null}
            </span>
          ) : due && view ? (
            <StatusBadge tone={SHIP_BY_TONE[view.level]} withDot compact>
              {estMark}
              {view.remaining}
            </StatusBadge>
          ) : null}
          {/* The owner badge says who ships; a quiet accent edge + caret marks
              the rows OpenLinker could take over (#1776). */}
          <DeliveryOutcomeChip
            outcome={deliveryOutcome}
            owner={resolveDeliveryOwner(
              order.deliveryResolution,
              order.deliveryRider,
              connectionInfoById,
            )}
            switchable={deliveryOutcome === 'shop-fulfilled' && isTakeoverRider(order.deliveryRider)}
          />
        </>
      );
    },
    [parsedFor, labelHrefFor, deliveryOutcomeFor, fulfilmentOwnedIds, packerNameById, connectionInfoById],
  );

  const renderMoneyBadges = useCallback(
    (order: OrderRecord): ReactElement => {
      const parsed = parsedFor(order);
      const pay = paymentBadge(parsed.paymentStatus, orders);
      return (
        <>
          {pay ? (
            <StatusBadge tone={pay.tone} withDot compact>
              {pay.label}
            </StatusBadge>
          ) : null}
          {/* The routed sales document (#2552, ADR-065), shared verbatim with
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
      const destPlatform = order.syncStatus[0]
        ? platformByConnection.get(order.syncStatus[0].destinationConnectionId)
        : undefined;
      const dest = channelLabel(destPlatform);
      // Multi-destination indicator (#1713): an order fanned out to more than
      // one destination shows `→ Dest +N` where N is the extra destinations.
      const extraDests = order.syncStatus.length > 1 ? order.syncStatus.length - 1 : 0;
      // The inline Retry lives under the order name rather than in its own
      // trailing column (#1713): a column that only ever renders for failed
      // rows widened the table past the viewport for every other row.
      const failed = order.syncStatus.find((s) => s.status === 'failed');
      const canRetry =
        failed !== undefined &&
        order.recordStatus !== 'awaiting_mapping' &&
        order.recordStatus !== 'source_deleted' &&
        retryWrite.visible;
      const isRetrying =
        retryMutation.isPending &&
        retryMutation.variables?.internalOrderId === order.internalOrderId;
      return (
        <span className="orders-cell-stack">
          {/* Thumbnail + order ref + item name/`+N`, all owned by the shared
              cell since #2091. The channel fold and the inline Retry stay
              siblings BELOW it: both are row affordances rather than part of
              the order's identity, and #2094 owns relocating the fold. */}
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
              {dest ? (
                <span className="text-muted orders-cell-sub">
                  → {dest}
                  {extraDests > 0 ? ` +${extraDests}` : ''}
                </span>
              ) : null}
            </span>
          ) : null}
          {canRetry && failed ? (
            <ReadOnlyLock active={retryWrite.demoReadOnly} message={demoReadOnlyActionMessage()}>
              <Button
                tone="ghost"
                className="button--sm orders-row-retry"
                disabled={isRetrying || retryWrite.demoReadOnly}
                onClick={() => { handleRetry(order.internalOrderId, failed.destinationConnectionId); }}
              >
                {isRetrying ? copy.retry.retrying : copy.retry.action}
              </Button>
            </ReadOnlyLock>
          ) : null}
        </span>
      );
    },
    [
      platforms,
      platformByConnection,
      environmentByConnection,
      connectionNames,
      connectionsQuery.isLoading,
      renderOrderIdentity,
      retryMutation.isPending,
      retryMutation.variables,
      retryWrite.visible,
      retryWrite.demoReadOnly,
      copy,
    ],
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
        cell: (order) => {
          const source = channelLabel(platformByConnection.get(order.sourceConnectionId));
          const destPlatform = order.syncStatus[0]
            ? platformByConnection.get(order.syncStatus[0].destinationConnectionId)
            : undefined;
          // An order OpenLinker handles itself has no destination row; say where it
          // goes rather than leaving the target empty (#3482).
          const dest = isHandledInOpenLinker(order)
            ? orders.handledInOpenLinker.channelDestination
            : channelLabel(destPlatform);
          if (!source) return <span className="text-muted">—</span>;
          return (
            <span className="orders-cell-stack">
              <ConnectionChip
                connectionId={order.sourceConnectionId}
                name={connectionNames.get(order.sourceConnectionId) ?? null}
                loading={connectionsQuery.isLoading}
                channel={sourceChipChannel(order.sourceConnectionId, source)}
              />
              {dest ? <span className="text-muted orders-cell-sub">→ {dest}</span> : null}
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
        // Over three badges show two + "+N more" (#4026); the peek lists all.
        cell: (order) => (
          <CappedBadges onMore={() => { openPeek(order.internalOrderId); }}>
            {renderStatusBadges(order, { routing: 'neutral' })}
          </CappedBadges>
        ),
      },
      {
        id: 'shipment',
        width: '17%',
        // Merged dispatch column (#1713): fulfillment status + ship-by SLA (with
        // the live countdown) + carrier, one per-label sort control each in the
        // header. Not `sortable` — the header renders its own sort buttons.
        header: (
          <span className="orders-sortstack orders-sortstack--left">
            {sortLabel(copy.columns.shipment, 'fulfillment')}
            {sortLabel(copy.columns.shipBy, 'dispatchBy')}
          </span>
        ),
        cell: (order) => {
          const generateLabelHref = labelHrefFor(order);
          const carrier = carrierFor(order);
          return (
            <span className="orders-cell-stack">
              <CappedBadges onMore={() => { openPeek(order.internalOrderId); }}>
                {renderShipmentBadges(order)}
              </CappedBadges>
              {generateLabelHref ? (
                <Link className="orders-row-cta" to={generateLabelHref}>
                  <span className="orders-row-cta__plus" aria-hidden="true">
                    +
                  </span>{' '}
                  {copy.generateLabel}
                </Link>
              ) : null}
              {carrier ? renderShipmentPopover(order, carrier) : null}
            </span>
          );
        },
      },
      {
        id: 'money',
        width: '15%',
        // #2538/#2555 - Total, payment badge, the sales-document line, an
        // optional tax-rate-conflict badge, the placed and created dates.
        lines: 5,
        align: 'right',
        // Merged money column (#1713): total + payment pill + placed + created,
        // each an independent per-label sort control in the header (#4026 adds
        // Placed). Not `sortable` — the header renders its own sort buttons.
        header: (
          <span className="orders-sortstack orders-sortstack--right">
            {sortLabel(copy.columns.total, 'total')}
            {sortLabel(copy.columns.payment, 'payment')}
            {sortLabel(copy.columns.placed, 'placedAt')}
            {sortLabel(copy.columns.created, 'createdAt')}
          </span>
        ),
        cell: (order) => {
          const parsed = parsedFor(order);
          return (
            <span className="orders-cell-stack orders-cell-stack--end">
              {parsed.totals ? (
                <span className="mono tabular orders-money-total">
                  {format.money(parsed.totals.total, parsed.totals.currency)}
                </span>
              ) : (
                <span className="text-muted">—</span>
              )}
              <CappedBadges align="end" onMore={() => { openPeek(order.internalOrderId); }}>
                {renderMoneyBadges(order)}
              </CappedBadges>
              {parsed.placedAt ? (
                <span className="text-muted orders-cell-sub mono tabular">
                  <TimeDisplay iso={parsed.placedAt} format="datetime" />
                </span>
              ) : null}
              <span className="text-muted orders-cell-sub mono tabular">
                <TimeDisplay iso={order.createdAt} format="datetime" />
              </span>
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
    // Deps: columns rebuild when locale, the channel lookup, or the retry
    // mutation's pending/variables change — the last two so the inline Retry
    // reflects its in-flight state. `handleRetry` closes over the stable
    // `mutate` handle, so it doesn't need to be a dep.
    [
      locale,
      // Every header, label and badge word reads the `orders` namespace.
      orders,
      copy,
      format,
      platformByConnection,
      // `sourceChipChannel` reads it, so a connections refetch updates the sandbox mark (#3670).
      environmentByConnection,
      // `channelLabel` closes over the plugin registry as of #2088. The registry
      // array is referentially stable (a provider-level memo over a module
      // constant), so listing it costs no rebuild — but that invariant lives two
      // files away, and a stale closure here would render stale channel labels.
      platforms,
      // #3482 - the packer names under the packing stage.
      packerNameById,
      retryMutation.isPending,
      retryMutation.variables,
      retryWrite.visible,
      retryWrite.demoReadOnly,
      renderOrderCell,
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
      renderShipmentBadges,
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
          shipBy: copy.columns.shipBy,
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
          status: (order) => (
            <CappedBadges onMore={() => { openPeek(order.internalOrderId); }}>
              {renderStatusBadges(order, { routing: 'neutral' })}
            </CappedBadges>
          ),
          shipmentState: (order) => {
            const generateLabelHref = labelHrefFor(order);
            return (
              <span className="orders-cell-stack">
                <CappedBadges onMore={() => { openPeek(order.internalOrderId); }}>
                  {renderShipmentBadges(order)}
                </CappedBadges>
                {generateLabelHref ? (
                  <Link className="orders-row-cta" to={generateLabelHref}>
                    <span className="orders-row-cta__plus" aria-hidden="true">
                      +
                    </span>{' '}
                    {copy.generateLabel}
                  </Link>
                ) : null}
              </span>
            );
          },
          shipmentCarrier: (order) => {
            const carrier = carrierFor(order);
            return carrier ? <span className="orders-cell-stack">{renderShipmentPopover(order, carrier)}</span> : null;
          },
          moneyTotal: (order) => {
            const parsed = parsedFor(order);
            return (
              <span className="orders-cell-stack orders-cell-stack--end">
                {parsed.totals ? (
                  <span className="mono tabular orders-money-total">
                    {format.money(parsed.totals.total, parsed.totals.currency)}
                  </span>
                ) : (
                  <span className="text-muted">—</span>
                )}
              </span>
            );
          },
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
                <span className="text-muted orders-cell-sub mono tabular">
                  <TimeDisplay iso={placedAt} format="datetime" />
                </span>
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
      environmentByConnection,
      connectionNames,
      connectionsQuery.isLoading,
      parsedFor,
      renderOrderCell,
      renderShipmentBadges,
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
      [ORDER_VIEW_IDS.synced]: summary?.synced,
    }),
    [summary],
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
    view.columnsPanel.onColumnsChange(ids);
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

  const freshestIso = useMemo(() => freshestUpdate(query.data?.items ?? []), [query.data?.items]);
  const freshness =
    freshestIso === null ? null : interpolate(copy.freshness, { time: format.time(freshestIso) });

  function refreshAll(): void {
    void query.refetch();
    void summaryQuery.refetch();
    void slaSummaryQuery.refetch();
  }

  // `R` keyboard shortcut — operator-cockpit "refresh everything visible".
  useEffect(() => {
    function onKeydown(e: KeyboardEvent): void {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        refreshAll();
      }
    }
    document.addEventListener('keydown', onKeydown);
    return () => { document.removeEventListener('keydown', onKeydown); };
    // Empty deps: the listener fires `refreshAll`, which closes over the two
    // React-Query refetch handles (stable per query instance) — no rebind
    // needed; the handler reads fresh state at fire-time via the closure.
  }, []);

  const dispatchDefaultHint = interpolate(bulkCopy.dispatchDefaultHint, {
    cap: BULK_DISPATCH_MAX_ITEMS,
  });
  const dispatchHint = interpolate(bulkCopy.dispatchHint, {
    dispatchable: format.number(dispatchOrders.length),
    selected: format.number(selectedOrders.length),
    reasons: format.list(
      [
        shippedExcluded > 0 ? plural(shippedExcluded, bulkCopy.dispatchHintShipped) : null,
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

  /**
   * The shipment popover (#4526): the carrier line opens it; it says where the order
   * stands for shipping in a few facts and offers one action on the shipment section.
   */
  function renderShipmentPopover(order: OrderRecord, carrier: string): ReactElement {
    const parsed = parsedFor(order);
    const point = parsed.pickupPoint;
    const pointKind = pickupPointKindLabel(point?.pointType);
    const due = order.dispatchByAt ?? null;
    const dueView = formatShipBy(due);
    const pop = orders.shipmentPopover;
    const stage = derivePackingStage(order.handledInOpenLinker, orders);
    const facts = [
      { key: 'state', label: pop.state, value: fulfillmentBadge(order.fulfillmentState, orders).label },
      ...(due
        ? [
            {
              key: 'ship-by',
              label: pop.shipBy,
              value: (
                <>
                  <TimeDisplay iso={due} format="datetime" />
                  {dueView ? ` (${dueView.remaining})` : null}
                </>
              ),
            },
          ]
        : []),
      ...(point
        ? [
            {
              key: 'pickup',
              label: pointKind ?? orders.orderDeliveryPanel.pickup.label,
              value: <span className="mono-text">{point.id}</span>,
            },
          ]
        : []),
      {
        key: 'packing',
        label: pop.packing,
        value: order.packedAt ? (
          <TimeDisplay iso={order.packedAt} format="datetime" />
        ) : stage ? (
          stage.label
        ) : (
          pop.notPacked
        ),
      },
    ];
    return (
      <OrderShipmentPopover
        internalOrderId={order.internalOrderId}
        carrier={carrier}
        facts={facts}
        generateLabelHref={labelHrefFor(order)}
      />
    );
  }

  /**
   * The next step the peek's card states (#4526): one sentence an operator can act
   * on, picked in the order that matters - a dead end first, then where the order
   * stands in shipping. The time left to ship is its badge.
   */
  function derivePeekNext(order: OrderRecord): OrderPeekNextStep {
    const parsed = parsedFor(order);
    const next = orders.peek.next;
    const h = deriveOrderHealth(order);
    const due = order.dispatchByAt ?? null;
    const deadline = due ? format.dateTime(due) : null;
    const dueView = formatShipBy(due);
    const sla = slaBadge(order.slaState, orders);
    const shipped = order.fulfillmentState === 'dispatched' || order.fulfillmentState === 'delivered';
    const cancelled = parsed.status === 'cancelled' || order.lifecyclePhase === 'cancelled';
    const badge =
      !shipped && !cancelled && dueView ? (
        <StatusCardBadge tone={sla?.tone === 'error' ? 'err' : sla?.tone === 'warning' ? 'warn' : 'off'}>
          {dueView.remaining}
        </StatusCardBadge>
      ) : undefined;
    const extras = renderStatusBadges(order, { phase: false, health: false });
    const shipBy = (withDeadline: string, without: string): string =>
      deadline ? interpolate(withDeadline, { date: deadline }) : without;
    const stage = showsPackingStage(order) ? derivePackingStage(order.handledInOpenLinker, orders) : null;
    const kind = selectOrderPeekNextKind({
      cancelled,
      needsAttention: h.key === 'needs_attention' || h.key === 'source_deleted' || h.key === 'awaiting_mapping',
      fulfillmentState: order.fulfillmentState,
      paymentStatus: parsed.paymentStatus,
      ownedByDestination: isFulfilmentOwnedByDestination(order.syncStatus, fulfilmentOwnedIds),
      packedAt: order.packedAt,
      onPackBench: stage !== null,
    });
    switch (kind) {
      case 'cancelled':
        return { icon: <ErrorIcon />, title: next.cancelled.title, text: next.cancelled.text, extras };
      case 'attention':
        return { icon: <WarningIcon />, title: h.label, text: h.reason ?? next.attention, badge, extras };
      case 'delivered':
        return { icon: <CheckIcon />, title: next.delivered.title, text: next.delivered.text, extras };
      case 'dispatched':
        return { icon: <TruckIcon />, title: next.dispatched.title, text: next.dispatched.text, extras };
      case 'unpaid':
        return { icon: <PauseIcon />, title: next.unpaid.title, text: next.unpaid.text, badge, extras };
      case 'shop':
        return { icon: <TruckIcon />, title: next.shop.title, text: next.shop.text, badge, extras };
      case 'packed':
        return { icon: <LabelTagIcon />, title: next.packed.title, text: shipBy(next.packed.textBy, next.packed.text), badge, extras };
      case 'bench':
        return { icon: <ArchiveIcon />, title: stage?.label ?? next.toPack.title, text: stage?.hint, badge, extras };
      case 'to-pack':
        return { icon: <ArchiveIcon />, title: next.toPack.title, text: shipBy(next.toPack.textBy, next.toPack.text), badge, extras };
    }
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
                  {carrier ? renderShipmentPopover(order, carrier) : null}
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
      eyebrow={freshness ?? copy.eyebrow}
      title={copy.title}
      actions={
        <>
          <div className="button-group">
            <GiftsGuide variant="list" />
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
            <Button tone="ghost" className="button--sm" onClick={refreshAll}>
              {copy.refresh}
              <span className="button__shortcut">R</span>
            </Button>
          </div>
          {/* `page-header__actions` stacks its children: sync sits under the button row. */}
          <SyncNowAction
            connections={connectionsQuery.data ?? []}
            kind="orders"
            copy={copy.syncNow}
            testId="orders-sync-now"
            className="button--sm"
          />
        </>
      }
    >
      {/* Status bar (#4026): the health partition as tabs, and "Needs a look"
          as one line beside them. */}
      {view ? (
        // The views strip replaces the health tabs: its built-in views ARE the
        // five health buckets, with the same counts.
        <div className="list-statusbar list-statusbar--views">
          <ViewsBar {...view.viewsBar} />
          <OrderAttentionSummary filtersApi={filtersApi} summary={summary} slaSummary={slaSummary} />
        </div>
      ) : (
        <div className="list-statusbar">
          <OrderStatusTabs
            value={health}
            summary={summary}
            onChange={(next) => {
              filtersApi.setHealth(next);
            }}
          />
          <OrderAttentionSummary filtersApi={filtersApi} summary={summary} slaSummary={slaSummary} />
        </div>
      )}

      <OrderListFilterBar
        filtersApi={filtersApi}
        sources={connectionsQuery.data ?? []}
        tags={tagsQuery.data ?? []}
        tagById={lookupTag}
        summary={summary}
        slaSummary={slaSummary}
        lifecycleSummary={lifecycleSummary}
        resultCount={resultCount}
        storesPersonalData={storesPersonalData}
        formatDay={formatDay}
        trailing={view ? <ColumnsPanel {...view.columnsPanel} /> : undefined}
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
              subtitle: (order) => {
                const source = channelLabel(platformByConnection.get(order.sourceConnectionId));
                const destPlatform = order.syncStatus[0]
                  ? platformByConnection.get(order.syncStatus[0].destinationConnectionId)
                  : undefined;
                const dest = channelLabel(destPlatform);
                // Multi-destination indicator (#1713) — extra destinations beyond
                // the first, mirroring the desktop order cell.
                const extraDests = order.syncStatus.length > 1 ? order.syncStatus.length - 1 : 0;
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
                    {dest ? (
                      <span className="text-muted orders-cell-sub">
                        → {dest}
                        {extraDests > 0 ? ` +${extraDests}` : ''}
                      </span>
                    ) : null}
                    <TimeDisplay iso={order.createdAt} format="relative" />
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
                const pay = paymentBadge(parsed.paymentStatus, orders);
                const cust = customerName(parsed);
                // Snapshot-only (#1776): method name → method id → pickup name.
                const carrier =
                  parsed.shipping?.methodName ??
                  parsed.shipping?.methodId ??
                  parsed.pickupPoint?.name ??
                  null;
                // Mapping-aware delivery chip (#1793) — same derivation as the
                // desktop cell.
                const deliveryOutcome = deriveDeliveryOutcome({
                  processorKind: order.deliveryResolution?.processorKind,
                  // Typed #1792 source-method fields, to match the detail (see desktop cell).
                  hasMethod: Boolean(
                    order.sourceDeliveryMethodId ?? order.sourceDeliveryMethodName,
                  ),
                  // Snapshot-only divergence (documented): list uses the rollup
                  // fulfillmentState; detail uses booked-shipment presence.
                  isFulfilled:
                    order.fulfillmentState === 'dispatched' ||
                    order.fulfillmentState === 'delivered',
                  processorAvailable: order.deliveryResolution?.processorAvailable,
                  cancelled: parsed.status === 'cancelled',
                });
                const fulfillment = fulfillmentBadge(order.fulfillmentState, orders);
                // "Generate label" only when there's a live OL carrier route
                // (#1799), same gate as the desktop cell — otherwise the passive
                // fulfillment badge (shop-fulfilled / unmapped / disabled / etc.).
                const canGenerateLabel =
                  order.fulfillmentState === 'not-shipped' &&
                  parsed.status !== 'cancelled' &&
                  !isHandledInOpenLinker(order) &&
                  hasLiveOlCarrierRoute(order.deliveryResolution);
                const waiting = deriveWaiting(order, orders);
                return (
                  <div className="orders-card-summary">
                    <dl className="orders-card-facts">
                      <div>
                        <dt>{copy.cardFacts.total}</dt>
                        <dd className="mono tabular">
                          {parsed.totals
                            ? format.money(parsed.totals.total, parsed.totals.currency)
                            : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt>{copy.cardFacts.payment}</dt>
                        <dd>
                          {pay ? (
                            <StatusBadge tone={pay.tone} withDot compact>
                              {pay.label}
                            </StatusBadge>
                          ) : (
                            '—'
                          )}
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
                      {waiting ? (
                        <div className="orders-card-facts__wide">
                          <dt>{orders.handledInOpenLinker.waitingOnFact}</dt>
                          <dd title={waiting.hint}>{waiting.fact}</dd>
                        </div>
                      ) : null}
                      <div className="orders-card-facts__wide">
                        <dt>{copy.cardFacts.shipment}</dt>
                        <dd>
                          <span className="orders-cell-stack">
                            {/* CTA deferred under the Awaiting-label chip, mirroring
                                the desktop shipment column. */}
                            {canGenerateLabel ? null : (
                              <StatusBadge tone={fulfillment.tone} withDot compact>
                                {fulfillment.label}
                              </StatusBadge>
                            )}
                            {/* Owner badge + quiet takeover marker, no rider chip
                                and no button - mirrors the desktop cell. */}
                            <DeliveryOutcomeChip
                              outcome={deliveryOutcome}
                              owner={resolveDeliveryOwner(
                                order.deliveryResolution,
                                order.deliveryRider,
                                connectionInfoById,
                              )}
                              switchable={
                                deliveryOutcome === 'shop-fulfilled' &&
                                isTakeoverRider(order.deliveryRider)
                              }
                            />
                            {canGenerateLabel ? (
                              <Link
                                className="orders-row-cta"
                                to={`/orders/${order.internalOrderId}#shipment`}
                              >
                                <span className="orders-row-cta__plus" aria-hidden="true">
                                  +
                                </span>{' '}
                                {copy.generateLabel}
                              </Link>
                            ) : null}
                            {carrier ? (
                              <span className="text-muted orders-cell-sub" title={carrier}>
                                {carrier}
                              </span>
                            ) : null}
                          </span>
                        </dd>
                      </div>
                    </dl>
                  </div>
                );
              },
              meta: (order) => {
                const h = deriveOrderHealth(order, orders);
                const shipBy = formatShipBy(order.dispatchByAt ?? null);
                const sla = slaBadge(order.slaState, orders);
                const fulfillment = fulfillmentBadge(order.fulfillmentState, orders);
                const failed = order.syncStatus.find((s) => s.status === 'failed');
                const isRetrying =
                  retryMutation.isPending &&
                  retryMutation.variables?.internalOrderId === order.internalOrderId;
                return (
                  <span className="data-table__badge-row">
                    <StatusBadge tone={h.tone} withDot compact>
                      {h.label}
                    </StatusBadge>
                    <OrderHiddenBadge
                      hiddenAt={order.hiddenAt}
                      personalDataErasedAt={order.personalDataErasedAt}
                    />
                    <OrderPhaseOrWaitingBadge order={order} compact />
                    <OrderHoldBadge reason={order.activeHoldReason} compact />
                    <OrderDestinationRoutingBadge
                      reason={order.destinationRoutingBlockReason}
                      sourceConnectionId={order.sourceConnectionId}
                      display="neutral"
                      compact
                    />
                    <OrderEditedBadge
                      edited={order.editedInOpenLinker}
                      needsAttention={order.editsNeedAttention}
                      compact
                    />
                    <OmsAttentionBadges entries={order.omsAttention ?? []} compact />
                    <OrderPaymentMarker entries={order.paymentWriteback} />
                    <StatusBadge tone={fulfillment.tone} withDot compact>
                      {fulfillment.label}
                    </StatusBadge>
                    {sla ? (
                      <StatusBadge tone={sla.tone} withDot compact>
                        {sla.label}
                      </StatusBadge>
                    ) : shipBy ? (
                      <StatusBadge tone={SHIP_BY_TONE[shipBy.level]} withDot compact>
                        {order.dispatchByEstimated ? (
                          <span
                            className="text-muted"
                            aria-label={copy.estimated.aria}
                            title={copy.estimated.title}
                          >
                            {copy.estimated.mark}{' '}
                          </span>
                        ) : null}
                        {shipBy.remaining}
                      </StatusBadge>
                    ) : null}
                    {failed &&
                    order.recordStatus !== 'awaiting_mapping' &&
                    order.recordStatus !== 'source_deleted' &&
                    retryWrite.visible ? (
                      <ReadOnlyLock
                        active={retryWrite.demoReadOnly}
                        message={demoReadOnlyActionMessage()}
                      >
                        <Button
                          tone="ghost"
                          className="button--sm"
                          disabled={isRetrying || retryWrite.demoReadOnly}
                          onClick={() => { handleRetry(order.internalOrderId, failed.destinationConnectionId); }}
                        >
                          {isRetrying ? copy.retry.retrying : copy.retry.action}
                        </Button>
                      </ReadOnlyLock>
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
