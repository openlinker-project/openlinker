/**
 * DPD Polska Courier Pickup Mapper (#831)
 *
 * Pure translation between the neutral courier-pickup vocabulary and the
 * DPDPackageObjServices SOAP shapes: availability ranges to `PickupWindow`s,
 * a booking to `dpdPickupCallParamsV3`, the reply to a snapshot or a typed
 * error, and the adapter-owned `pickupId` packing.
 *
 * What the XSD does not say and is taken from third-party integrations
 * (unconfirmed against the DPD demo host): `range` reads `HH:MM-HH:MM`;
 * `offset` is minutes, not days - a production reply looked like
 * `{offset:360, range:"09:00-17:00"}, {offset:180, range:"14:00-17:00"}` and
 * a 14:00-17:00 order placed after 14:00 was refused, so it is read as "order
 * at least `offset` minutes before the window ends". Ranges carry no day:
 * they apply to any pickup day.
 *
 * @module libs/integrations/dpd-polska/src/infrastructure/mappers
 */
import {
  ShippingProviderRejectionException,
  type BookPickupInput,
  type PickupBookingSnapshot,
  type PickupProviderRef,
  type PickupWindow,
} from '@openlinker/core/shipping';
import { DpdNetworkException } from '../../domain/exceptions/dpd-network.exception';
import type { DpdConnectionConfig } from '../../domain/types/dpd-config.types';
import type {
  DpdCourierAvailabilityReturn,
  DpdPickupCallParams,
  DpdPickupCallReturn,
  DpdSenderPlace,
} from '../../domain/types/dpd-pickup.types';

const DPD = 'dpd';
const DPD_TIMEZONE = 'Europe/Warsaw';
/** Statuses that say DPD could not answer, not that it said no. */
const DPD_TRANSIENT_STATUSES = new Set(['SERVICE_UNAVAILABLE', 'UNKNOWN_ERROR']);

/** `getCourierOrderAvailabilityV1` input: the courier comes to the sender address. */
export function toSenderPlace(config: DpdConnectionConfig): DpdSenderPlace {
  const zipCode = digits(config.senderAddress?.postalCode);
  if (!zipCode) throw missingSender(['postalCode']);
  return { countryCode: (config.senderAddress.countryCode || 'PL').toUpperCase(), zipCode };
}

/**
 * Windows for one day: `readyDate`, or the earliest day (today, else the next
 * weekday) when null. Today's windows whose order cut-off has passed are dropped.
 */
export function toPickupWindows(
  ret: DpdCourierAvailabilityReturn,
  readyDate: string | null,
  now: Date,
): PickupWindow[] {
  const status = ret.status ?? '';
  if (status === 'RANGE_NOT_FOUND') return [];
  if (status !== 'OK') throw statusError(status, [], 'list courier pickup hours');

  const ranges = (ret.ranges ?? []).flatMap((r) => {
    const offset = Number(r.offset);
    const lead = Number.isInteger(offset) && offset >= 0 && offset <= 1440 ? offset : 0;
    return parseRange(r.range ?? '').map((span) => ({ ...span, lead }));
  });
  const { date: today, minutes: nowMinutes } = warsawNow(now);
  const forDay = (date: string): PickupWindow[] => {
    const unique = new Map<string, PickupWindow>();
    for (const r of ranges) {
      if (date === today && nowMinutes >= r.to - r.lead) continue;
      const window = { date, from: hhmm(r.from), to: hhmm(r.to) };
      unique.set(`${window.from}-${window.to}`, window);
    }
    return [...unique.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  };

  if (readyDate) return readyDate < today ? [] : forDay(readyDate);
  const todays = forDay(today);
  return todays.length > 0 ? todays : forDay(nextWeekday(today));
}

/** `packagesPickupCallV4` INSERT for the chosen window at the sender address. */
export function buildPickupInsertParams(
  input: BookPickupInput,
  config: DpdConnectionConfig,
): DpdPickupCallParams {
  const window = input.window;
  if (!window) {
    throw new ShippingProviderRejectionException(
      DPD,
      'preflight.pickup-window-required',
      'DPD books a courier for one of its proposed windows; choose one first',
    );
  }
  const sender = config.senderAddress;
  const name = (sender?.company ?? sender?.name ?? '').trim();
  const fields = {
    name,
    address: sender?.address?.trim() ?? '',
    city: sender?.city?.trim() ?? '',
    postalCode: digits(sender?.postalCode),
    phone: sender?.phone?.trim() ?? '',
  };
  const missing = Object.entries(fields)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length > 0) throw missingSender(missing);
  if (input.parcels.totalWeightGrams === null || input.parcels.parcelCount < 1) {
    throw new ShippingProviderRejectionException(
      DPD,
      'preflight.missing-dimensions-or-weight',
      'DPD needs the parcel count and total weight to order a courier; a parcel in this batch has no weight',
    );
  }
  const weightKg = Math.round(input.parcels.totalWeightGrams) / 1000;
  // shortcut: DPD has no client reference or free-text field on a pickup order, so input.reference
  // is not sent and the adapter is not `bookingIsIdempotent`: core never resends a booking whose
  // answer was lost, the operator checks DPD's panel. Revisit if DPD adds a reference.
  return {
    operationType: 'INSERT',
    // shortcut: always DOMESTIC (sender in PL, own-contract courier); revisit for INTERNATIONAL/EXPRESS pickups.
    orderType: 'DOMESTIC',
    pickupCallSimplifiedDetails: {
      // DPD validates this against a stricter internal schema than its public XSD: it refuses the
      // order without the DOX/pallet counts, a max parcel weight and standardParcel (sandbox, 2026-12-15).
      // Keys follow the XSD sequence. OL knows only the batch total, which bounds the heaviest parcel.
      packagesParams: {
        dox: false,
        doxCount: 0,
        pallet: false,
        palletsCount: 0,
        // The heaviest parcel, not the batch: 34 parcels of 1 kg read as one of 34 kg,
        // over DPD's 31.5 kg parcel limit. The total stands in only when it is unknown.
        parcelMaxWeight:
          input.parcels.maxParcelWeightGrams != null
            ? Math.round(input.parcels.maxParcelWeightGrams) / 1000
            : weightKg,
        parcelsCount: input.parcels.parcelCount,
        parcelsWeight: weightKg,
        standardParcel: true,
      },
      // The courier calls the contact phone; the operator may give one for this pickup.
      pickupCustomer: {
        customerFullName: name,
        customerName: name,
        customerPhone: input.contact?.phone?.trim() || fields.phone,
      },
      // payerName is required by the same internal schema (PayerName or PayerCostCenter).
      pickupPayer: { payerName: name, payerNumber: config.payerFid },
      pickupSender: {
        senderAddress: fields.address,
        senderCity: fields.city,
        senderFullName: name,
        senderName: name,
        senderPhone: fields.phone,
        senderPostalCode: fields.postalCode,
      },
    },
    pickupDate: window.date,
    pickupTimeFrom: window.from,
    pickupTimeTo: window.to,
    waybillsReady: true,
  };
}

/** `packagesPickupCallV4` CANCEL for a booked order. */
export function buildPickupCancelParams(ref: PickupProviderRef): DpdPickupCallParams {
  const { orderNumber, checkSum } = unpackPickupId(ref);
  return { checkSum: checkSum ?? undefined, operationType: 'CANCEL', orderNumber };
}

/** DPD answers the booking synchronously: OK with an order number is a confirmed courier. */
export function toBookedSnapshot(ret: DpdPickupCallReturn, window: PickupWindow | null): PickupBookingSnapshot {
  const status = ret.statusInfo?.status ?? '';
  const orderNumber = realOrderNumber(ret.orderNumber);
  if (status === 'OK' && orderNumber) {
    return {
      status: 'confirmed',
      ref: { commandId: null, pickupId: packPickupId(orderNumber, ret.checkSum ?? null) },
      carrierPickupReference: orderNumber,
      window,
      refusalReason: null,
    };
  }
  // A number without OK, or OK without a number: the order may exist, so it is in doubt, not refused.
  if (orderNumber || status === 'OK') {
    throw new DpdNetworkException(
      `DPD courier order outcome unclear (status=${status || 'none'}, orderNumber=${orderNumber || 'none'})`,
    );
  }
  throw statusError(status, ret.statusInfo?.errorDetails ?? [], 'book a courier pickup');
}

export function assertPickupCancelled(ret: DpdPickupCallReturn): void {
  const status = ret.statusInfo?.status ?? '';
  if (status !== 'OK') throw statusError(status, ret.statusInfo?.errorDetails ?? [], 'cancel the courier pickup');
}

/** DPD has no pickup read: the confirmed booking is all there is, rebuilt from the stored ref. */
export function toStoredSnapshot(ref: PickupProviderRef): PickupBookingSnapshot {
  const { orderNumber } = unpackPickupId(ref);
  return { status: 'confirmed', ref, carrierPickupReference: orderNumber, window: null, refusalReason: null };
}

/**
 * The cancel needs DPD's `orderNumber` and `checkSum`; `PickupProviderRef` has
 * one free slot, so `pickupId` is the adapter-owned `{orderNumber}:{checkSum}`
 * (just `{orderNumber}` when DPD sent no checksum).
 */
export function packPickupId(orderNumber: string, checkSum: string | null): string {
  return checkSum ? `${orderNumber}:${checkSum}` : orderNumber;
}

export function unpackPickupId(ref: PickupProviderRef): { orderNumber: string; checkSum: string | null } {
  const raw = ref.pickupId?.trim() ?? '';
  const match = /^([^:\s]+)(?::(-?\d+))?$/.exec(raw);
  if (!match) {
    throw new ShippingProviderRejectionException(
      DPD,
      'preflight.missing-pickup-id',
      'This courier pickup has no readable DPD order number',
    );
  }
  return { orderNumber: match[1], checkSum: match[2] ?? null };
}

function statusError(
  status: string,
  details: readonly { code?: string; description?: string; fields?: string }[],
  action: string,
): Error {
  const reasons = details
    .map((d) => [d.code, d.description].filter(Boolean).join(': ') + (d.fields ? ` (${d.fields})` : ''))
    .filter(Boolean);
  const message = `DPD could not ${action}: ${status || 'no status'}${reasons.length ? ` - ${reasons.join('; ')}` : ''}`;
  if (DPD_TRANSIENT_STATUSES.has(status)) return new DpdNetworkException(message);
  return new ShippingProviderRejectionException(
    DPD,
    details.find((d) => d.code)?.code ?? (status || 'pickup.refused'),
    message,
    { status, errorDetails: details },
  );
}

function missingSender(fields: readonly string[]): ShippingProviderRejectionException {
  return new ShippingProviderRejectionException(
    DPD,
    'preflight.missing-sender-address',
    `The DPD connection sender address (config.senderAddress) is incomplete, missing: ${fields.join(', ')}; ` +
      'the courier is ordered to that address',
  );
}

function digits(value: string | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

/** All-zero means DPD filled the field without assigning an order. */
function realOrderNumber(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  return /^0*$/.test(trimmed) ? '' : trimmed;
}

/** Every `HH:MM[:SS]-HH:MM[:SS]` pair in the text, as minutes since midnight. */
function parseRange(text: string): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  const re = /(\d{1,2}):(\d{2})(?::\d{2})?\s*[-–—]\s*(\d{1,2}):(\d{2})(?::\d{2})?/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const [h1, m1, h2, m2] = [m[1], m[2], m[3], m[4]].map(Number);
    if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59) continue;
    const from = h1 * 60 + m1;
    const to = h2 * 60 + m2;
    if (from < to) out.push({ from, to });
  }
  return out;
}

function hhmm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function warsawNow(now: Date): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: DPD_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

function nextWeekday(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  do d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}
