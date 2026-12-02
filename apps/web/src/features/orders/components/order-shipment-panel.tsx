/**
 * Order Shipment Panel (#769)
 *
 * Order-detail panel for the dispatch lifecycle: status badge + carrier +
 * tracking link + paczkomat-id + dispatched-at + status-gated action row.
 * Capability-gated globally (renders only when at least one connection
 * declares `ShippingProviderManager`); copy-flavor (paczkomat caption) keyed
 * on the shipping (processor) connection's `platformType` per plan §3.5.
 *
 * Permission note (#1826, deliberate): `canWrite` comes from
 * `usePermission('shipments:write')`, NOT `useWriteAccess` (#1615), so a
 * public-demo read-only viewer sees this flow's write affordances absent /
 * inert rather than disabled-with-tooltip. §7 of
 * `docs/plans/implementation-plan-shipments-inline-retry.md` chose that
 * deliberately — the carrier `errorMessage` these affordances sit beside is
 * itself role-redacted server-side. Do not swap in `useWriteAccess` without
 * revisiting that decision.
 *
 * @module apps/web/src/features/orders/components
 */
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';

import { ConnectionChip, useConnectionsQuery } from '../../connections';
import { captureDemoEvent } from '../../demo';
import {
  buildCarrierTrackingUrl,
  getCarrierDisplayName,
  LabelCard,
  pickActiveShipment,
  resolveLabelCardState,
  useOrderShipmentsQuery,
} from '../../shipments';
import { usePermission } from '../../../shared/auth/use-permission';
import { useSession } from '../../../shared/auth/use-session';
import {
  interpolate,
  useFormat,
  useMessages,
  type Messages,
  type ResolvedCopy,
} from '../../../shared/i18n';
import { PlatformChip } from '../../../shared/ui';
import { usePlatform } from '../../../shared/plugins';
import { ProviderDetails } from '../../../shared/ui';
import { toCardRole } from '../../../shared/types/card-role.types';
import { Alert } from '../../../shared/ui/alert';
import { LoadingState, ErrorState } from '../../../shared/ui/feedback-state';
import { Button } from '../../../shared/ui/button';
import { StatusBadge } from '../../../shared/ui/status-badge';

import type { OrderDeliveryRider, OrderRecord } from '../api/orders.types';
import { parseOrderSnapshot } from '../api/order-snapshot.schema';
import { hasLiveOlCarrierRoute } from '../lib/delivery-outcome';
import { LabelCardActions } from './label-card-actions';
import { toOrderLabelCardInput } from '../lib/to-label-card-input';
import { DeliveryRiderAction } from './delivery-rider-action';
import { GenerateLabelForm } from './generate-label-form';
import {
  PAYMENT_BLOCKS_DISPATCH,
  generateLabelBlockReason,
  resolveGenerateLabelBlock,
} from './shipment-action-buttons';
import { ShippingRouteAction } from './shipping-route-action';
import { describeApiError } from '../../../shared/api/describe-api-error';

const SHIPPING_CAPABILITY = 'ShippingProviderManager';

type ShipmentPanelCopy = ResolvedCopy<Messages['orders']>['orderShipmentPanel'];

/** Whether a rider is one OpenLinker could take over (#1776). */
function isTakeoverRider(rider: OrderDeliveryRider | undefined): boolean {
  return (
    rider?.rider === 'unmapped' || rider?.rider === 'not-connected' || rider?.rider === 'disabled'
  );
}

/**
 * Takeover empty-state message (#1776 E3) — drops "(see Delivery)"; the fix-it
 * action is the EmptyState's own button. `carrier` is the rider's candidate
 * carrier display name (or "a carrier"). Copy always says "this and future
 * orders", never "re-ship this order".
 */
function takeoverMessage(
  rider: OrderDeliveryRider | undefined,
  carrier: string,
  copy: ShipmentPanelCopy['takeover'],
): string {
  switch (rider?.rider) {
    case 'not-connected':
      return interpolate(copy.notConnected, { carrier });
    case 'disabled':
      return interpolate(copy.disabled, { carrier });
    case 'unmapped':
    default:
      return interpolate(copy.unmapped, { carrier });
  }
}

/**
 * Affirmative shop-fulfilled message (#1776 E2) — the shop owns fulfilment and
 * OpenLinker only mirrors its status. Substitutes the shop connection name for
 * "The destination shop" when it's resolvable.
 */
function shopFulfilledMessage(
  shopName: string | null,
  copy: ShipmentPanelCopy['shopFulfilled'],
): string {
  return shopName ? interpolate(copy.named, { shop: shopName }) : copy.generic;
}

interface OrderShipmentPanelProps {
  order: OrderRecord;
  /**
   * Deep-link recovery target (#1826): when set, matches one of this order's
   * shipments, AND that shipment is currently retry-eligible (permission +
   * status + pre-waybill + payment + live route — see `retryBlock` below),
   * auto-expands `<GenerateLabelForm>` and offers that shipment's
   * `paczkomatId` as the locker pre-fill — the only field from a failed
   * shipment that's actually persisted (parcel dimensions and weight never
   * are, so they stay operator-typed same as any fresh attempt). When the
   * target is present but refused, an inline Alert says why instead.
   * The form itself decides whether that pre-fill wins: a buyer-selected
   * pickup point in the order snapshot always takes precedence, since that
   * field renders read-only and must stay truthful. Sourced from the
   * `/shipments` list's `?retryShipmentId=` query param via `OrderDetailPage`.
   */
  autoOpenForShipmentId?: string;
  /** Open the label form straight away when there is nothing shipped yet (the Shipping tab, #4286). */
  defaultFormOpen?: boolean;
}

export function OrderShipmentPanel({
  order,
  autoOpenForShipmentId,
  defaultFormOpen = false,
}: OrderShipmentPanelProps): ReactElement | null {
  const ordersCopy = useMessages('orders');
  const routeOrigin = ordersCopy.shippingRouteOrigin;
  const copy = ordersCopy.orderShipmentPanel;
  const connectionsQuery = useConnectionsQuery();
  const format = useFormat();
  const shipmentMessages = useMessages('shipments');
  const shipmentsQuery = useOrderShipmentsQuery(order.internalOrderId);
  const [manualOpen, setManualOpen] = useState(false);
  const [autoDismissed, setAutoDismissed] = useState(false);
  const canWrite = usePermission('shipments:write');

  // #928 — source-reported payment status drives the dispatch gate on the
  // action row below, AND the deep-link auto-open guard (must reject the
  // same way the button below it would). Parsed from the order snapshot here
  // (server state stays in the page-level query); the presentational button
  // receives it as a prop.
  const parsedSnapshot = useMemo(
    () => parseOrderSnapshot(order.orderSnapshot),
    [order.orderSnapshot],
  );
  const paymentStatus = parsedSnapshot.paymentStatus;
  const shippingAddress = parsedSnapshot.shippingAddress;
  const addressText =
    shippingAddress === undefined
      ? null
      : `${shippingAddress.address1}${shippingAddress.address2 ? ` ${shippingAddress.address2}` : ''}, ${shippingAddress.postalCode} ${shippingAddress.city}`;
  const session = useSession().session;
  const paymentBlocksDispatch =
    paymentStatus !== undefined && PAYMENT_BLOCKS_DISPATCH.has(paymentStatus);

  // OpenLinker only generates a label when routing resolves to a LIVE own-carrier
  // route (#1799). A shop-fulfilled / no-method / unmapped / not-connected /
  // disabled-carrier order has no OL label to generate, so the Generate-label
  // CTAs are suppressed and the operator is pointed at delivery routing instead
  // (the Delivery panel's rider, or a "fulfilled by the shop" note here).
  const olCarrierRoute = hasLiveOlCarrierRoute(order.deliveryResolution);

  // The Shipping tab opens the label form straight away, but only where the plain
  // "No shipment yet" empty state would otherwise show: a live own-carrier route, nothing
  // shipped or dispatched outside OpenLinker, and permission to write. Shop-fulfilled,
  // takeover and dispatched-elsewhere orders keep their own notices (#4286). It also
  // honours the payment gate the Generate button applies (#928): a form must never
  // open behind a button that refuses the identical action. An active hold is the
  // caller's to withhold through `defaultFormOpen`, since the panel is not given it.
  const earlyActiveShipment = pickActiveShipment(shipmentsQuery.data?.items ?? null);
  const autoOpenAllowed =
    defaultFormOpen &&
    olCarrierRoute &&
    canWrite &&
    !paymentBlocksDispatch &&
    shipmentsQuery.isSuccess &&
    !earlyActiveShipment &&
    order.fulfillmentState !== 'dispatched' &&
    order.fulfillmentState !== 'delivered';
  const formOpen = manualOpen || (autoOpenAllowed && !autoDismissed);
  const setFormOpen = (open: boolean): void => {
    setManualOpen(open);
    // Closing the form must hold even when it opened by default.
    if (!open) setAutoDismissed(true);
  };

  // Resolve the deep-link target by id (not `pickActiveShipment`'s "most
  // relevant row" precedence) — the operator's retry always targets the
  // exact shipment they clicked from `/shipments`, whichever row that is.
  const retryTargetShipment = useMemo(
    () =>
      autoOpenForShipmentId
        ? (shipmentsQuery.data?.items.find((s) => s.id === autoOpenForShipmentId) ?? null)
        : null,
    [autoOpenForShipmentId, shipmentsQuery.data],
  );

  // Deep-link eligibility (#1826/#1905) — resolved through the SAME
  // `resolveGenerateLabelBlock` that drives `<ShipmentActionButtons>`' own
  // Generate button below, so the auto-open can never open a live, submittable
  // form behind a button that refuses the identical action. That predicate
  // wraps the shared `canRegenerateLabel` (permission + status + the
  // post-waybill guard: a `failed` row holding a live carrier waybill must NOT
  // regenerate, or the operator buys a second label for an uncancelled
  // shipment) and adds the payment + live-route gates.
  const retryBlock = retryTargetShipment
    ? resolveGenerateLabelBlock({
        shipment: retryTargetShipment,
        canWrite,
        paymentBlocksDispatch,
        routeUnavailable: !olCarrierRoute,
      })
    : null;

  // Deep-link auto-open.
  //
  // Latched by shipment *id*, not object identity: `retryTargetShipment` is
  // recomputed from `shipmentsQuery.data` on every refetch, so a successful
  // `useGenerateLabelMutation` (which invalidates the shipments query) — or
  // any background refetch after the operator explicitly clicked Cancel —
  // would otherwise hand the effect a *new* object carrying the *same* id and
  // re-open the form. The ref makes the auto-open fire once per target id,
  // ever, for the life of this mount.
  const autoOpenedForShipmentId = useRef<string | null>(null);
  useEffect(() => {
    if (!retryTargetShipment) return;
    if (autoOpenedForShipmentId.current === retryTargetShipment.id) return;
    if (retryBlock !== null) return;
    autoOpenedForShipmentId.current = retryTargetShipment.id;
    setFormOpen(true);
  }, [retryTargetShipment, retryBlock]);

  // Locker/parcel-shop pre-fill from the failed attempt (#1905) — only when
  // that attempt was booked against the connection routing resolves to NOW.
  // A point id is carrier-network-specific (a DPD parcel-shop code like
  // PL11033 is meaningless to InPost and vice versa), so after a routing-rule
  // change a plausible-looking pre-fill would either be rejected by the
  // carrier or, worse, ship to a wrong-network point. When they diverge we
  // pre-fill nothing and let the operator type the right code.
  const retryPointPrefill =
    retryTargetShipment !== null &&
    retryTargetShipment.connectionId === order.deliveryResolution?.processorConnectionId
      ? (retryTargetShipment.paczkomatId ?? undefined)
      : undefined;

  // Why an ineligible / unresolvable deep-link did nothing (#1905). Without
  // this the operator clicks Regenerate on `/shipments`, the order page loads,
  // and nothing at all happens — so they click it again. `ShipmentRowDetail`
  // renders that link from status + permission alone (it has no payment or
  // routing data), so landing here and being refused is a normal outcome, not
  // an edge case. Suppressed once the form is open (nothing was refused),
  // while the shipments query is still resolving the target id, and once the
  // auto-open has already fired for this id — otherwise a successful generate
  // (which flips the row out of the regenerate-able states) or an explicit
  // Cancel would leave a "not available in this state" note behind it.
  const alreadyAutoOpened =
    retryTargetShipment !== null && autoOpenedForShipmentId.current === retryTargetShipment.id;
  const deepLinkNotice =
    autoOpenForShipmentId === undefined ||
    formOpen ||
    shipmentsQuery.isLoading ||
    alreadyAutoOpened
      ? null
      : retryTargetShipment === null
        ? copy.deepLinkGone
        : retryBlock !== null
          ? generateLabelBlockReason(retryBlock, ordersCopy.shipmentActionButtons)
          : null;

  const rider = order.deliveryRider;
  const takeover = isTakeoverRider(rider);
  const candidateCarrier = rider?.candidateCarrier?.displayName ?? copy.takeover.carrierFallback;
  // Shop connection name for the affirmative empty state — the explicit OMP
  // processor when the routing named one (id → name lookup only).
  const shopConnectionName =
    order.deliveryResolution?.processorConnectionId != null
      ? ((connectionsQuery.data ?? []).find(
          (c) => c.id === order.deliveryResolution?.processorConnectionId,
        )?.name ?? null)
      : null;
  // Inline note shown alongside an already-booked shipment on a dead route:
  // the takeover reason, or the affirmative shop-fulfilled sentence.
  const noRouteMessage = olCarrierRoute
    ? null
    : takeover
      ? takeoverMessage(rider, candidateCarrier, copy.takeover)
      : shopFulfilledMessage(shopConnectionName, copy.shopFulfilled);

  // Active-shipment resolution: in v1 there's at most one shipment per order.
  // Show the most recent non-terminal one when present, otherwise the most
  // recent terminal row (so operators can see the history). Resolved above the
  // early returns because the platform lookup below is a hook.
  const activeShipment = pickActiveShipment(shipmentsQuery.data?.items ?? null);
  const shippingConnection = activeShipment
    ? (connectionsQuery.data ?? []).find((c) => c.id === activeShipment.connectionId)
    : undefined;
  const shippingPlatform = usePlatform(shippingConnection?.platformType ?? undefined);

  // AC-8 — global capability gate. If no connection declares
  // ShippingProviderManager, render nothing (the operator has no way to
  // dispatch anything). Wait for the connections query to settle so we
  // don't briefly hide-then-show the panel.
  const hasShippingCapability = useMemo(() => {
    if (!connectionsQuery.data) return null;
    return connectionsQuery.data.some((c) =>
      c.supportedCapabilities.includes(SHIPPING_CAPABILITY),
    );
  }, [connectionsQuery.data]);

  if (connectionsQuery.isLoading) {
    // Connections are loaded once per session — usually warm. On the cold
    // first paint we render a single-row skeleton instead of `null` so the
    // page doesn't reflow when the panel appears (tech-review SUGGESTION
    // fix — avoids a CLS event on first order-detail navigation).
    return (
      <section className="detail-section order-shipment-panel order-shipment-panel--loading">
        <header className="order-shipment-panel__header">
          <h3 className="detail-section__title">{copy.title}</h3>
        </header>
        <div className="order-shipment-panel__skeleton" aria-hidden="true" />
      </section>
    );
  }

  if (hasShippingCapability === false) {
    return null;
  }


  // No OL shipment row but the rollup already reads dispatched/delivered → the
  // order was fulfilled outside OpenLinker; there is no label to generate here.
  const dispatchedOutsideOl =
    !activeShipment &&
    (order.fulfillmentState === 'dispatched' || order.fulfillmentState === 'delivered');

  // One neutral input for the shared label card (#4320). The same resolver the
  // bench reads decides the state, so the two surfaces cannot disagree.
  const labelInput = toOrderLabelCardInput({
    shipments: shipmentsQuery.data?.items ?? null,
    order,
    carrierName: shippingConnection?.name ?? getCarrierDisplayName(activeShipment?.carrier ?? null),
    role: toCardRole(session.user?.role),
  });

  // The two fix-it deep links the old empty states carried (#1776, #3958). The
  // label card decides WHICH action exists; these are what an admin's "Switch the
  // connection on" and "Assign a carrier" open.
  const fixItNode: ReactNode =
    activeShipment !== null || formOpen || dispatchedOutsideOl || olCarrierRoute
      ? null
      : takeover
        ? rider && order.sourceConnectionId
          ? (
              <DeliveryRiderAction
                rider={rider}
                sourceConnectionId={order.sourceConnectionId}
                sourceDeliveryMethodId={order.sourceDeliveryMethodId}
                sourceDeliveryMethodName={order.sourceDeliveryMethodName}
              />
            )
          : null
        : order.sourceConnectionId
          ? (
              <ShippingRouteAction
                sourceConnectionId={order.sourceConnectionId}
                methodLabel={order.sourceDeliveryMethodName ?? order.sourceDeliveryMethodId}
                methodId={order.sourceDeliveryMethodId}
                label={routeOrigin.chooseAction}
              />
            )
          : null;
  const labelState = resolveLabelCardState(labelInput);
  const channelName =
    (connectionsQuery.data ?? []).find((c) => c.id === order.sourceConnectionId)?.name ?? null;

  return (
    <section className="detail-section order-shipment-panel">
      {shipmentsQuery.isLoading ? (
        <LoadingState title={copy.loading.title} message={copy.loading.message} />
      ) : shipmentsQuery.isError ? (
        <ErrorState
          title={copy.loadError.title}
          message={describeApiError(shipmentsQuery.error, 'orders')}
          action={
            <Button onClick={() => void shipmentsQuery.refetch()} tone="secondary">
              {copy.loadError.retry}
            </Button>
          }
        />
      ) : (
        <LabelCard
          variant="panel"
          input={labelInput}
          connection={
            shippingConnection === undefined ? (
              labelInput.carrierName === null ? null : (
                <PlatformChip platform={null} name={labelInput.carrierName} />
              )
            ) : (
              <ConnectionChip
                connectionId={shippingConnection.id}
                name={shippingConnection.name}
                channel={{ platformType: shippingConnection.platformType, label: null }}
              />
            )
          }
          failure={
            activeShipment === null
              ? null
              : {
                  carrierMessage: canWrite ? activeShipment.errorMessage : null,
                  providerCode: activeShipment.providerCode,
                  redacted: !canWrite && activeShipment.errorMessage !== null,
                }
          }
          addressText={addressText}
          pickupLabel={
            activeShipment === null || activeShipment.paczkomatId === null
              ? null
              : activeShipment.shippingMethod === 'pickup'
                ? copy.fields.pickupPoint
                : copy.fields.paczkomat
          }
          pickupCaption={
            activeShipment === null || activeShipment.paczkomatId === null
              ? null
              : shippingPlatform?.pickupPointResolvesAsync === true
                ? interpolate(copy.fields.buyerSelectedVia, { provider: shippingPlatform.displayName })
                : copy.fields.operatorSelected
          }
          extraFacts={
            paymentStatus === 'cod'
              ? [
                  {
                    key: 'cod',
                    label: copy.fields.payment,
                    value: (
                      <span className="fact-list__row">
                        <StatusBadge tone="warning" withDot>
                          {copy.fields.cod}
                        </StatusBadge>
                        <span className="fact-list__sub">{copy.fields.codNote}</span>
                      </span>
                    ),
                  },
                ]
              : undefined
          }
          details={
            shippingPlatform?.shipmentDetailsSection !== undefined &&
            shippingConnection !== undefined &&
            activeShipment !== null &&
            activeShipment.shippingMethod !== 'omp' &&
            labelState.stage !== 'shop' &&
            labelState.stage !== 'unmapped' ? (
              <ProviderDetails
                summary={interpolate(shipmentMessages.labelCard.details.summary, {
                  provider: shippingPlatform.displayName,
                })}
                sourceTag={shipmentMessages.labelCard.details.from}
                // A failed label is the one state where the carrier's own fields
                // are what the operator needs first; a viewer sees none of them.
                open={labelState.stage === 'failed' && labelInput.role !== 'viewer'}
              >
                <shippingPlatform.shipmentDetailsSection
                  shipment={activeShipment}
                  connection={shippingConnection}
                />
              </ProviderDetails>
            ) : null
          }
          failedAtText={activeShipment?.failedAt ? format.dateTime(activeShipment.failedAt) : null}
          calloutBody={activeShipment === null && !formOpen ? noRouteMessage : null}
          trackAriaLabel={
            activeShipment === null
              ? undefined
              : getCarrierDisplayName(activeShipment.carrier) !== null
                ? interpolate(ordersCopy.shipmentTrackingLink.trackOn, {
                    carrier: getCarrierDisplayName(activeShipment.carrier) ?? '',
                  })
                : ordersCopy.shipmentTrackingLink.track
          }
          handedOverAt={activeShipment?.dispatchedAt ? format.dateTime(activeShipment.dispatchedAt) : null}
          deliveredAt={activeShipment?.deliveredAt ? format.dateTime(activeShipment.deliveredAt) : null}
          trackUrl={activeShipment === null ? null : buildCarrierTrackingUrl(activeShipment)}
          actions={
            <LabelCardActions
              state={labelState}
              shipment={activeShipment !== null && activeShipment.shippingMethod !== 'omp' ? activeShipment : null}
              canWrite={canWrite}
              paymentStatus={paymentStatus}
              routeUnavailable={!olCarrierRoute}
              onGenerateLabelClick={() => {
                captureDemoEvent('demo_label_form_opened', {
                  entry: activeShipment === null ? 'empty_state' : 'active_shipment_row',
                });
                setFormOpen(true);
              }}
              channelName={channelName}
              fixItNodes={{ switchOn: fixItNode, assignCarrier: fixItNode }}
            />
          }
        />
      )}

      {/* Deep-link that resolved to nothing actionable (#1905). */}
      {deepLinkNotice ? (
        <Alert tone="info" className="order-shipment-panel__deep-link-note">
          {deepLinkNotice}
        </Alert>
      ) : null}

      {/* When a shipment already exists but routing has no live OL carrier route
          (#1799), surface the reason inline so it's visible without hovering the
          disabled Generate-label button. The card's callout already carries this copy
          on the no-shipment path, so this only fires alongside an active shipment. */}
      {activeShipment && noRouteMessage ? (
        <Alert tone="info" className="order-shipment-panel__route-note">
          {noRouteMessage}
        </Alert>
      ) : null}

      {/* Inline expansion (NOT a modal) — see plan §3.3 "Modal vs inline". */}
      {formOpen ? (
        <GenerateLabelForm
          order={order}
          initialPaczkomatId={retryPointPrefill}
          onSuccess={() => setFormOpen(false)}
          onCancel={() => setFormOpen(false)}
        />
      ) : null}
    </section>
  );
}
