/**
 * Bench label to label card input
 *
 * Maps what the bench's documents read says about the box's label, plus the
 * parcel's route, into the neutral shape `resolveLabelCardState` decides from.
 * `describeBenchLabelRoute` stays the route reading; this only translates it.
 *
 * @module apps/web/src/features/bench/lib
 */
import type { CardRole } from '../../../shared/types/card-role.types';
import { resolveShipmentCarrierName } from '../../shipments';
import type {
  LabelCardInput,
  LabelCardParcel,
  LabelCardRouteCase,
  LabelCardStatus,
} from '../../shipments';
import type { BenchLabel, BenchParcelRoute } from '../api/bench-parcel.types';
import { describeBenchLabelRoute, type BenchLabelRouteCase } from './bench-label-route';

function toStatus(state: string): LabelCardStatus {
  switch (state) {
    case 'ready':
      return 'generated';
    case 'pending':
      return 'pending';
    case 'unavailable':
      return 'failed';
    case 'none':
      return 'absent';
    case 'voided':
      // The in-doubt flavour travels in `voidState`, see `toBenchLabelCardInput`.
      return 'cancelled';
    default:
      // A state a newer API invented is not "no label": the card says it does
      // not know, which keeps a printable-looking label out of the packer's hands.
      return 'unrecognised';
  }
}

function routeNames(route: BenchLabelRouteCase): {
  readonly routeCase: LabelCardRouteCase;
  readonly carrierName: string | null;
  readonly methodLabel: string | null;
} {
  switch (route.kind) {
    case 'buys-label':
    case 'carrier-off':
      return { routeCase: route.kind, carrierName: route.carrierName, methodLabel: route.methodLabel };
    case 'shop-ships':
      return { routeCase: route.kind, carrierName: route.shopName, methodLabel: route.methodLabel };
    case 'no-carrier':
      return { routeCase: route.kind, carrierName: null, methodLabel: route.methodLabel };
    case 'unknown':
      return { routeCase: 'unknown', carrierName: null, methodLabel: null };
  }
}

export interface BenchLabelCardInputArgs {
  readonly label: BenchLabel;
  readonly route: BenchParcelRoute | null;
  readonly closed: boolean;
  readonly role: CardRole;
  readonly parcel?: LabelCardParcel | null;
  readonly pickupPoint?: string | null;
  /** The label's shipping connection is a broker (#4501): name the real carrier first. */
  readonly carrierBroker?: boolean;
}

export function toBenchLabelCardInput(args: BenchLabelCardInputArgs): LabelCardInput {
  const { label, route } = args;
  const names = routeNames(describeBenchLabelRoute(route));
  return {
    surface: 'bench',
    status: toStatus(label.state),
    trackingNumber: label.trackingNumber,
    carrierName:
      args.carrierBroker === true && label.carrier !== null
        ? resolveShipmentCarrierName({
            carrier: label.carrier,
            connectionName: names.carrierName,
            broker: true,
          })
        : (names.carrierName ?? label.carrier),
    methodLabel: names.methodLabel,
    pickupPoint: args.pickupPoint ?? null,
    routeCase: names.routeCase,
    fromRule: route?.fromRule ?? false,
    dispatchedOutsideOl: false,
    closed: args.closed,
    parcel: args.parcel ?? label.parcel ?? null,
    pendingPhase:
      label.phase === 'awaiting-purchase' || label.phase === 'purchasing' ? label.phase : null,
    voidOutcome:
      label.state === 'voided' ? (label.voidState === 'in-doubt' ? 'in-doubt' : 'confirmed') : 'none',
    role: args.role,
  };
}
