/**
 * DHL Parcel Polska Tracking Mapper
 *
 * Folds a `getTrackAndTraceInfo` event list into a neutral `TrackingSnapshot`.
 * Pure apart from one warning log for unknown codes.
 *
 * DHL publishes the event SHAPE (status, description, zone-less Warsaw
 * timestamp, terminal) but no list of status codes: the only documented code
 * is `CN` ("Shipment arrived at DHL depot"), and the sandbox never returns
 * events. Every other entry below comes from public DHL Parcel Polska
 * integrations, not from a DHL source, and must be confirmed (or extended)
 * from production traffic. Anything unmapped becomes `in-transit` and is
 * logged once per call, never thrown, so a new code degrades to "still
 * moving" rather than breaking the status poll.
 *
 * Folding rules (same as the DPD mapper): the latest terminal event wins
 * over a later non-terminal one; otherwise the latest event decides.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/mappers
 */
import {
  TerminalShipmentStatusValues,
  type ShipmentStatus,
  type TrackingSnapshot,
} from '@openlinker/core/shipping';
import { Logger } from '@openlinker/shared/logging';
import type { DhlTrackEvent, DhlTrackResult } from '../../domain/types/dhl-soap.types';
import { parseWarsawTimestamp } from '../time/warsaw-time';

const logger = new Logger('DhlTrackingMapper');

/** DHL Parcel Polska delivers its own parcels, so the carrier-of-record is always DHL. */
const DHL_CARRIER = 'dhl';

/** DHL status code -> OL status. Unknown codes fall back to `in-transit`. */
export const DHL_TRACKING_STATUS_MAP: Readonly<Record<string, ShipmentStatus>> = {
  // Shipment data registered electronically, parcel not yet collected.
  EDWP: 'generated',
  // Collected from the sender.
  DWP: 'dispatched',
  // Moving through the network.
  CN: 'in-transit',
  SORT: 'in-transit',
  LP: 'in-transit',
  KGN: 'in-transit',
  // Delivery attempt failed / waiting for the recipient: still in DHL's hands.
  AWI: 'in-transit',
  // Delivered to the recipient (door or service point).
  DOR: 'delivered',
  // Returned to the sender.
  ZWN: 'failed',
};

const TERMINAL = new Set<ShipmentStatus>(TerminalShipmentStatusValues);

interface Classified {
  status: ShipmentStatus;
  code: string;
  instant?: number;
}

function eventsOf(result: DhlTrackResult | undefined): DhlTrackEvent[] {
  const events = result?.events;
  return events && typeof events === 'object' ? events.item ?? [] : [];
}

export function toTrackingSnapshot(result: DhlTrackResult | undefined): TrackingSnapshot {
  const unknown = new Set<string>();
  const classified: Classified[] = eventsOf(result)
    .filter((event) => typeof event.status === 'string' && event.status !== '')
    .map((event) => {
      const code = (event.status as string).toUpperCase();
      const mapped = DHL_TRACKING_STATUS_MAP[code];
      if (!mapped) {
        unknown.add(code);
      }
      return { status: mapped ?? 'in-transit', code, instant: parseWarsawTimestamp(event.timestamp)?.getTime() };
    });

  if (unknown.size > 0) {
    logger.warn(`DHL tracking: unknown status code(s) [${[...unknown].join(', ')}] - treated as in-transit`);
  }
  if (classified.length === 0) {
    // No events yet: the label exists, nothing has moved (also the sandbox's permanent state).
    return { status: 'generated', carrier: DHL_CARRIER };
  }

  // Stable chronological order; events without a parsable time keep their position at the start.
  const ordered = classified
    .map((c, index) => ({ c, index }))
    .sort((a, b) => (a.c.instant ?? -Infinity) - (b.c.instant ?? -Infinity) || a.index - b.index)
    .map((x) => x.c);

  const terminal = ordered.filter((c) => TERMINAL.has(c.status));
  const selected = terminal.length > 0 ? terminal[terminal.length - 1] : ordered[ordered.length - 1];
  const dispatched = ordered.find((c) => c.status === 'dispatched');

  const snapshot: TrackingSnapshot = {
    status: selected.status,
    providerStatus: selected.code,
    carrier: DHL_CARRIER,
  };
  if (selected.status === 'delivered' && selected.instant !== undefined) {
    snapshot.deliveredAt = new Date(selected.instant);
  }
  if (dispatched?.instant !== undefined) {
    snapshot.dispatchedAt = new Date(dispatched.instant);
  }
  return snapshot;
}
