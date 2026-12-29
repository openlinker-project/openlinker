/**
 * Courier Pickup Types (#831)
 *
 * Carrier-neutral vocabulary for "zamów kuriera": one courier visit for a
 * batch of one carrier account's parcels.
 *
 * `failed` is OUR call that got no carrier answer (timeout, 5xx): in doubt,
 * never shown as a refusal. `refused` is the carrier's own "no".
 *
 * @module libs/core/src/shipping/domain/types
 */

export const CourierPickupStatusValues = [
  'draft',
  'requested',
  'confirmed',
  'refused',
  'cancelled',
  'failed',
  /** The operator says the courier never came: the parcels are free to book again. */
  'missed',
] as const;
export type CourierPickupStatus = (typeof CourierPickupStatusValues)[number];

export const COURIER_PICKUP_STATUS = {
  Draft: 'draft',
  Requested: 'requested',
  Confirmed: 'confirmed',
  Refused: 'refused',
  Cancelled: 'cancelled',
  Failed: 'failed',
  Missed: 'missed',
} as const satisfies Record<string, CourierPickupStatus>;

/** Statuses that hold the parcels: a second booking for them is refused. */
export const ActiveCourierPickupStatusValues = ['draft', 'requested', 'confirmed', 'failed'] as const;

/** A window the courier may come in. Carrier-local date and times. */
export interface PickupWindow {
  /** `YYYY-MM-DD` */
  date: string;
  /** `HH:mm` */
  from: string;
  /** `HH:mm` */
  to: string;
}

/** The windows for a day, and whether the day alone can be booked when there are none. */
export interface PickupWindowsAnswer {
  windows: PickupWindow[];
  dayOnly: boolean;
}

export interface PickupParcelSummary {
  parcelCount: number;
  /** Null when any parcel has no recorded weight. */
  totalWeightGrams: number | null;
  /** The heaviest single parcel; null when any parcel has no recorded weight. */
  maxParcelWeightGrams?: number | null;
}

export interface ListPickupWindowsInput {
  providerShipmentIds: readonly string[];
  parcels: PickupParcelSummary;
  /** `YYYY-MM-DD`; null = the carrier's earliest day. */
  readyDate: string | null;
}

export interface BookPickupInput extends ListPickupWindowsInput {
  /** Null on a carrier that picks the time itself (InPost). */
  window: PickupWindow | null;
  /**
   * The OpenLinker pickup id, stable across retries. An adapter whose carrier
   * dedupes on an id derived from it declares `bookingIsIdempotent`; only then
   * does OpenLinker send a booking with no answer again. Elsewhere the
   * reference is a label at the carrier (a comment, a note), not a guard.
   */
  reference: string;
  /**
   * A phone the courier calls and a note he reads, when the operator gave
   * them and the carrier takes them (`pickupContactFields`). Absent otherwise.
   */
  contact?: PickupContact;
}

export interface PickupContact {
  phone: string | null;
  note: string | null;
}

/** Which of `PickupContact` a carrier passes to its courier. */
export interface PickupContactFields {
  phone: boolean;
  note: boolean;
}

/** What the adapter needs to read the booking again. */
export interface PickupProviderRef {
  /** Allegro's async create-command id. */
  commandId: string | null;
  /** Allegro pickupId / InPost dispatch-order id. */
  pickupId: string | null;
}

export interface PickupBookingSnapshot {
  status: 'requested' | 'confirmed' | 'refused' | 'cancelled';
  ref: PickupProviderRef;
  /** The number the courier company uses, shown to the operator. */
  carrierPickupReference: string | null;
  /** What the carrier confirmed; null when it did not say. */
  window: PickupWindow | null;
  /** The carrier's text for an asynchronous refusal, or for the parcels it left out. */
  refusalReason: string | null;
  /**
   * Set when the carrier booked only some of the parcels (a `confirmed`
   * snapshot): the provider shipment ids it took. The rest are released and
   * marked as refused, so a courier is never shown as coming for them (#831).
   * Absent means every parcel was booked.
   */
  bookedProviderShipmentIds?: readonly string[];
  /** The carrier's code for the parcels it left out, when it gave one. */
  rejectionCode?: string | null;
}

/**
 * The most parcels OpenLinker sends in one booking. A platform-neutral bound on
 * the request, not a carrier rule: a carrier with a lower cap refuses in its
 * adapter. 100 is also Allegro's documented cap, the highest any carrier here takes.
 */
export const MAX_PICKUP_PARCELS = 100;

/** Delays (seconds) between status reads of a `requested` pickup; length = max attempts. */
export const COURIER_PICKUP_POLL_DELAYS_SECONDS = [60, 300, 900, 1800, 3600] as const;

/**
 * Where the courier comes (#831): the sender address the connection books
 * pickups at, as the carrier will read it. `street` is one line, house and flat
 * numbers included, because carriers do not agree on splitting it.
 */
export interface PickupAddress {
  name: string | null;
  street: string;
  postalCode: string;
  city: string;
  countryCode: string;
}
