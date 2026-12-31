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
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../mappings';
import { captureDemoEvent } from '../../demo';
import {
  buildCarrierTrackingUrl,
  getCarrierDisplayName,
  resolveShipmentCarrierName,
  LabelCard,
  pickActiveShipment,
  resolveLabelCardState,
  shippingFieldErrorsToList,
  useOrderShipmentsQuery,
  type Shipment,
} from '../../shipments';
import { usePermission } from '../../../shared/auth/use-permission';
import { Link } from 'react-router-dom';
import { formatDateTimeThisYear } from '../../../shared/format/format-date';
import { useActiveLocale } from '../../../shared/i18n/use-locale';
import { useSession } from '../../../shared/auth/use-session';
import {
  interpolate,
  useMessages,
} from '../../../shared/i18n';
import { PlatformChip } from '../../../shared/ui';
import { usePlatform, usePlatforms } from '../../../shared/plugins';
import { ProviderDetails } from '../../../shared/ui';
import { toCardRole } from '../../../shared/types/card-role.types';
import { Alert, Button, ErrorState, LoadingState, StatusBadge } from '@openlinker/ui';

import type { OrderRecord } from '../api/orders.types';
import { parseOrderSnapshot } from '../api/order-snapshot.schema';
import { hasLiveOlCarrierRoute } from '../lib/delivery-outcome';
import { LabelCardActions } from './label-card-actions';
import { toOrderLabelCardInput } from '../lib/to-label-card-input';
import { GenerateLabelForm } from './generate-label-form';
import { OrderLabelsList } from './order-labels-list';
import {
  PAYMENT_BLOCKS_DISPATCH,
  generateLabelBlockReason,
  resolveGenerateLabelBlock,
} from './shipment-action-buttons';
import { ShippingRouteAction } from './shipping-route-action';
import { describeApiError } from '../../../shared/api/describe-api-error';

const SHIPPING_CAPABILITY = 'ShippingProviderManager';

/** What the host's Change size dialog needs to mount itself on the label card. */
export interface OrderChangeSizeContext {
  readonly shipment: Shipment;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The replacement answered (replaced, or voided without a new label): close the dialog. */
  readonly onResolved: () => void;
}

interface OrderShipmentPanelProps {
  order: OrderRecord;
  /**
   * Mounts the Change size dialog. The panel owns when it is open; the page owns what it is (the dialog lives in the
   * bench feature, and `orders` does not import it). Absent, the label card offers no Change size.
   */
  renderChangeSize?: (context: OrderChangeSizeContext) => ReactNode;
  /**
   * Deep-link recovery target (#1826): when set, matches one of this order's
   * shipments, AND that shipment is currently retry-eligible (permission +
   * status + pre-waybill + payment + live route — see `retryBlock` below),
   * auto-opens the `<GenerateLabelForm>` dialog and offers that shipment's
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
  /**
   * Bumped by the page's header Generate label button (#4450): each new value opens the
   * form dialog, behind the same permission, route and payment gates as the panel's own button.
   */
  openFormSignal?: number;
}

export function OrderShipmentPanel({
  order,
  renderChangeSize,
  autoOpenForShipmentId,
  openFormSignal,
}: OrderShipmentPanelProps): ReactElement | null {
  const ordersCopy = useMessages('orders');
  const routeOrigin = ordersCopy.shippingRouteOrigin;
  const copy = ordersCopy.orderShipmentPanel;
  const connectionsQuery = useConnectionsQuery();
  const locale = useActiveLocale();
  const shortDateTime = (iso: string): string => formatDateTimeThisYear(iso, locale);
  const shipmentMessages = useMessages('shipments');
  const shipmentsQuery = useOrderShipmentsQuery(order.internalOrderId);
  const [formOpen, setFormOpen] = useState(false);
  const [pickupEditable, setPickupEditable] = useState(false);
  // #4467: the same dialog buys the order's first label or one more.
  const [additionalForm, setAdditionalForm] = useState(false);
  const [changeSizeOpen, setChangeSizeOpen] = useState(false);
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

  const handledOpenFormSignal = useRef(openFormSignal);
  useEffect(() => {
    if (openFormSignal === handledOpenFormSignal.current) return;
    handledOpenFormSignal.current = openFormSignal;
    if (canWrite && olCarrierRoute && !paymentBlocksDispatch) setFormOpen(true);
  }, [openFormSignal, canWrite, olCarrierRoute, paymentBlocksDispatch]);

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

  // Active-shipment resolution: in v1 there's at most one shipment per order.
  // Show the most recent non-terminal one when present, otherwise the most
  // recent terminal row (so operators can see the history). Resolved above the
  // early returns because the platform lookup below is a hook.
  const activeShipment = pickActiveShipment(shipmentsQuery.data?.items ?? null);
  // Inline note beside an already-booked shipment on a dead route (#1799): the
  // takeover reason, or the affirmative shop-fulfilled sentence.
  const rider = order.deliveryRider?.rider;
  const takeoverCarrier = order.deliveryRider?.candidateCarrier?.displayName ?? copy.takeover.carrierFallback;
  const shopConnectionName =
    order.deliveryResolution?.processorConnectionId != null
      ? ((connectionsQuery.data ?? []).find((c) => c.id === order.deliveryResolution?.processorConnectionId)?.name ??
        null)
      : null;
  const noRouteMessage = olCarrierRoute
    ? null
    : rider === 'not-connected'
      ? interpolate(copy.takeover.notConnected, { carrier: takeoverCarrier })
      : rider === 'disabled'
        ? interpolate(copy.takeover.disabled, { carrier: takeoverCarrier })
        : rider === 'unmapped'
          ? interpolate(copy.takeover.unmapped, { carrier: takeoverCarrier })
          : shopConnectionName
            ? interpolate(copy.shopFulfilled.named, { shop: shopConnectionName })
            : copy.shopFulfilled.generic;
  const shippingConnection = activeShipment
    ? (connectionsQuery.data ?? []).find((c) => c.id === activeShipment.connectionId)
    : undefined;
  const shippingPlatform = usePlatform(shippingConnection?.platformType ?? undefined);
  const shippingPlatformName = shippingPlatform?.shortLabel ?? shippingPlatform?.displayName;
  // Before a label exists the card still names who will ship it: the connection routing resolved to.
  const routedConnection =
    activeShipment === null && order.deliveryResolution?.processorConnectionId != null
      ? (connectionsQuery.data ?? []).find((c) => c.id === order.deliveryResolution?.processorConnectionId)
      : undefined;
  const labelConnection = shippingConnection ?? routedConnection;
  const platforms = usePlatforms();
  const sourceConnection = (connectionsQuery.data ?? []).find((c) => c.id === order.sourceConnectionId);
  const sourcePlatform = usePlatform(sourceConnection?.platformType ?? undefined);
  const sourcePlatformName = sourcePlatform?.shortLabel ?? sourcePlatform?.displayName;
  // A broker reaches many point networks (DPD Pickup, ORLEN, InPost), so its
  // point is never called a Paczkomat.
  const labelIsBroker = usePlatform(labelConnection?.platformType ?? undefined)?.isShippingBroker === true;
  const canWriteConnections = usePermission('connections:write');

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
    // A broker names the real carrier first (#4501); a pre-label route has no carrier yet.
    carrierName: resolveShipmentCarrierName({
      carrier: activeShipment?.carrier ?? null,
      connectionName: labelConnection?.name ?? null,
      broker: shippingPlatform?.isShippingBroker === true,
    }),
    role: toCardRole(session.user?.role),
    pickupPointId: parsedSnapshot.pickupPoint?.id ?? null,
  });

  // The two fix-it deep links the old empty states carried (#1776, #3958). The
  // label card decides WHICH action exists; these are what an admin's "Switch the
  // connection on" and "Assign a carrier" open.
  const fixItBase = activeShipment !== null || formOpen || dispatchedOutsideOl || olCarrierRoute;
  // "Switch the connection on" opens the carrier's own connection page: that is where it is switched on.
  const switchOnNode: ReactNode =
    fixItBase || !canWriteConnections || order.deliveryResolution?.processorConnectionId == null ? null : (
      <Link
        className="card-actions__btn card-actions__btn--primary"
        to={`/connections/${order.deliveryResolution.processorConnectionId}`}
      >
        {routeOrigin.switchOnAction}
      </Link>
    );
  const assignNode: ReactNode =
    fixItBase || !order.sourceConnectionId ? null : (
      <ShippingRouteAction
        sourceConnectionId={order.sourceConnectionId}
        methodLabel={order.sourceDeliveryMethodName ?? order.sourceDeliveryMethodId}
        methodId={order.sourceDeliveryMethodId}
        label={routeOrigin.assignAction}
        appearance="card-primary"
      />
    );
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
          // #4526 - a label waits for payment (#928); the card says so instead of "generate it here".
          calloutBody={
            paymentBlocksDispatch && activeShipment === null
              ? (sourcePlatformName ?? channelName)
                ? interpolate(copy.paymentBlocksLabel, { channel: sourcePlatformName ?? channelName ?? '' })
                : copy.paymentBlocksLabelNoChannel
              : undefined
          }
          carrierDetail={
            shippingPlatform?.isShippingBroker === true
              ? getCarrierDisplayName(activeShipment?.carrier ?? null)
              : null
          }
          connection={
            labelConnection === undefined ? (
              labelInput.carrierName === null ? null : (
                <PlatformChip platform={null} name={labelInput.carrierName} />
              )
            ) : (
              <ConnectionChip
                connectionId={labelConnection.id}
                name={labelConnection.name}
                channel={{
                  platformType: labelConnection.platformType,
                  label: resolvePlatformLabel(platforms, labelConnection.platformType),
                  shortLabel: resolvePlatformShortLabel(platforms, labelConnection.platformType),
                }}
              />
            )
          }
          orderStatus={order.displayStatus}
          parcelStatus={activeShipment?.displayStatus}
          failure={
            activeShipment === null
              ? null
              : {
                  carrierMessage: canWrite ? activeShipment.errorMessage : null,
                  providerCode: activeShipment.providerCode,
                  redacted: !canWrite && activeShipment.errorMessage !== null,
                  fieldErrors: canWrite
                    ? shippingFieldErrorsToList(activeShipment.providerFieldErrors, activeShipment.providerCode)
                    : null,
                }
          }
          addressText={addressText}
          pickupLabel={
            (activeShipment?.paczkomatId ?? parsedSnapshot.pickupPoint?.id ?? null) === null
              ? null
              : labelIsBroker ||
                  activeShipment?.shippingMethod === 'pickup' ||
                  (activeShipment === null && parsedSnapshot.pickupPoint?.pointType === 'pop')
                ? copy.fields.pickupPoint
                : copy.fields.paczkomat
          }
          pickupCaption={
            (activeShipment?.paczkomatId ?? parsedSnapshot.pickupPoint?.id ?? null) === null
              ? null
              : shippingPlatform?.pickupPointResolvesAsync === true
                ? interpolate(copy.fields.buyerSelectedVia, { provider: shippingPlatformName ?? '' })
                : // The point the order itself names is the buyer's own choice; the card's default words say so.
                  (activeShipment?.paczkomatId ?? parsedSnapshot.pickupPoint?.id) === parsedSnapshot.pickupPoint?.id
                  ? null
                  : copy.fields.operatorSelected
          }
          channelName={sourcePlatformName ?? sourceConnection?.name ?? null}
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
                  provider: shippingPlatformName ?? '',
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
          failedAtText={activeShipment?.failedAt ? shortDateTime(activeShipment.failedAt) : null}
          trackAriaLabel={
            activeShipment === null
              ? undefined
              : getCarrierDisplayName(activeShipment.carrier) !== null
                ? interpolate(ordersCopy.shipmentTrackingLink.trackOn, {
                    carrier: getCarrierDisplayName(activeShipment.carrier) ?? '',
                  })
                : ordersCopy.shipmentTrackingLink.track
          }
          cancelledAtText={activeShipment?.cancelledAt ? shortDateTime(activeShipment.cancelledAt) : null}
          handedOverAt={activeShipment?.dispatchedAt ? shortDateTime(activeShipment.dispatchedAt) : null}
          deliveredAt={activeShipment?.deliveredAt ? shortDateTime(activeShipment.deliveredAt) : null}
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
                setPickupEditable(false);
                setFormOpen(true);
              }}
              onChangePickupClick={() => {
                setPickupEditable(true);
                setFormOpen(true);
              }}
              channelName={channelName}
              channelTakesNoNotice={
                order.shippingNotice?.some(
                  (n) => n.connectionId === order.sourceConnectionId && n.state === 'unsupported',
                ) ?? false
              }
              onChangeSize={
                renderChangeSize !== undefined && activeShipment !== null && activeShipment.shippingMethod !== 'omp'
                  ? () => setChangeSizeOpen(true)
                  : undefined
              }
              fixItNodes={{ switchOn: switchOnNode, assignCarrier: assignNode }}
            />
          }
        />
      )}

      {shipmentsQuery.data ? (
        <OrderLabelsList
          shipments={shipmentsQuery.data.items}
          canAdd={canWrite && !paymentBlocksDispatch}
          onAdd={() => {
            setPickupEditable(false);
            setAdditionalForm(true);
            setFormOpen(true);
          }}
        />
      ) : null}

      {renderChangeSize !== undefined && activeShipment !== null
        ? renderChangeSize({
            shipment: activeShipment,
            open: changeSizeOpen,
            onOpenChange: setChangeSizeOpen,
            onResolved: () => setChangeSizeOpen(false),
          })
        : null}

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

      {/* A dialog, not an inline expansion (#4450); see plan §3.3 "Modal vs inline". */}
      {formOpen ? (
        <GenerateLabelForm
          order={order}
          initialPaczkomatId={
            // #4467: one more label goes to the point the order's label already uses.
            additionalForm ? (activeShipment?.paczkomatId ?? retryPointPrefill) : retryPointPrefill
          }
          // The carrier refused this very point (#4661): any way into the retry must let it change.
          pickupPointEditable={
            pickupEditable ||
            (activeShipment?.status === 'failed' && activeShipment.providerCode === 'target_point')
          }
          additional={
            additionalForm && shipmentsQuery.data ? { shipments: shipmentsQuery.data.items } : undefined
          }
          onSuccess={() => {
            setFormOpen(false);
            setPickupEditable(false);
            setAdditionalForm(false);
          }}
          onCancel={() => {
            setFormOpen(false);
            setPickupEditable(false);
            setAdditionalForm(false);
          }}
        />
      ) : null}
    </section>
  );
}
