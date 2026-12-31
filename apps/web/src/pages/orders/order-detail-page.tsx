/**
 * Order Detail Page
 *
 * Operator cockpit for a single order (#924): derived health header + strip,
 * plain-language failure banner with a scoped Retry, pricing/tax breakdown,
 * delivery + shipment + customer rail, and an audit-trail activity timeline.
 * Display-only — every value comes from the `OrderRecord` / parsed snapshot /
 * shipments query that already exist; the page composes features and performs
 * no raw API calls.
 *
 * @module apps/web/src/pages/orders
 */
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useIsPackerSession, usePermission, useWriteAccess } from '../../shared/auth/use-permission';
import { useDemoMode } from '../../features/system';
import { useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { interpolate, useFormat, useMessages, usePlural } from '../../shared/i18n';
import { Alert, Button, ErrorState, KeyValueList, LoadingState, NoteChip, PageLayout, PopoverCard, RawPayloadPanel, SkippedIcon, StatusBadge, Tabs, TabsContent, TimeDisplay } from '@openlinker/ui';
import type { KeyValueItem, StatusBadgeTone } from '@openlinker/ui';
import { CollapsibleList } from '../../shared/ui/overflow-list';
import { StockAtRiskCallout } from '../../features/orders/components/stock-at-risk-callout';
import { OrderNextStepCard } from '../../features/orders/components/order-next-step-card';
import { deriveOrderIssues } from '../../features/orders/lib/order-next-step';
import { hasLiveOlCarrierRoute } from '../../features/orders/lib/delivery-outcome';
import { ProductPeekById } from '../products/product-peek-by-id';
import { OrderProgressLine } from '../../features/orders/components/order-progress-line';
import { OrderHeaderMenu } from '../../features/orders/components/order-header-menu';
import { holdReasonLabel } from '../../features/orders/lib/order-hold.types';
import { OrderDetailTabList, type OrderDetailTabEntry } from '../../features/orders/components/order-detail-tab-list';
import {
  DEFAULT_ORDER_DETAIL_TAB,
  resolveOrderDetailTab,
  tabForAnchor,
  type OrderDetailTabId,
} from '../../features/orders/lib/order-detail-tabs';
import { ShippingNoticeList } from '../../features/orders/components/shipping-notice-list';
import {
  buildShippingNoticeRows,
  isPastShippingNoticeClose,
  shouldShowShippingNotice,
} from '../../features/orders/lib/shipping-notice-rows';
import { OrderShippingDocumentsTab } from '../../features/orders/components/order-shipping-documents-tab';
import { useToast } from '../../shared/ui/toast-provider';
import { formatShipBy, type ShipByLevel } from '../../shared/format/format-ship-by';
import { useOrderQuery } from '../../features/orders/hooks/use-order-query';
import { useRetryOrderDestinationMutation } from '../../features/orders/hooks/use-retry-order-destination-mutation';
import type { OrderSyncStatusValue } from '../../features/orders/api/orders.types';
import {
  OWN_SHOP_PACKING_ANCHOR,
  readOwnShopOrdersBypassRouting,
  readTrackingNoticeMoment,
  useConnectionsQuery,
} from '../../features/connections';
import {
  useOrderShipmentsQuery,
  pickActiveShipment,
  getCarrierDisplayName,
  SHIPPING_METHOD_LABEL,
} from '../../features/shipments';
import { OrderCustomerCard } from '../../features/orders/components/order-customer-card';
import { OrderBuyerTaxIdValue } from '../../features/orders/components/order-buyer-tax-id-value';
import { OrderActivityTimeline } from '../../features/orders/components/order-activity-timeline';
import { useSubjectAutomationRunsQuery } from '../../features/automation';
import { OrderPackedControl } from '../../features/orders/components/order-packed-control';
import { deriveWaiting } from '../../features/orders/lib/handled-in-openlinker';
import { useFulfilmentOwnedConnectionIds } from '../../features/orders/hooks/use-fulfilment-owned-connection-ids';
import { isFulfilmentOwnedByDestination } from '../../features/orders/lib/fulfilment-ownership';
import { describeSalesDocumentBlockDetail } from '../../features/orders/lib/sales-document-block-detail';
import { OrderHoldPanel } from '../../features/orders/components/order-hold-panel';
import {
  OrderNotesPanel,
  PinnedOrderNoteBanner,
} from '../../features/orders/components/order-notes-panel';
import { OrderTagsHeaderRow } from '../../features/orders/components/order-tags-header-row';
import { useOrderNotesTimelineQuery } from '../../features/orders/hooks/use-order-notes-timeline-query';
import { useOrderDocumentEmailsQuery } from '../../features/orders/hooks/use-order-document-emails-query';
import { mapDocumentEmailsToEvents } from '../../features/orders/lib/document-email-timeline-events';
import {
  OrderBuyerEmailsPanel,
  mapBuyerEmailsToEvents,
  useOrderBuyerEmailsQuery,
} from '../../features/buyer-emails';
import { mapNoteTimelineToEvents } from '../../features/orders/lib/order-note-timeline-events';
import {
  mapBuyerNoteAcknowledgementsToEvents,
  mapBuyerNoteChangeToEvents,
} from '../../features/orders/lib/buyer-note-timeline-events';
import { OrderBuyerNote } from '../../features/orders/components/order-buyer-note';
import { resolvePlatformLabel } from '../../features/mappings';
import { BuyerContactCard } from '../../features/buyer-messages';
import { usePlatforms } from '../../shared/plugins';
import { OrderShipmentPanel } from '../../features/orders/components/order-shipment-panel';
import { BenchChangeParcelDialog } from '../../features/bench';
import { SHIPMENT_LOCKER_TEMPLATE_VALUES } from '../../features/shipments';
import { SalesDocumentPanel } from '../../features/orders/components/sales-document-panel';
import { SalesDocumentCell } from '../../features/orders/components/sales-document-cell';
import { ORDER_CHECK_FROM, salesDocumentsPaths } from '../../features/sales-documents';
import { OrderConnectionChip } from '../../features/orders/components/order-connection-chip';
import { canOfferGenerateLabel } from '../../features/orders/lib/order-peek-next';
import { UnlinkedCatalogueLinesBadge } from '../../features/orders/components/unlinked-catalogue-lines-badge';
import { WarehouseReleaseBadge } from '../../features/orders/components/warehouse-release-badge';
import { OrderDetailHeader, isChannelStatusStale } from '../../features/orders/components/order-detail-header';
import { BuyerBlocklistCard } from '../../features/orders/components/buyer-blocklist-card';
import { DestinationRoutingCallout } from '../../features/orders/components/destination-routing-callout';
import { MultipackHoldBanner } from '../../features/bundles';
import { orderStatusLabel } from '../../features/orders/lib/order-status-label';
import { displayConnectionName } from '../../shared/lib/display-connection-name';
import { OrderPricingPanel } from '../../features/orders/components/order-pricing-panel';
import { OrderPaymentPanel } from '../../features/orders/components/order-payment-panel';
import { OrderDeliveryPanel } from '../../features/orders/components/order-delivery-panel';
import { deriveFulfillment } from '../../features/orders/lib/order-health';
import { deriveDeliveryOutcome } from '../../features/orders/lib/delivery-outcome';
import { resolveDeliveryOwner } from '../../features/orders/lib/delivery-owner';
import { parseOrderSnapshot } from '../../features/orders/api/order-snapshot.schema';
// #2383 — returns activity on the order timeline. The PAGE composes: the orders
// timeline stays unaware of returns, and the returns feature maps its own acts.
import {
  OrderReturnsPanel,
  mapReturnEventsToTimeline,
  useOrderReturnEventsQuery,
} from '../../features/returns';
import {
  OrderFulfillmentTasksPanel,
  RoutingDecisionPanel,
  fulfillmentQueryKeys,
  useOrderFulfillmentTasksQuery,
} from '../../features/fulfillment';
import { invoicingQueryKeys, minorUnitExponentFor } from '../../features/invoicing';
import { shipmentsQueryKeys } from '../../features/shipments';
import { OrderConfirmRefundAction } from '../../features/orders/components/order-confirm-refund-action';
import { useOrderChangesQuery } from '../../features/orders/hooks/use-order-changes-query';
import { useOrderRefundsQuery } from '../../features/orders/hooks/use-order-refunds-query';
import { OrderCancelAction } from '../../features/orders/components/order-cancel-action';
import { OrderCancelResultNotice } from '../../features/orders/components/order-cancel-result-notice';
import { buildOrderCancelTimelineEvents } from '../../features/orders/components/order-cancel-timeline-events';
import type { CancelOrderResult } from '../../features/orders/api/order-cancel.types';
import { OrderEditAction } from '../../features/orders/components/order-edit-action';
import { GiftsGuide, OrderAddGiftAction, OrderGiftAttention } from '../../features/gifts';
import { OrderEditedNotice } from '../../features/orders/components/order-edited-notice';
import { OrderSourceChangeCard } from '../../features/orders/components/order-source-change-card';
import { buildOrderEditTimelineEvents } from '../../features/orders/components/order-edit-timeline-events';
import type { OrderDiscountResult, OrderEditLineStock } from '../../features/orders/api/order-edit.types';
import type { EditOrderOutput } from '../../features/orders/hooks/use-edit-order-mutation';
import type { OrderEditRemedyTarget } from '../../features/orders/lib/order-edit';
import { hasAcceptedFulfilmentWork, isOrderCancelTerminal } from '../../features/orders/lib/order-cancel';
import { useOmsRoutingState } from '../../features/fulfillment-authority';
import { useSession } from '../../shared/auth/use-session';
import { describeApiError } from '../../shared/api/describe-api-error';
import { useUnmatchedLines } from '../../features/orders/hooks/use-unmatched-lines';
import { UnmatchedLineBadge } from '../../features/orders/components/unmatched-line-badge';
import {
  MatchProductDialog,
  ProcessWithoutProductDialog,
} from '../../features/orders/components/unmatched-line-dialogs';

const RAW_SNAPSHOT_ANCHOR_ID = 'order-raw-snapshot';
const SHIPPING_CAPABILITY = 'ShippingProviderManager';

const SYNC_STATUS_TONES: Record<OrderSyncStatusValue, StatusBadgeTone> = {
  pending: 'info',
  syncing: 'warning',
  synced: 'success',
  failed: 'error',
  // #2284 — provisioning withheld because the source cancelled; never an error.
  skipped_cancelled: 'neutral',
  // #4455 — the destination has none of the order's products; never an error.
  skipped_unmapped: 'neutral',
};

/** Ship-by urgency level (#927) → StatusBadge tone. */
const SHIP_BY_TONE: Record<ShipByLevel, StatusBadgeTone> = {
  ok: 'info',
  soon: 'warning',
  overdue: 'error',
};

/** One card on the order page (#4526): the explicit class the page's card styles key on. */
function OrderDetailCard({ children }: { children: ReactNode }): ReactElement {
  return <div className="order-detail__card">{children}</div>;
}

export function OrderDetailPage(): ReactElement {
  const { internalOrderId = '' } = useParams<{ internalOrderId: string }>();
  const ordersCopy = useMessages('orders');
  const copy = ordersCopy.orderDetailPage;
  const format = useFormat();
  const plural = usePlural();
  const query = useOrderQuery(internalOrderId);
  const connectionsQuery = useConnectionsQuery();
  // Destinations the operator declared as packing and shipping by themselves (#2118).
  const fulfilmentOwnedIds = useFulfilmentOwnedConnectionIds();
  const shipmentsQuery = useOrderShipmentsQuery(internalOrderId);
  // Non-fatal by design: a returns read that could not answer must not take the
  // order's own timeline down with it — the page renders one section shorter.
  const returnEventsQuery = useOrderReturnEventsQuery(internalOrderId || null);
  // #3531 — the notes' authored acts, same non-fatal contract as returns: an
  // unreadable answer contributes no rows rather than failing the timeline.
  const noteTimelineQuery = useOrderNotesTimelineQuery(internalOrderId);
  const documentEmailsQuery = useOrderDocumentEmailsQuery(internalOrderId);
  const buyerEmailsQuery = useOrderBuyerEmailsQuery(internalOrderId);
  const platforms = usePlatforms();
  // #3505 — whether fulfilment routing is on decides whether an order with no
  // fulfilment tasks gets a section saying so.
  const omsRouting = useOmsRoutingState();
  const { session } = useSession();
  // The order timeline's automation half (#2385). Its own read rather than a
  // field on `GET /orders/:id`: every order-detail load would otherwise pay for
  // it, and `OrderRecord` is already a large projection.
  const automationRunsQuery = useSubjectAutomationRunsQuery('order', internalOrderId);
  const retry = useRetryOrderDestinationMutation();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  // #3541 - the fulfilment tasks decide whether the cancel dialog shows its
  // pack-bench acknowledgement up front. The same read the tasks panel makes, so
  // it costs no extra request. A failed read leaves the box to appear after the
  // server answers `ORDER_WORK_ACCEPTED_NEEDS_ACK` instead. The buyer-note block
  // (B-15) reads the same query to decide whether the bench line applies.
  const fulfilmentTasksQuery = useOrderFulfillmentTasksQuery(internalOrderId);
  // #3541 - the cancel request and its credit proposal come from the server, so
  // the notice, "Review correction" and the timeline survive a reload and show
  // for a second admin. Refunds the operator confirmed decide what is still owed.
  const orderChangesQuery = useOrderChangesQuery(internalOrderId);
  const orderRefundsQuery = useOrderRefundsQuery(internalOrderId);
  // The one cancel RESPONSE this session holds. It carries only what the server
  // does not persist (per-participant outcomes, voided labels, why a correction
  // could not be drafted) and is gone after a reload, by design. Tagged with its
  // order so a navigation never shows it on another.
  // A packer works on the pack bench; the order routes refuse them anyway (#4286).
  const isPacker = useIsPackerSession();
  const demoMode = useDemoMode();
  const canWriteShipments = usePermission('shipments:write');
  const canAddGift = useWriteAccess('gifts:write', demoMode).canWrite;
  const [giftDialogOpen, setGiftDialogOpen] = useState(false);
  const [issuesOpen, setIssuesOpen] = useState(false);
  // The retryShipmentId link picks the Shipping tab once; after any tab change the operator's choice wins.
  const [retryTabConsumed, setRetryTabConsumed] = useState(false);
  const [pendingAnchor, setPendingAnchor] = useState<string | null>(null);
  const [productPeekId, setProductPeekId] = useState<string | null>(null);
  // Where SalesDocumentPanel puts its technical key/value list: the "Technical data" tab (#4380, its own tab since #4526).
  const [technicalSlot, setTechnicalSlot] = useState<HTMLDivElement | null>(null);
  const [cancelOutcome, setCancelOutcome] = useState<{
    internalOrderId: string;
    result: CancelOrderResult;
  } | null>(null);
  // The one discount RESPONSE this session holds (#3544): it carries what the
  // server does not persist (the repriced invoice lines of a correction, whether
  // the refund intent could be opened) and is gone after a reload, by design.
  const [stockOutcome, setStockOutcome] = useState<{
    internalOrderId: string;
    stock: OrderEditLineStock[];
  } | null>(null);
  const [workFailureOutcome, setWorkFailureOutcome] = useState<{
    internalOrderId: string;
    lineCount: number;
  } | null>(null);
  const [discountOutcome, setDiscountOutcome] = useState<{
    internalOrderId: string;
    result: OrderDiscountResult;
  } | null>(null);
  const location = useLocation();
  // Deep-link recovery target from a `/shipments` row's Regenerate/Generate
  // action (#1826): `/orders/:orderId?retryShipmentId={id}&from=shipments` —
  // a query param (not router `state`) so the link survives a hard refresh.
  // Independent of the existing `#shipment` hash-scroll (#1713).
  const [searchParams, setSearchParams] = useSearchParams();
  // Captured once per mount, then stripped from the URL below (#1905). It is a
  // one-shot navigation token, not durable URL state: leaving it on the address
  // bar means a bookmark, refresh or back-navigation re-lands on a live,
  // submittable mutation surface. The panel's own once-per-id `useRef` latch
  // already makes the auto-open fire at most once per mount, so nothing
  // downstream needs to re-read it.
  const retryShipmentIdRef = useRef<string | undefined>(
    searchParams.get('retryShipmentId') ?? undefined,
  );
  const retryShipmentId = retryShipmentIdRef.current;
  // `from` is deliberately NOT stripped — it only steers the back link, and
  // must survive so returning to `/shipments` still works after a refresh.
  const cameFromShipments = searchParams.get('from') === 'shipments';
  // #4437 - opened from "Check orders": go back to the same filtered list (its search rides in state).
  const cameFromCheck = searchParams.get('from') === ORDER_CHECK_FROM;
  const checkState: unknown = location.state;
  const checkSearch =
    typeof checkState === 'object' && checkState !== null && 'checkSearch' in checkState && typeof checkState.checkSearch === 'string'
      ? checkState.checkSearch
      : '';
  useEffect(() => {
    if (!searchParams.has('retryShipmentId')) return;
    const next = new URLSearchParams(searchParams);
    next.delete('retryShipmentId');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // Scroll to the section a deep-link CTA targets (#1713): the orders-list
  // "Generate label" / "Issue invoice" actions land here on `#shipment` /
  // `#invoicing`. Runs once the order data is present (the anchor wrapper divs
  // render with it) — the app has no other hash-scroll, and the panels mount
  // asynchronously, so a native browser jump on first paint would miss.
  const hasOrder = query.data !== undefined;
  // The selected tab is URL state (`?tab=`); a legacy anchor or a
  // `retryShipmentId` link picks the tab that holds its target (#4286).
  const resolvedTab: OrderDetailTabId = resolveOrderDetailTab({
    tabParam: searchParams.get('tab'),
    hash: location.hash,
    hasRetryShipmentId: retryShipmentId !== undefined && !retryTabConsumed,
  });
  const activeTab: OrderDetailTabId = resolvedTab;
  const tabForTarget = (anchorId: string): OrderDetailTabId | null => tabForAnchor(anchorId);
  const [labelFormSignal, setLabelFormSignal] = useState(0);
  const handleTabChange = useCallback(
    (value: string): void => {
      setRetryTabConsumed(true);
      const next = new URLSearchParams(searchParams);
      if (value === DEFAULT_ORDER_DETAIL_TAB) next.delete('tab');
      else next.set('tab', value);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );
  // Scroll to an anchor, opening the tab that holds it first: panels stay
  // mounted but a hidden one cannot be scrolled to.
  const goToAnchor = useCallback(
    (targetId: string): void => {
      const tab = tabForTarget(targetId);
      if (tab && tab !== activeTab) handleTabChange(tab);
      setPendingAnchor(targetId);
    },
    [activeTab, handleTabChange],
  );
  // Scroll after the target tab has rendered, not on a fixed frame delay.
  useEffect(() => {
    if (!pendingAnchor) return;
    const id = requestAnimationFrame(() => {
      document.getElementById(pendingAnchor)?.scrollIntoView({ block: 'start' });
      setPendingAnchor(null);
    });
    return () => cancelAnimationFrame(id);
  }, [pendingAnchor, activeTab]);
  useEffect(() => {
    if (!hasOrder) return;
    const targetId = location.hash.replace(/^#/, '');
    if (!targetId) return;
    const anchorTab = tabForTarget(targetId);
    // A `?tab=` already in the URL wins at resolve time, so an in-page anchor
    // link (e.g. "view raw") must switch the tab itself before it can scroll.
    if (anchorTab && anchorTab !== activeTab) {
      handleTabChange(anchorTab);
      return;
    }
    const raf = requestAnimationFrame(() => {
      const target = document.getElementById(targetId);
      if (!target) return;
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'auto'
        : 'smooth';
      // Move focus to the section so keyboard/AT users follow the visual jump;
      // `preventScroll` lets scrollIntoView own the (possibly smooth) scroll.
      target.focus({ preventScroll: true });
      target.scrollIntoView({ behavior, block: 'start' });
    });
    return () => { cancelAnimationFrame(raf); };
  }, [hasOrder, location.hash, activeTab, handleTabChange]);

  const pendingDestinationId =
    retry.isPending && retry.variables ? retry.variables.destinationConnectionId : null;

  const handleRetry = useCallback(
    (destinationConnectionId: string): void => {
      retry.mutate(
        { internalOrderId, destinationConnectionId },
        {
          onSuccess: () => {
            showToast({
              tone: 'success',
              title: copy.retryQueuedTitle,
              description: copy.retryQueuedDescription,
            });
          },
          onError: (error) => {
            showToast({
              tone: 'error',
              title: copy.retryFailedTitle,
              description: describeApiError(error, 'orders'),
            });
          },
        },
      );
    },
    [retry, internalOrderId, showToast, copy]
  );

  // #4461: before the early returns - a hook must run on every render.
  const unmatched = useUnmatchedLines(query.data);

  if (isPacker) {
    return <Navigate to="/bench" replace />;
  }

  if (query.isLoading) {
    return (
      <PageLayout eyebrow={copy.eyebrow} title={copy.title}>
        <LoadingState liveRegion="off" title={copy.loadingTitle} message={copy.loadingMessage} />
      </PageLayout>
    );
  }

  if (query.error || !query.data) {
    return (
      <PageLayout eyebrow={copy.eyebrow} title={copy.title}>
        <ErrorState
          title={copy.loadErrorTitle}
          message={query.error ? describeApiError(query.error, 'orders') : copy.notFound}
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
      </PageLayout>
    );
  }

  const order = query.data;
  const snapshot = parseOrderSnapshot(order.orderSnapshot);

  // `?? []` covers loading AND failure identically — both mean "no returns rows
  // to contribute yet", and neither is a reason to withhold the order's own
  // history. `sessionUserId` is passed so the mapper can say `you` rather than
  // naming a user id no surface can resolve.
  const returnTimelineEvents = mapReturnEventsToTimeline(
    returnEventsQuery.data ?? [],
    session.user?.id ?? null,
  );
  const noteTimelineEvents = mapNoteTimelineToEvents(noteTimelineQuery.data ?? []);
  // #3539 - the bench's per-parcel buyer-note acknowledgements, from the order read itself.
  const buyerNoteTimelineEvents = mapBuyerNoteAcknowledgementsToEvents(
    order.buyerNoteAcknowledgements,
    session.user?.id ?? null,
  );
  // N-22 - the note text changed after a bench read; bench reads are not reset.
  const buyerNoteChangeEvents = mapBuyerNoteChangeToEvents(
    order.buyerNoteChangedAt,
    order.buyerNoteAcknowledgements,
  );
  const documentEmailEvents = mapDocumentEmailsToEvents(documentEmailsQuery.data ?? []);
  const buyerEmailEvents = mapBuyerEmailsToEvents(buyerEmailsQuery.data ?? []);
  const failedDestinations = order.syncStatus.filter((s) => s.status === 'failed');
  // #4455 - destinations that have none of this order's products. Not an error.
  // Publishing the products starts no order sync, so the row offers "Check again"
  // (the destination retry endpoint, which accepts this status).
  const notApplicableDestinations = order.syncStatus.filter((s) => s.status === 'skipped_unmapped');
  // Mirrors the backend refusal (#3990): a live work object or a persisted routing
  // block means routing owns the order, so a destination retry is a 409. The 409
  // stays the backstop for the one case this cannot see (a router decision with
  // neither a work nor a block yet).
  const isRoutedOrder = Boolean(order.handledInOpenLinker) || Boolean(order.fulfillmentBlockReason);
  // #4452 - the shop an own-shop order came from, for its notice and its link.
  const ownShopSource = connectionsQuery.data?.find((c) => c.id === order.sourceConnectionId);

  // #3541 - cancel action inputs. All derived from data the page already holds.
  const sessionCancelResult =
    cancelOutcome?.internalOrderId === order.internalOrderId ? cancelOutcome.result : null;
  const orderChanges = orderChangesQuery.data ?? [];
  const orderRefunds = orderRefundsQuery.data ?? [];
  // A refund is not confirmable until the cancel is: an open request leaves the
  // order amending and the money not yet owed (C-2).
  const hasConfirmedCancel = orderChanges.some(
    (change) => change.kind === 'order.cancel_request' && change.status === 'confirmed',
  );
  const cancelTotalLabel = snapshot.totals
    ? format.money(snapshot.totals.total, snapshot.totals.currency)
    : null;
  const cancelUnitCount = snapshot.items.reduce((sum, item) => sum + item.quantity, 0);
  const cancelSourceConnection = connectionsQuery.data?.find((c) => c.id === order.sourceConnectionId);
  const cancelSourceName = cancelSourceConnection ? displayConnectionName(cancelSourceConnection.name) : null;
  const handleOrderCancelResult = (result: CancelOrderResult): void => {
    setCancelOutcome({ internalOrderId: order.internalOrderId, result });
    // The cancel voids labels, cancels fulfilment work and opens a credit
    // proposal; those panels read keys outside the orders domain.
    void queryClient.invalidateQueries({ queryKey: shipmentsQueryKeys.all });
    void queryClient.invalidateQueries({ queryKey: fulfillmentQueryKeys.all });
    void queryClient.invalidateQueries({ queryKey: invoicingQueryKeys.all });
  };
  const cancelTimelineEvents = buildOrderCancelTimelineEvents({
    changes: orderChanges,
    refunds: orderRefunds,
    sourceName: cancelSourceName,
    sessionResult: sessionCancelResult,
  });

  // #3544 - the order beside the channel's record, and the edit actions' inputs.
  const sessionDiscount =
    discountOutcome?.internalOrderId === order.internalOrderId ? discountOutcome.result : null;
  const editTimeline = buildOrderEditTimelineEvents(order.edits, cancelSourceName);
  const sessionStock = stockOutcome?.internalOrderId === order.internalOrderId ? stockOutcome.stock : null;
  const sessionWorkFailureCount =
    workFailureOutcome?.internalOrderId === order.internalOrderId ? workFailureOutcome.lineCount : 0;
  const handleOrderEdited = (outputs: readonly EditOrderOutput[]): void => {
    const workFailures = outputs.flatMap((output) =>
      'workNarrowingFailures' in output && !output.dryRun ? (output.workNarrowingFailures ?? []) : [],
    );
    setWorkFailureOutcome(
      workFailures.length > 0
        ? { internalOrderId: order.internalOrderId, lineCount: workFailures.length }
        : null,
    );
    // The restore outcome is not persisted on the order, so it is held for this
    // session only; an edit without line changes reports none (E-52).
    const stock = outputs.flatMap((output) =>
      'stock' in output && !output.dryRun ? output.stock : [],
    );
    if (stock.length > 0) setStockOutcome({ internalOrderId: order.internalOrderId, stock });
    const discount = outputs.find(
      (output): output is OrderDiscountResult => 'paymentBranch' in output,
    );
    if (discount) setDiscountOutcome({ internalOrderId: order.internalOrderId, result: discount });
    // An edit narrows fulfilment work, changes what a label or invoice is built
    // from and may open a correction; those panels read keys outside the orders domain.
    void queryClient.invalidateQueries({ queryKey: shipmentsQueryKeys.all });
    void queryClient.invalidateQueries({ queryKey: fulfillmentQueryKeys.all });
    void queryClient.invalidateQueries({ queryKey: invoicingQueryKeys.all });
  };
  const scrollToRemedy = (target: OrderEditRemedyTarget): void => {
    const id = target === 'packing' ? 'packing' : target === 'shipment' ? 'shipment' : 'invoicing';
    goToAnchor(id);
  };

  const connections = connectionsQuery.data ?? [];
  // The notes section's "Never sent to …" promise names THIS order's channels
  // (source + destinations), not every connection in the workspace.
  const orderChannelNames = Array.from(
    new Set(
      [order.sourceConnectionId, ...order.syncStatus.map((s) => s.destinationConnectionId)]
        .map((id) => connections.find((c) => c.id === id))
        .filter((c): c is NonNullable<typeof c> => c !== undefined)
        .map((c) => resolvePlatformLabel(platforms, c)),
    ),
  );
  const hasShippingCapability = connections.some((c) =>
    c.supportedCapabilities.includes(SHIPPING_CAPABILITY),
  );
  const shipmentStatuses = 
    shipmentsQuery.data?.items.filter((s) => s.direction !== 'return').map((s) => s.status) ?? null;
  const fulfillment = deriveFulfillment(shipmentStatuses, hasShippingCapability);
  // Carrier precedence (#1617): the shipment record's `carrier` is the actual
  // carrier of record on a booked shipment — prefer it over the snapshot's
  // `shipping.methodName`, which is only the source's stated delivery-method
  // preference and may not match what was actually booked. Falls back to the
  // method name when no shipment exists yet (or its carrier hasn't resolved),
  // and to `null` (rendered "-") when neither is available.
  const activeShipment = pickActiveShipment(shipmentsQuery.data?.items ?? null);
  const carrier =
    getCarrierDisplayName(activeShipment?.carrier ?? null) ??
    snapshot.shipping?.methodName ??
    // Pickup-only orders (#1776) carry no method name but do name the point;
    // surface it so the Carrier row isn't a bare "-".
    snapshot.pickupPoint?.name ??
    null;
  // Shipment-derived delivery-method fallback (#1776) for the always-present
  // Method row: when the snapshot carried no shipping line, fall back to the
  // booked shipment's carrier, then its mapped `shippingMethod` label.
  const methodFallback =
    getCarrierDisplayName(activeShipment?.carrier ?? null) ??
    (activeShipment ? SHIPPING_METHOD_LABEL[activeShipment.shippingMethod] : null);
  // Mapping-aware delivery outcome (#1793): map the BE-computed routing kind +
  // whether a shipment (label/tracking) is booked onto a physical outcome. A
  // booked `activeShipment` means the carrier-driven path has a label
  // (resolved); its absence reads as awaiting-label. `hasMethod` gates the
  // shop-fulfilled vs no-method distinction on the default path.
  const deliveryHasMethod = Boolean(
    snapshot.shipping?.methodName ??
      snapshot.shipping?.methodId ??
      methodFallback ??
      snapshot.pickupPoint?.name,
  );
  const deliveryOutcome = deriveDeliveryOutcome({
    processorKind: order.deliveryResolution?.processorKind,
    hasMethod: deliveryHasMethod,
    // Fulfilled when an OL shipment is booked OR the rollup already reads
    // dispatched/delivered (e.g. dispatched outside OpenLinker) - so the Carrier
    // outcome agrees with the Shipment panel instead of showing "awaiting label"
    // next to a "dispatched outside OpenLinker" note.
    isFulfilled:
      Boolean(activeShipment) ||
      order.fulfillmentState === 'dispatched' ||
      order.fulfillmentState === 'delivered',
    processorAvailable: order.deliveryResolution?.processorAvailable,
    cancelled: snapshot.status === 'cancelled',
  });
  const sourcePlatformType =
    connections.find((c) => c.id === order.sourceConnectionId)?.platformType ?? null;
  // Resolve the delivery owner (#1776) for the "Shipped by" row — id → name
  // lookup only (never re-deriving routing). The carrier/shop split + names come
  // from the BE resolution + rider through the connections directory.
  const connectionsById = new Map(
    connections.map((c) => [c.id, { name: c.name, platformType: c.platformType }] as const),
  );
  const deliveryOwner = resolveDeliveryOwner(
    order.deliveryResolution,
    order.deliveryRider,
    connectionsById,
  );

  // Internal ID is the header copy-chip; not duplicated here.
  const shipByView = formatShipBy(order.dispatchByAt ?? null);
  const estimatedCopy = ordersCopy.orderRowDetail.estimated;
  const summary = copy.summary;
  const sourceName = connectionsById.get(order.sourceConnectionId)?.name;
  const syncStatusLabels: Readonly<Record<string, string>> = copy.syncStatus.statuses;
  const syncStatusLabel = (status: string): string =>
    Object.prototype.hasOwnProperty.call(syncStatusLabels, status) ? syncStatusLabels[status] : status;
  const summaryItems: KeyValueItem[] = [
    ...(snapshot.orderNumber
      ? [{ id: 'orderNumber', label: summary.orderNumber, value: snapshot.orderNumber, mono: true }]
      : []),
    ...(snapshot.status
      ? [
          isChannelStatusStale(order.lifecyclePhase, snapshot.status)
            ? {
                // C-23: not the order's status - OL cancelled it and the channel
                // has not re-polled yet.
                id: 'status',
                label: sourceName
                  ? interpolate(summary.statusAtChannel, { channel: sourceName })
                  : summary.statusAtUnknownChannel,
                value: <span className="text-muted">{orderStatusLabel(snapshot.status, summary.statusValues)}</span>,
              }
            : {
                id: 'status',
                label: summary.status,
                value: orderStatusLabel(snapshot.status, summary.statusValues),
              },
        ]
      : []),
    {
      id: 'sourceConnection',
      label: summary.source,
      value: <OrderConnectionChip connectionId={order.sourceConnectionId} />,
    },
    ...(order.sourceEventId
      ? [{ id: 'sourceEvent', label: summary.sourceEventId, value: order.sourceEventId, mono: true }]
      : []),
    // Buyer-placed-on-marketplace time leads (#926); the OL ingestion clocks
    // (Received / Updated) are demoted to "OpenLinker processing" below it.
    ...(snapshot.placedAt
      ? [{ id: 'placedAt', label: summary.placed, value: <TimeDisplay iso={snapshot.placedAt} format="datetime" /> }]
      : []),
    { id: 'createdAt', label: summary.receivedOl, value: <TimeDisplay iso={order.createdAt} format="datetime" /> },
    { id: 'updatedAt', label: summary.updatedOl, value: <TimeDisplay iso={order.updatedAt} format="datetime" /> },
    // Dispatch SLA countdown (#927) — the ship-by deadline + urgency badge.
    ...(order.dispatchByAt && shipByView
      ? [
          {
            id: 'shipBy',
            label: summary.shipBy,
            value: (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                <TimeDisplay iso={order.dispatchByAt} format="datetime" />
                <StatusBadge tone={SHIP_BY_TONE[shipByView.level]} withDot compact>
                  {shipByView.remaining}
                </StatusBadge>
                {order.dispatchByEstimated ? (
                  <span
                    className="text-muted"
                    aria-label={estimatedCopy.ariaLabel}
                    title={estimatedCopy.title}
                  >
                    {estimatedCopy.label}
                  </span>
                ) : null}
              </span>
            ),
          },
        ]
      : []),
  ];


  // Cancelled in OpenLinker or at the source: the channel snapshot can lag behind an OpenLinker cancel.
  const isCancelledOrder =
    snapshot.status === 'cancelled' ||
    order.lifecyclePhase === 'cancelled';
  const issues = deriveOrderIssues({
    cancelled: isCancelledOrder,
    failedDestinationCount: failedDestinations.length,
    activeHoldLabel: order.activeHold ? holdReasonLabel(order.activeHold.reason) : null,
    // A manual-trigger block is the configured workflow, not a problem, and an
    // existing document supersedes the block (same reading as the orders list).
    documentBlocked:
      order.salesDocumentBlockReason != null &&
      order.salesDocumentBlockReason !== 'trigger-model-manual' &&
      order.salesDocument?.document == null,
    shipByOverdue: shipByView?.level === 'overdue',
    fulfillment,
    recordReady: order.recordStatus === 'ready',
    awaitingPayment: snapshot.paymentStatus === 'awaiting',
    shipmentsLoaded: !shipmentsQuery.isLoading && !shipmentsQuery.isError,
    canGenerateLabel: hasLiveOlCarrierRoute(order.deliveryResolution),
    productsUnmatched: unmatched.cardState === 'awaiting',
  });
  const unmatchedOpenIds = new Set(unmatched.openLines.map((line) => line.lineId));
  const unmatchedAcceptedIds = new Set(unmatched.acceptances.map((row) => row.lineId));
  const matchLine = unmatched.openLines.find(
    (line) => unmatched.dialog?.kind === 'match' && line.lineId === unmatched.dialog.lineId,
  );
  const undoUnmatched = (): void => {
    void unmatched.undo().then(
      () => showToast({ tone: 'success', title: ordersCopy.unmatched.undoDoneTitle, description: ordersCopy.unmatched.undoDone }),
      (error: unknown) => showToast({ tone: 'error', description: describeApiError(error, 'orders') }),
    );
  };
  // An `info` step is the ordinary next thing to do, not a problem.
  const problems = issues.filter((i) => i.tone !== 'info');
  // The ordinary step shows only when no problem does, so "All issues (N)" opens a list of N.
  const steps = problems.length > 0 ? problems : issues;
  const nextStep = steps[0] ?? null;
  const issueTabs = new Set(problems.map((i) => i.tab));
  const tabLabels: Record<OrderDetailTabId, string> = {
    overview: copy.tabs.overview,
    shipping: copy.tabs.shippingAndDocuments,
    returns: copy.tabs.returns,
    notes: copy.tabs.notes,
    history: copy.tabs.history,
    technical: copy.tabs.technical,
  };

  // Packing and hold always live on Overview (#4378).
  const packingPanels = (
    <>
          {/* #4526 - packing and hold are two lines of one card: what the operator does to the order. */}
          <section className="order-detail__card order-detail__work-card">
          {/* Packing is a fact about EVERY order, so this sits in the always
              rendered overview rather than inside the capability-gated
              shipment panel — an order with no shipping-capable connection
              still gets packed. */}
          {/* #2118 - hidden for an order routed to a destination the operator
              declared as packing and shipping by itself. Display-only: the
              packed endpoint still accepts a write, so that system can still
              report the order as packed. */}
          {/* #3544 - the anchor an edit refusal's "Mark as not packed" remedy scrolls to. */}
          <div id="packing" tabIndex={-1}>
            {isFulfilmentOwnedByDestination(order.syncStatus, fulfilmentOwnedIds) ? null : (
              <OrderPackedControl
                internalOrderId={internalOrderId}
                packedAt={order.packedAt}
                packedByUserId={order.packedByUserId}
                cancelled={isCancelledOrder}
                handled={order.handledInOpenLinker}
                waiting={deriveWaiting(order, ordersCopy)}
                packedInShop={
                  order.fulfillmentRoutingSkipReason === 'own-shop-order' && !order.packedAt
                    ? {
                        connectionName: ownShopSource?.name ?? null,
                        changeHref: `/connections/${order.sourceConnectionId}#${OWN_SHOP_PACKING_ANCHOR}`,
                      }
                    : null
                }
              />
            )}
          </div>

          {/* #2342 — the list DISPLAYS a hold, the detail page ACTS on it
              (#2081 rule 3). Beside the packed control for the same reason it
              sits in the always-rendered stack: a hold is a fact about every
              order, whatever capabilities its connections declare. */}
          <OrderHoldPanel
            // Remount per order. `resumeFailure` is session-local state inside
            // the panel and was cleared only by a release; navigating to a
            // CACHED next order re-renders without remounting (the page
            // early-returns a skeleton on `isLoading` only), so the "did not
            // start moving again" alert leaked onto an order that was never
            // held — a false claim about someone else's order.
            key={order.internalOrderId}
            internalOrderId={internalOrderId}
            activeHold={order.activeHold}
            holdHistory={order.holdHistory}
          />
          </section>

      {/* #2411 — work-grain holds. Full width and BELOW the grid: a routed
          order can carry several fulfilment tasks, each with its own lines and
          holds, which is more than a rail column can hold without wrapping into
          nonsense on a tablet. Keyed per order so the panel's dialog state
          cannot leak onto a cached next order (the OrderHoldPanel precedent).
          With routing on, an order with no fulfilment tasks SAYS so — what a
          reader needs when an order was not routed. With routing off (or its
          state not known) the section appears only for an order that has tasks
          from when routing was on (#3505); it is never hidden outright, since
          those tasks still carry actions. */}
      {/* The key is namespaced: `OrderReturnsPanel` below is keyed on the same
          order id, and two siblings sharing a key let React duplicate this
          panel's DOM once it can render nothing (`hideWhenEmpty`). */}
      {/* #3557 - the routing decision (stuck / resolved / healthy). Read only.
          Not even queried unless routing is on. Namespaced key, as above. */}
      <OrderDetailCard key={`routing-decision:${order.internalOrderId}`}>
        <RoutingDecisionPanel
          internalOrderId={order.internalOrderId}
          orderBlockReason={order.fulfillmentBlockReason}
          enabled={omsRouting === 'on'}
        />
      </OrderDetailCard>

      <OrderDetailCard key={`fulfilment-tasks:${order.internalOrderId}`}>
      <OrderFulfillmentTasksPanel
        internalOrderId={internalOrderId}
        hideWhenEmpty={omsRouting !== 'on'}
        ownShopSkip={
          order.fulfillmentRoutingSkipReason === 'own-shop-order'
            ? {
                connectionName: ownShopSource?.name ?? null,
                // Unknown connections read as still marked: the note asserts a change.
                stillMarked: ownShopSource ? readOwnShopOrdersBypassRouting(ownShopSource.config) : true,
                changeHref: `/connections/${order.sourceConnectionId}#${OWN_SHOP_PACKING_ANCHOR}`,
              }
            : null
        }
        routing={{
          shipped:
            order.fulfillmentState === 'dispatched' || order.fulfillmentState === 'delivered',
          blockReason: order.fulfillmentBlockReason ?? null,
          skipReason:
            order.fulfillmentRoutingSkipReason &&
            order.fulfillmentRoutingSkipReason !== 'own-shop-order'
              ? order.fulfillmentRoutingSkipReason
              : null,
        }}
      />
      </OrderDetailCard>

    </>
  );

  const shippingNoticeRows = buildShippingNoticeRows({
    sourceConnectionId: order.sourceConnectionId,
    syncStatus: order.syncStatus,
    shippingNotice: order.shippingNotice,
    // #4465 - each channel gets the number at its own moment; a bought label waits for the handover.
    onHandoverConnectionIds: new Set(
      connections.filter((c) => readTrackingNoticeMoment(c.config) === 'on-handover').map((c) => c.id),
    ),
    // A return label waiting at `generated` says nothing about the outbound parcel.
    labelAwaitingHandover:
      shipmentsQuery.data?.items.some((s) => s.status === 'generated' && s.direction !== 'return') ?? false,
  });
  // Attention dot only, no counts (#4378): one number cannot count two different things.
  const tabEntries: OrderDetailTabEntry[] = [
    { id: 'overview', label: copy.tabs.overview, flag: issueTabs.has('overview') },
    { id: 'shipping', label: copy.tabs.shippingAndDocuments, flag: issueTabs.has('shipping') },
    { id: 'returns', label: copy.tabs.returns },
    { id: 'notes', label: copy.tabs.notes },
    { id: 'history', label: copy.tabs.history, flag: issueTabs.has('history') },
    { id: 'technical', label: copy.tabs.technical, flag: issueTabs.has('technical') },
  ];

  // #4526 - one rule with the orders list: never offer a label the shipping card refuses (#928).
  // `usePermission`, as on that card: a session that may not write shipments is offered nothing.
  const canGenerateLabel = canWriteShipments && canOfferGenerateLabel({
    fulfillmentState: fulfillment,
    cancelled: isCancelledOrder,
    paymentStatus: snapshot.paymentStatus,
    hasShippingCapability,
    hasLiveCarrierRoute: hasLiveOlCarrierRoute(order.deliveryResolution),
  });
  const headerActions = (
    <>
    <OrderConfirmRefundAction
      internalOrderId={order.internalOrderId}
      currency={snapshot.totals?.currency ?? null}
      sourceConnectionId={order.sourceConnectionId}
      orderTotal={
        snapshot.totals
          ? snapshot.totals.total.toFixed(minorUnitExponentFor(snapshot.totals.currency))
          : null
      }
      visible={snapshot.status === 'cancelled' || hasConfirmedCancel}
    />
    <OrderEditAction
      // Remount per order so an open dialog never carries over to a cached next order.
      key={`edit:${order.internalOrderId}`}
      internalOrderId={order.internalOrderId}
      orderNumber={snapshot.orderNumber ?? null}
      sourceName={cancelSourceName}
      snapshot={snapshot}
      edits={order.edits}
      packed={order.packedAt !== null && order.packedAt !== undefined}
      shipped={order.fulfillmentState === 'dispatched'}
      notReady={order.recordStatus !== 'ready'}
      acceptedWork={hasAcceptedFulfilmentWork(fulfilmentTasksQuery.data?.works ?? [])}
      terminal={isOrderCancelTerminal({
        snapshotStatus: snapshot.status,
        lifecyclePhase: order.lifecyclePhase,
        fulfillmentState: order.fulfillmentState,
      })}
      amending={order.lifecyclePhase === 'amending'}
      onSaved={handleOrderEdited}
      onGoTo={scrollToRemedy}
    />
    {canGenerateLabel ? (
      <Button
        tone="secondary"
        className="button--sm"
        disabled={Boolean(order.activeHold)}
        title={order.activeHold ? copy.nextStep.onHold.replace('{reason}', holdReasonLabel(order.activeHold.reason)) : undefined}
        onClick={() => {
          handleTabChange('shipping');
          setLabelFormSignal((n) => n + 1);
        }}
      >
        {copy.generateLabel}
      </Button>
    ) : null}
    <OrderHeaderMenu label={copy.tabs.seeMore}>
    <GiftsGuide variant="detail" />
    <OrderAddGiftAction
      key={`gift:${order.internalOrderId}`}
      internalOrderId={order.internalOrderId}
      orderLabel={snapshot.orderNumber ?? order.internalOrderId}
      currency={snapshot.totals?.currency}
      terminal={isOrderCancelTerminal({
        snapshotStatus: snapshot.status,
        lifecyclePhase: order.lifecyclePhase,
        fulfillmentState: order.fulfillmentState,
      })}
      parcelClosed={
        (order.packedAt !== null && order.packedAt !== undefined) ||
        order.fulfillmentState === 'dispatched' ||
        (shipmentsQuery.data?.items ?? []).some(
          (shipment) => shipment.status === 'generated' || shipment.status === 'dispatched',
        )
      }
      hasSalesDocument={order.salesDocument?.document != null}
      documentConnectionId={order.salesDocument?.document?.identity.connectionId ?? null}
      notReady={order.recordStatus !== 'ready'}
      open={giftDialogOpen}
      onOpenChange={setGiftDialogOpen}
    />
    <OrderCancelAction
      // Remount per order so an open dialog never carries over to a cached next order.
      key={order.internalOrderId}
      internalOrderId={order.internalOrderId}
      orderNumber={snapshot.orderNumber ?? null}
      sourceName={cancelSourceName}
      unitCount={cancelUnitCount}
      totalLabel={cancelTotalLabel}
      invoiced={snapshot.invoice?.status === 'issued'}
      acceptedWork={hasAcceptedFulfilmentWork(fulfilmentTasksQuery.data?.works ?? [])}
      terminal={isOrderCancelTerminal({
        snapshotStatus: snapshot.status,
        lifecyclePhase: order.lifecyclePhase,
        fulfillmentState: order.fulfillmentState,
      })}
      amending={order.lifecyclePhase === 'amending'}
      onResult={handleOrderCancelResult}
      onGoToShipment={() => {
        goToAnchor('shipment');
      }}
    />
    </OrderHeaderMenu>
    </>
  );

  return (
    <PageLayout
      // Close the loop back to wherever the operator came from (#1905): a
      // `/shipments` triage jump otherwise had only browser-back to return.
      backTo={
        cameFromCheck
          ? { to: salesDocumentsPaths.check(new URLSearchParams(checkSearch)), label: copy.backToSalesDocumentsCheck }
          : cameFromShipments
            ? { to: '/shipments', label: copy.backToShipments }
            : { to: '/orders', label: copy.backToOrders }
      }
      eyebrow={copy.eyebrow}
      title={copy.title}
    >
      <OrderDetailHeader
        order={order}
        snapshot={snapshot}
        tags={<OrderTagsHeaderRow internalOrderId={internalOrderId} />}
        actions={headerActions}
        accent={nextStep ? nextStep.tone : 'ok'}
        issuesCount={problems.length}
        onShowIssues={() => { setIssuesOpen(true); }}
        buyerName={
          [snapshot.shippingAddress?.firstName, snapshot.shippingAddress?.lastName]
            .filter(Boolean)
            .join(' ') || null
        }
        channelName={cancelSourceName}
        deliveryFact={[carrier, snapshot.pickupPoint?.name].filter(Boolean).join(', ') || null}
        shipByFact={
          shipByView && order.dispatchByAt
            ? { iso: order.dispatchByAt, tone: SHIP_BY_TONE[shipByView.level] }
            : null
        }
        footer={
          issues.length > 0 ? (
            <OrderNextStepCard
              steps={steps}
              tabLabels={tabLabels}
              onOpenTab={handleTabChange}
              expanded={issuesOpen}
              onToggleExpanded={() => { setIssuesOpen((v) => !v); }}
            />
          ) : null
        }
      />

      <PinnedOrderNoteBanner internalOrderId={internalOrderId} />

      <OrderCancelResultNotice
        key={order.internalOrderId}
        internalOrderId={order.internalOrderId}
        changes={orderChanges}
        refundRecorded={orderRefunds.length > 0}
        sourceName={cancelSourceName}
        totalLabel={cancelTotalLabel}
        sessionResult={sessionCancelResult}
        onCorrectionConfirmed={() => {
          void queryClient.invalidateQueries({ queryKey: invoicingQueryKeys.all });
        }}
      />

      <OrderEditedNotice
        key={`edited:${order.internalOrderId}`}
        internalOrderId={order.internalOrderId}
        edits={order.edits}
        sourceName={cancelSourceName}
        sessionDiscount={sessionDiscount}
        sessionStock={sessionStock}
        sessionWorkFailureCount={sessionWorkFailureCount}
        onDiscountResent={handleOrderEdited}
        onConfirmed={() => {
          void queryClient.invalidateQueries({ queryKey: invoicingQueryKeys.all });
        }}
      />

      {/* #3961 - a line the shop changed after packing started: what changed,
          what OpenLinker already did, and what is left to decide. */}
      <OrderSourceChangeCard
        key={`source-change:${order.internalOrderId}`}
        internalOrderId={order.internalOrderId}
        lastAmendmentChanges={order.lastAmendmentChanges}
        lastAmendedAt={order.lastAmendedAt}
        omsAttention={order.omsAttention}
        itemNames={Object.fromEntries(snapshot.items.map((item) => [item.id, item.name ?? item.sku ?? item.id]))}
        hasPackingWork={(fulfilmentTasksQuery.data?.total ?? 0) > 0}
        sourceName={cancelSourceName}
        sourcePlatform={sourcePlatformType}
      />

      {failedDestinations.length > 0 ? (
        <Alert
          tone="error"
          title={plural(failedDestinations.length, copy.failedDestinations)}
          action={
            <Link
              to={`/orders/failed?connectionId=${encodeURIComponent(order.sourceConnectionId)}`}
              className="button button--secondary button--sm"
            >
              {copy.viewFailedOrders}
            </Link>
          }
        >
          {(() => {
            const rows = failedDestinations.map((status) => ({
              key: status.destinationConnectionId,
              searchText: `${status.destinationConnectionId} ${status.error ?? ''}`,
              node: (
                <div className="order-detail__failed-row" style={{ flex: 1 }}>
                <div className="order-detail__failed-main">
                  <OrderConnectionChip connectionId={status.destinationConnectionId} />
                  {status.error ? (
                    <span className="order-detail__failed-error mono-text">
                      {status.error.length > 160 ? `${status.error.slice(0, 160)}…` : status.error}
                    </span>
                  ) : null}
                  <a className="order-detail__failed-raw" href={`#${RAW_SNAPSHOT_ANCHOR_ID}`}>
                    {copy.viewRaw} <span aria-hidden="true">▸</span>
                  </a>
                </div>
                {isRoutedOrder ? (
                  <span className="order-detail__failed-error">{copy.routedNote}</span>
                ) : (
                  <Button
                    tone="primary"
                    className="button--sm"
                    onClick={() => handleRetry(status.destinationConnectionId)}
                    disabled={pendingDestinationId === status.destinationConnectionId}
                  >
                    {pendingDestinationId === status.destinationConnectionId ? copy.retrying : copy.retry}
                  </Button>
                )}
                </div>
              ),
            }));
            return rows.length > 5 ? (
              <CollapsibleList title={copy.syncStatus.title} items={rows} />
            ) : (
              <ul className="order-detail__failed-list">
                {rows.map((r) => (
                  <li key={r.key}>{r.node}</li>
                ))}
              </ul>
            );
          })()}
        </Alert>
      ) : null}

      {/* #4526 - a channel the order does not apply to is fine, not news: a quiet note
          whose panel explains it and carries the recheck, instead of a full-width banner. */}
      {notApplicableDestinations.length > 0 ? (
        <div className="order-detail__notes">
          <NoteChip
            label={plural(notApplicableDestinations.length, copy.notApplicableChip)}
            data-testid="order-not-applicable-destinations"
          >
            <PopoverCard
              tone="neutral"
              icon={<SkippedIcon />}
              title={plural(notApplicableDestinations.length, copy.notApplicableDestinations)}
              summary={copy.notApplicableReason}
            >
              <ul className="note-chip-rows">
                {notApplicableDestinations.map((status) => (
                  <li key={status.destinationConnectionId} className="note-chip-rows__row">
                    <OrderConnectionChip connectionId={status.destinationConnectionId} />
                    {isRoutedOrder ? null : (
                      <Button
                        tone="secondary"
                        className="button--sm"
                        onClick={() => handleRetry(status.destinationConnectionId)}
                        disabled={pendingDestinationId === status.destinationConnectionId}
                      >
                        {pendingDestinationId === status.destinationConnectionId
                          ? copy.retrying
                          : copy.notApplicableRecheck}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </PopoverCard>
          </NoteChip>
        </div>
      ) : null}

      {/* Keyed per order: its release state must not follow to a cached next order. */}
      <BuyerBlocklistCard key={`blocklist:${order.internalOrderId}`} activeHold={order.activeHold} />

      <DestinationRoutingCallout
        reason={order.destinationRoutingBlockReason}
        detail={order.destinationRoutingBlockDetail}
      />

      {/* #2350 — the shortfall callout, in the same full-width Alert slot as the
          failed-destinations callout. `warning`, not `error`: the order is at
          risk, not broken. Renders nothing when there is nothing to report and
          NEVER a "no shortfalls" reassurance — the loader catches to `[]` on
          failure, so absence and failure are indistinguishable and only the
          presence of an episode is a claim. */}
      <StockAtRiskCallout shortfalls={order.reservationShortfalls} />

      {/* #3624 - a multipack waiting for a bundle: the next step is on the banner. */}
      {(order.multipackHolds ?? (order.multipackHold ? [order.multipackHold] : [])).map(
        (hold, _index, all) => (
          <MultipackHoldBanner key={hold.lineId} hold={hold} otherLinesHeld={all.length > 1} />
        ),
      )}

      {/* #3539 (mockup M2) - the buyer's own message, in the same full-width slot
          as the callout above and ABOVE the panels the operator acts in. Not an
          Alert: it is the buyer's voice. Renders nothing without a note. */}
      <OrderBuyerNote
        order={order}
        channelLabel={
          sourcePlatformType === null ? null : resolvePlatformLabel(platforms, sourcePlatformType)
        }
        channelPlatform={sourcePlatformType}
        placedAt={snapshot.placedAt ?? null}
        hasFulfilmentWork={(fulfilmentTasksQuery.data?.total ?? 0) > 0}
      />

      {/* #3609 - what this order's channel lets the operator do with the buyer:
          a conversation, a message type from the channel's list, a note, or
          only what the channel left on the order. */}
      <BuyerContactCard
        internalOrderId={order.internalOrderId}
        orderNumber={snapshot.orderNumber ?? null}
        channelLabel={
          sourcePlatformType === null ? '' : resolvePlatformLabel(platforms, sourcePlatformType)
        }
      />

      {/* #3940 - why a gift that should be here is not: the gift rules' own
          records for this order, plus a shop that refused a gift line. */}
      <OrderGiftAttention
        key={`gift-attention:${order.internalOrderId}`}
        internalOrderId={order.internalOrderId}
        shopRejected={
          snapshot.items.some((item) => item.gift != null) && failedDestinations.length > 0
        }
        onAddGift={canAddGift ? () => setGiftDialogOpen(true) : undefined}
      />

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <OrderDetailTabList
          ariaLabel={copy.tabs.ariaLabel}
          attentionLabel={copy.tabs.needsAttention}
          tabs={tabEntries}
          activeTab={activeTab}
        />

      <TabsContent value="overview" forceMount className="order-detail__tab">
        {/* #4526 - where the order is: the rail alone. Sync detail lives on Technical data,
            and the rail already says whether it shipped. */}
        <section className="order-detail__card order-detail__progress-card" aria-label={copy.tabs.overview}>
        <OrderProgressLine
          input={{
            placedAt: snapshot.placedAt ?? null,
            paymentStatus: snapshot.paymentStatus,
            paymentMethod: order.paymentMethod,
            codToCollect: snapshot.codToCollect ?? null,
            syncedCount: order.syncStatus.filter((x) => x.status === 'synced').length,
            // #4455 — a destination the order does not apply to is not owed a copy.
            syncTotal: order.syncStatus.length - notApplicableDestinations.length,
            packedAt: order.packedAt ?? null,
            // #4542 - a return parcel must not move the order's own progress.
            shipmentStatuses: (shipmentsQuery.data?.items ?? [])
              .filter((s) => s.direction !== 'return')
              .map((s) => s.status),
            toPickupPoint: snapshot.pickupPoint !== undefined,
            cancelled: isCancelledOrder,
            held: order.lifecyclePhase === 'held',
          }}
        />
        </section>
        {snapshot.items.length > 0 || snapshot.totals ? (
        <section className="order-detail__card detail-section">
          <h3 className="detail-section__title">{copy.pricingTitle}</h3>
          <OrderPricingPanel
            items={snapshot.items}
            totals={snapshot.totals}
            internalOrderId={internalOrderId}
            edits={order.edits}
            channelName={cancelSourceName}
            bundleLines={order.bundleLines}
            documentConnectionId={order.salesDocument?.document?.identity.connectionId ?? null}
            onOpenProduct={setProductPeekId}
            documentNumber={order.salesDocument?.document?.identity.documentNumber ?? null}
            lineExtra={(item) =>
              unmatchedOpenIds.has(item.id) ? (
                <UnmatchedLineBadge state="open" onMatch={() => unmatched.openMatch(item.id)} />
              ) : unmatchedAcceptedIds.has(item.id) && order.recordStatus === 'ready' ? (
                <UnmatchedLineBadge state="accepted" onMatch={() => undefined} />
              ) : null
            }
          />
        </section>
      ) : null}
        <div className="order-detail__overview-grid" data-tour="order-detail">
          <div className="order-detail__overview-main">
          {/* #4526 - who bought it first, then what was bought. */}
          <OrderDetailCard>
            <OrderCustomerCard customerId={order.customerId} sourceConnectionId={order.sourceConnectionId} />
          </OrderDetailCard>

          {/* #3963 - did a payment that arrived after the shops got the order reach them? */}
          <OrderDetailCard>
            <OrderPaymentPanel
              internalOrderId={order.internalOrderId}
              entries={order.paymentWriteback ?? []}
              sourceName={cancelSourceName}
              amountLabel={cancelTotalLabel}
            />
          </OrderDetailCard>
          {/* #4526 - packing and hold are what the operator does to the order, beside its facts. */}
          {packingPanels}
          </div>
          <div className="order-detail__overview-side">
          <OrderDetailCard>
          <OrderDeliveryPanel
            shippingAddress={snapshot.shippingAddress}
            shipping={snapshot.shipping}
            pickupPoint={snapshot.pickupPoint}
            sourcePlatformType={sourcePlatformType}
            carrier={carrier}
            methodFallback={methodFallback}
            deliveryOutcome={deliveryOutcome}
            deliveryOwner={deliveryOwner}
            deliveryResolution={order.deliveryResolution}
            deliveryRider={order.deliveryRider}
            cancelled={isCancelledOrder}
            sourceConnectionId={order.sourceConnectionId}
            sourceDeliveryMethodId={order.sourceDeliveryMethodId}
            sourceDeliveryMethodName={order.sourceDeliveryMethodName}
            edits={order.edits}
            channelName={cancelSourceName}
          />
          </OrderDetailCard>

          {/* #4526 - the sales document at a glance; the full panel stays on
              Shipping and documents, one click away. */}
          <section className="order-detail__card detail-section order-detail__doc-box" data-testid="order-overview-sales-document">
            <h3 className="detail-section__title">{copy.salesDocumentBox.title}</h3>
            <div className="order-detail__doc-box-body">
              <SalesDocumentCell
                internalOrderId={order.internalOrderId}
                view={order.salesDocument}
                layout="row"
                hasIssuingCapability={connections.some(
                  (c) =>
                    c.enabledCapabilities.includes('Invoicing') ||
                    c.enabledCapabilities.includes('Fiscalization'),
                )}
                connectionNames={new Map(connections.map((c) => [c.id, c.name] as const))}
              />
              <Button tone="ghost" className="button--sm" onClick={() => goToAnchor('invoicing')}>
                {copy.salesDocumentBox.open}
              </Button>
            </div>
            {/* Buyer tax id (#2599/#3180, #4526): it decides receipt or invoice, so it sits beside the
                document, and always renders - "asserted none" and "not asserted" are easy to confuse. */}
            <p className="order-detail__doc-box-tax">
              <span className="text-muted">{summary.buyerTaxId}</span>
              <OrderBuyerTaxIdValue buyerTaxId={order.buyerTaxId} />
            </p>
          </section>
          </div>
        </div>
      </TabsContent>

      <TabsContent value="shipping" forceMount className="order-detail__tab order-detail__tab--bare">
        <OrderShippingDocumentsTab
          shipment={
            <OrderShipmentPanel
              order={order}
              renderChangeSize={({ shipment, open, onOpenChange, onResolved }) => (
                <BenchChangeParcelDialog
                  shipmentId={shipment.id}
                  open={open}
                  onOpenChange={onOpenChange}
                  templates={
                    shipment.shippingMethod === 'paczkomat' || shipment.shippingMethod === 'pickup'
                      ? SHIPMENT_LOCKER_TEMPLATE_VALUES
                      : []
                  }
                  currentTemplate={shipment.parcel?.template ?? null}
                  currentTracking={shipment.trackingNumber}
                  onResolved={onResolved}
                />
              )}
              autoOpenForShipmentId={retryShipmentId}
              openFormSignal={labelFormSignal}
            />
          }
          document={
            <>
              <SalesDocumentPanel
                order={order}
                technicalSlot={technicalSlot}
                unmatched={{
                  state: unmatched.cardState,
                  itemName: unmatched.openLines[0]?.name ?? null,
                  onMatch: () => unmatched.openMatch(),
                  onProcess: unmatched.openProcess,
                  onUndo: undoUnmatched,
                }}
              />
              {/* Beside the panel, not inside it: the panel renders from the
                  LIVE invoice query while this reads the snapshot projection the
                  orders row also reads, so the two surfaces state the fact from
                  one source and cannot drift. It renders nothing unless a
                  document really went out with unmatched lines. */}
              <UnlinkedCatalogueLinesBadge invoice={snapshot.invoice} />
              <WarehouseReleaseBadge invoice={snapshot.invoice} />
            </>
          }
          notice={
            shippingNoticeRows.length > 0 &&
            shouldShowShippingNotice({
              hasStoredOutcome: (order.shippingNotice?.length ?? 0) > 0,
              awaitingHandover: shippingNoticeRows.some((row) => row.state === 'awaiting-handover'),
              pastClose: isPastShippingNoticeClose(order) || isCancelledOrder,
              fulfilmentOwnedByDestination: isFulfilmentOwnedByDestination(
                order.syncStatus,
                fulfilmentOwnedIds,
              ),
            }) ? (
              <ShippingNoticeList
                entries={shippingNoticeRows}
                showErrorDetail
                retry={{ internalOrderId: order.internalOrderId }}
              />
            ) : null
          }
          buyerEmails={<OrderBuyerEmailsPanel internalOrderId={order.internalOrderId} />}
        />
      </TabsContent>

      <TabsContent value="returns" forceMount className="order-detail__tab">
      {/* #2640 — returns spec § 5.4's third surface. Rendered UNCONDITIONALLY
          and keyed per order: an absent panel would read as "this order cannot
          have returns", which is a fourth wrong answer beside the three the
          panel itself distinguishes (failed / unreadable / confirmed-empty). */}
      <OrderDetailCard>
        <OrderReturnsPanel key={order.internalOrderId} internalOrderId={internalOrderId} />
      </OrderDetailCard>

      </TabsContent>

      <TabsContent value="notes" forceMount className="order-detail__tab">
          {/* #3531/#3533 - notes are a fact about every order, independent of
              which integration it came through. Their own tab since #4526. */}
          <div className="order-detail__card">
            <OrderNotesPanel
              key={order.internalOrderId}
              internalOrderId={internalOrderId}
              channelNames={orderChannelNames}
            />
          </div>
      </TabsContent>

      <TabsContent value="history" forceMount className="order-detail__tab">

      <section className="order-detail__card detail-section">
        <h3 className="detail-section__title">{copy.activityTitle}</h3>
        <OrderActivityTimeline
          createdAt={order.createdAt}
          recordStatus={order.recordStatus}
          syncAttempts={order.syncAttempts}
          sourceConnectionId={order.sourceConnectionId}
          mappingFailureReason={order.mappingFailureReason}
          salesDocumentBlockReason={order.salesDocumentBlockReason}
          salesDocumentUnresolvedReason={order.salesDocumentUnresolvedReason}
          salesDocumentBlockDetail={describeSalesDocumentBlockDetail({
            reason: order.salesDocumentBlockReason,
            unresolvedReason: order.salesDocumentUnresolvedReason,
            detail: order.salesDocumentBlockDetail,
            params: order.salesDocumentBlockParams,
          })}
          invoice={snapshot.invoice}
          lastAmendedAt={order.lastAmendedAt}
          lastAmendmentChanges={order.lastAmendmentChanges}
          packedAt={order.packedAt}
          packedByUserId={order.packedByUserId}
          salesDocumentBlockedAt={order.salesDocumentBlockedAt}
          salesDocumentBlockReleasedAt={order.salesDocumentBlockReleasedAt}
          extraEvents={[
            ...returnTimelineEvents,
            ...noteTimelineEvents,
            ...buyerNoteTimelineEvents,
            ...buyerNoteChangeEvents,
            ...documentEmailEvents,
            ...buyerEmailEvents,
            ...editTimeline.dated,
          ]}
          holds={order.holdHistory}
          automationRuns={automationRunsQuery.data?.runs ?? []}
          trailingEvents={[...cancelTimelineEvents, ...editTimeline.trailing]}
        />
      </section>

      </TabsContent>

      <TabsContent value="technical" forceMount className="order-detail__tab">
        {/* The sales document's key/value list is portalled here by SalesDocumentPanel (#4380). */}
        <div ref={setTechnicalSlot} className="order-detail__card" />
          {/* #4526 - ids and processing clocks: reference data, kept off the Overview. */}
          <section className="order-detail__card detail-section">
            <h3 className="detail-section__title">{summary.title}</h3>
            <KeyValueList items={summaryItems} />
          </section>
          <section className="order-detail__card detail-section">
            <h3 className="detail-section__title">
              {order.syncStatus.length > 0
                ? interpolate(copy.syncStatus.titleWithCount, {
                    count: format.number(order.syncStatus.length),
                  })
                : copy.syncStatus.title}
            </h3>
            {order.syncStatus.length > 0 ? (
              (() => {
                const rows = order.syncStatus.map((status) => ({
                  key: status.destinationConnectionId,
                  searchText: `${status.destinationConnectionId} ${status.externalOrderId ?? ''} ${status.status}`,
                  node: (
                    <div className="order-sync-row">
                    <OrderConnectionChip connectionId={status.destinationConnectionId} />
                    <StatusBadge tone={SYNC_STATUS_TONES[status.status]} compact>
                      {syncStatusLabel(status.status)}
                    </StatusBadge>
                    <span className="order-sync-row__ext">
                      {status.externalOrderId ? (
                        <span className="mono-text">#{status.externalOrderId}</span>
                      ) : (
                        <span className="text-muted">{copy.syncStatus.noDestinationOrderId}</span>
                      )}
                    </span>
                    </div>
                  ),
                }));
                return rows.length > 10 ? (
                  <CollapsibleList title={copy.syncStatus.title} items={rows} defaultOpen />
                ) : (
                  <ul className="order-sync-list">
                    {rows.map((r) => (
                      <li key={r.key}>{r.node}</li>
                    ))}
                  </ul>
                );
              })()
            ) : (
              <p className="text-muted">{copy.syncStatus.noDestinations}</p>
            )}
            <p className="order-sync-list__note text-muted">
              {copy.syncStatus.note}
            </p>
          </section>

      {snapshot.parseWarnings.length > 0 ? (
        <p className="order-detail__parse-warning-row">
          <a
            href={`#${RAW_SNAPSHOT_ANCHOR_ID}`}
            className="order-detail__parse-warning"
            title={copy.parseWarnings.title}
          >
            <span aria-hidden="true">⚠</span>{' '}
            {plural(snapshot.parseWarnings.length, copy.parseWarnings.label)}
          </a>
        </p>
      ) : null}

      <section className="order-detail__card detail-section" id={RAW_SNAPSHOT_ANCHOR_ID}>
        <RawPayloadPanel title={copy.rawSnapshotTitle} payload={order.orderSnapshot} />
      </section>
      </TabsContent>

      </Tabs>
      <ProductPeekById
        productId={productPeekId}
        onClose={() => {
          setProductPeekId(null);
        }}
      />
      {matchLine ? (
        <MatchProductDialog
          internalOrderId={order.internalOrderId}
          line={matchLine}
          channelName={cancelSourceName ?? ordersCopy.unmatched.channelFallback}
          open
          onOpenChange={(open) => {
            if (!open) unmatched.closeDialog();
          }}
          onProcessWithout={unmatched.openProcess}
        />
      ) : null}
      {unmatched.dialog?.kind === 'process' && unmatched.openLines.length > 0 ? (
        <ProcessWithoutProductDialog
          internalOrderId={order.internalOrderId}
          lines={unmatched.openLines}
          matchedLineCount={Math.max(0, snapshot.items.length - unmatched.openLines.length)}
          channelName={cancelSourceName ?? ordersCopy.unmatched.channelFallback}
          open
          onOpenChange={(open) => {
            if (!open) unmatched.closeDialog();
          }}
        />
      ) : null}
    </PageLayout>
  );
}
