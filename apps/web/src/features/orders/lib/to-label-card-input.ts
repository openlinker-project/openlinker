/**
 * Order shipments to label card input
 *
 * Maps an order's shipments and its delivery routing into the neutral shape
 * `resolveLabelCardState` decides from, so the order page names the label in
 * the same state the bench does. The active shipment is chosen with the shared
 * `pickActiveShipment` rule, never a second one.
 *
 * @module apps/web/src/features/orders/lib
 */
import type { CardRole } from '../../../shared/types/card-role.types';
import {
  type Shipment,
  pickActiveShipment,
  type LabelCardInput,
  type LabelCardRouteCase,
  type LabelCardStatus,
} from '../../shipments';
import type { OrderRecord } from '../api/orders.types';
import { hasLiveOlCarrierRoute } from './delivery-outcome';

type OrderRouting = Pick<
  OrderRecord,
  'deliveryResolution' | 'deliveryRider' | 'fulfillmentState' | 'sourceDeliveryMethodName'
>;

function toStatus(shipment: Shipment): LabelCardStatus {
  switch (shipment.status) {
    case 'draft':
      return 'draft';
    case 'generated':
      return 'generated';
    case 'dispatched':
      return 'dispatched';
    case 'in-transit':
      return 'in-transit';
    case 'delivered':
      return 'delivered';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'unrecognised';
  }
}

function toRouteCase(order: OrderRouting): LabelCardRouteCase {
  if (hasLiveOlCarrierRoute(order.deliveryResolution)) return 'buys-label';
  const rider = order.deliveryRider?.rider;
  const resolution = order.deliveryResolution;
  if (rider === 'disabled') return 'carrier-off';
  if (
    resolution !== undefined &&
    resolution.processorKind !== 'omp_fulfilled' &&
    resolution.processorAvailable === false
  ) {
    return 'carrier-off';
  }
  if (rider === 'unmapped' || rider === 'not-connected') return 'no-carrier';
  if (resolution === undefined) return 'unknown';
  return resolution.source === 'rule' ? 'shop-ships' : 'no-carrier';
}

function routedParcel(
  profile: NonNullable<OrderRecord['deliveryResolution']>['parcelProfile'],
): LabelCardInput['parcel'] {
  if (profile == null) return null;
  return {
    template: profile.parcelTemplate,
    lengthMm: profile.lengthMm,
    widthMm: profile.widthMm,
    heightMm: profile.heightMm,
    weightGrams: profile.defaultWeightGrams,
  };
}

export interface OrderLabelCardInputArgs {
  /** Most-recent-first, as the shipments API returns them. */
  readonly shipments: readonly Shipment[] | null;
  readonly order: OrderRouting;
  /** The carrier connection's operator-given name, when known. */
  readonly carrierName: string | null;
  readonly role: CardRole;
  /**
   * The pickup point the buyer chose, from the order snapshot. Before a label exists the
   * card still says where the parcel is going, so the shipment's own point is not the only source.
   */
  readonly pickupPointId?: string | null;
}

export function toOrderLabelCardInput(args: OrderLabelCardInputArgs): LabelCardInput {
  const { order } = args;
  const active = pickActiveShipment(args.shipments);
  // A destination-fulfilled (OMP) shipment is a projection of the channel's own
  // number, not a label OpenLinker bought, so it reads as "sent outside".
  const projection = active !== null && active.shippingMethod === 'omp';
  const dispatchedOutsideOl =
    projection ||
    (active === null &&
      (order.fulfillmentState === 'dispatched' || order.fulfillmentState === 'delivered'));
  const real = active !== null && !projection ? active : null;
  const voidInDoubt = real?.voidInDoubtAt != null;

  return {
    surface: 'order',
    status: real === null ? 'absent' : toStatus(real),
    trackingNumber: active?.trackingNumber ?? null,
    carrierName: args.carrierName,
    methodLabel: order.sourceDeliveryMethodName ?? null,
    pickupPoint: real?.paczkomatId ?? args.pickupPointId ?? null,
    routeCase: toRouteCase(order),
    fromRule: order.deliveryResolution?.source === 'rule',
    dispatchedOutsideOl,
    closed: true,
    // With no label bought yet the routing rule's default parcel is the size the label will carry.
    parcel: real?.parcel ?? routedParcel(order.deliveryResolution?.parcelProfile),
    voidOutcome: voidInDoubt ? 'in-doubt' : 'none',
    role: args.role,
  };
}
