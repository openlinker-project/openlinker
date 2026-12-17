/**
 * Furgonetka Shipping Mapper
 *
 * Pure translation between OpenLinker's neutral shipping contract and the
 * Furgonetka REST shapes. No I/O. The adapter owns the call order; everything
 * here is a function of its inputs so it can be pinned with the recorded
 * sandbox fixtures.
 *
 * Wire facts this file encodes (sandbox, 2026-12-06/07):
 *   - `user_reference_number` is capped at 36 characters, so the shipment's
 *     32-hex tail is sent instead of the 44-character `ol_shipment_*` id;
 *   - dimensions are centimetres and weight kilograms (OL carries mm and g);
 *     decimals are accepted;
 *   - `parcels[].value` is optional for every carrier tried, so it is sent
 *     only when the caller declared one - inventing a value would buy
 *     insurance nobody asked for;
 *   - ORLEN Paczka only delivers to points (courier is refused with
 *     `/receiver/point isEmpty`); the other point networks deliver both ways.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/mappers
 */
import { createHash } from 'node:crypto';
import {
  PICKUP_POINT_STATUS,
  PICKUP_POINT_TYPE,
  ShippingProviderRejectionException,
  type FindPickupPointsQuery,
  type GenerateLabelCommand,
  type GenerateLabelResult,
  type PickupBookingSnapshot,
  type PickupPoint,
  type PickupPointOpeningHours,
  type PickupWindow,
  type ShipmentAddress,
  type ShipmentRecipient,
  type ShipmentStatus,
  type ShippingMethod,
  type ShippingServiceOption,
  type TrackingException,
  type TrackingSnapshot,
} from '@openlinker/core/shipping';

import { FURGONETKA_PLATFORM_TYPE } from '../../furgonetka.constants';
import { FurgonetkaApiException } from '../../domain/exceptions/furgonetka-api.exception';
import { describeFurgonetkaErrors } from '../../domain/policies/furgonetka-error-body.policy';
import type { FurgonetkaConnectionConfig, FurgonetkaSenderAddress } from '../../domain/types/furgonetka-config.types';
import type {
  FurgonetkaAccountService,
  FurgonetkaCodRequest,
  FurgonetkaCommand,
  FurgonetkaCreatePackageRequest,
  FurgonetkaPackage,
  FurgonetkaPartyRequest,
  FurgonetkaPickupCommand,
  FurgonetkaPickupDateProposalsResponse,
  FurgonetkaPoint,
  FurgonetkaPointsMapRequest,
  FurgonetkaTrackingEvent,
} from '../../domain/types/furgonetka-shipping.types';

const PROVIDER = FURGONETKA_PLATFORM_TYPE;
const SHIPMENT_ID_PREFIX = 'ol_shipment_';
const MAX_REFERENCE_LENGTH = 36;
/** Furgonetka requires a parcel description of at least 2 characters; OL carries none. */
const DEFAULT_PARCEL_DESCRIPTION = 'Paczka';
const LABEL_REF_PREFIX = 'furgonetka:label:';
const POINT_SEARCH_RADIUS_KM = 5;
const DEFAULT_POINT_LIMIT = 20;

/** Furgonetka `service` code -> canonical `KnownCarrier`; unlisted codes pass through raw. */
const CANONICAL_CARRIER: Readonly<Record<string, string>> = {
  dpd: 'dpd',
  inpost: 'inpost',
  ups: 'ups',
  dhl: 'dhl',
  poczta: 'poczta-polska',
  gls: 'gls',
  orlen: 'orlen',
  fedex: 'fedex',
  ambroexpress: 'ambro-express',
  meest: 'meest',
  novapost: 'novapost',
};

/** Account products that are not carrier services (letters, a freight exchange). */
const NON_SHIPPING_SERVICES: ReadonlySet<string> = new Set(['postivo', 'furgonetka_gielda']);

/**
 * Which methods a carrier service can fulfil. The account's service
 * `configuration` says nothing about points, so this is measured: each code
 * below answered `POST /points/map` with points, and ORLEN refused a courier
 * receiver. Anything unlisted is courier only.
 */
const SERVICE_METHODS: Readonly<Record<string, readonly ShippingMethod[]>> = {
  orlen: ['pickup'],
  inpost: ['kurier', 'pickup'],
  poczta: ['kurier', 'pickup'],
  dpd: ['kurier', 'pickup'],
  gls: ['kurier', 'pickup'],
  ups: ['kurier', 'pickup'],
  dhl: ['kurier', 'pickup'],
  fedex: ['kurier', 'pickup'],
};

const TRACKING_STATE_TO_STATUS: Readonly<Record<string, ShipmentStatus>> = {
  ordered: 'generated',
  // The courier failed to collect: the parcel is still with the sender, and
  // calling it dispatched would tell the marketplace it shipped.
  'collect-problem': 'generated',
  collected: 'dispatched',
  transit: 'in-transit',
  delivery: 'in-transit',
  'delivery-problem': 'in-transit',
  delivered: 'delivered',
  returned: 'failed',
  canceled: 'cancelled',
};

/** Tracking states that mean something went wrong beyond what the status says (#4517). */
const TRACKING_STATE_TO_EXCEPTION: Readonly<Record<string, TrackingException>> = {
  'delivery-problem': 'delivery-problem',
  returned: 'returned',
};

const DAY_KEYS = [
  ['monday', 'mo'],
  ['tuesday', 'tu'],
  ['wednesday', 'we'],
  ['thursday', 'th'],
  ['friday', 'fr'],
  ['saturday', 'sa'],
  ['sunday', 'su'],
] as const;

function reject(code: string, message: string, details?: Record<string, unknown>): ShippingProviderRejectionException {
  return new ShippingProviderRejectionException(PROVIDER, code, message, details);
}

/** The Furgonetka reference for an OL shipment: the id without its prefix, at most 36 characters. */
export function toShipmentReference(shipmentId: string): string {
  const tail = shipmentId.startsWith(SHIPMENT_ID_PREFIX) ? shipmentId.slice(SHIPMENT_ID_PREFIX.length) : shipmentId;
  return tail.slice(-MAX_REFERENCE_LENGTH);
}

/**
 * A UUID-shaped command id that is the same on every retry for the same seed,
 * so a retried PUT answers `commandExists` and resumes the first command
 * instead of paying twice. Same shape as Allegro's `deriveCommandId`.
 */
export function deriveFurgonetkaCommandUuid(seed: string): string {
  const chars = createHash('sha1').update(seed).digest('hex').slice(0, 32).split('');
  chars[12] = '5';
  chars[16] = ((parseInt(chars[16], 16) & 0x3) | 0x8).toString(16);
  const s = chars.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

export function canonicalFurgonetkaCarrier(serviceCode: string): string {
  return CANONICAL_CARRIER[serviceCode] ?? serviceCode;
}

export function furgonetkaServiceMethods(serviceCode: string): readonly ShippingMethod[] {
  return SERVICE_METHODS[serviceCode] ?? ['kurier'];
}

export function isShippingService(service: FurgonetkaAccountService): boolean {
  return !NON_SHIPPING_SERVICES.has(service.service);
}

export function toShippingServiceOption(service: FurgonetkaAccountService): ShippingServiceOption {
  return {
    id: String(service.id),
    name: service.name ?? service.service,
    carrier: canonicalFurgonetkaCarrier(service.service),
    methods: [...furgonetkaServiceMethods(service.service)],
  };
}

/** A service named by its id (catalog, routing rule) or by its code (a hand-set default). */
export function findAccountService(
  services: readonly FurgonetkaAccountService[],
  wanted: string,
): FurgonetkaAccountService | undefined {
  return services.find((s) => String(s.id) === wanted) ?? services.find((s) => s.service === wanted);
}

/**
 * The receiver street as Furgonetka wants it: one line. OL may already carry
 * the number inside `street` (auto-dispatch passes the shop's address line in
 * both fields), so the building number is appended only when it is not there.
 */
export function toReceiverStreet(address: ShipmentAddress): string {
  const street = address.street.trim();
  const building = address.buildingNumber.trim();
  if (building.length === 0) {
    return street;
  }
  const escaped = building.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|\\s)${escaped}(\\s|/|$)`).test(street) ? street : `${street} ${building}`;
}

function recipientName(recipient: ShipmentRecipient): string {
  const composed = [recipient.firstName, recipient.lastName].filter((part) => part && part.trim()).join(' ');
  return recipient.name?.trim() || composed;
}

/**
 * Furgonetka takes a receiver `name` of letters only (spaces, hyphens, dots
 * and apostrophes allowed) and at least 6 characters, and refuses anything
 * else with `notAlpha` / `notSizeMin`; `company` has no such rule, and `name`
 * is required only when `company` is empty. A name that fails ("Sklep 24",
 * "Jo Ko") is therefore sent as the company, so the label still carries it
 * as written. Rules read off the sandbox `/packages/validate`, 2026-12-15.
 */
const FURGONETKA_PERSON_NAME = /^[\p{L}][\p{L} .'’-]*$/u;
const FURGONETKA_PERSON_NAME_MIN = 6;

export function toReceiverIdentity(name: string): { name: string } | { company: string } {
  return FURGONETKA_PERSON_NAME.test(name) && name.length >= FURGONETKA_PERSON_NAME_MIN
    ? { name }
    : { company: name };
}

function toPickupParty(sender: FurgonetkaSenderAddress): FurgonetkaPartyRequest {
  return {
    name: sender.name ?? sender.company ?? '',
    ...(sender.company ? { company: sender.company } : {}),
    street: sender.street,
    postcode: sender.postcode,
    city: sender.city,
    country_code: sender.countryCode,
    email: sender.email,
    phone: sender.phone,
  };
}

function plnAmount(amount: { amount: string; currency: string }, what: string, code: string): number {
  if (amount.currency.toUpperCase() !== 'PLN') {
    throw reject(code, `Furgonetka takes ${what} in PLN only, got ${amount.currency}`);
  }
  const value = Number(amount.amount);
  if (!Number.isFinite(value) || value <= 0) {
    throw reject(code, `${what} must be a positive amount, got '${amount.amount}'`);
  }
  return value;
}

/** `POST /packages` body for one parcel. Throws a `preflight.*` rejection for input Furgonetka would refuse. */
export function buildCreatePackageRequest(
  cmd: GenerateLabelCommand,
  config: FurgonetkaConnectionConfig,
  serviceId: number,
): FurgonetkaCreatePackageRequest {
  const sender = config.senderAddress;
  if (!sender) {
    throw reject(
      'preflight.missing-sender-address',
      'Set the sender address on the Furgonetka connection before buying labels',
    );
  }
  if (!cmd.recipient) {
    throw reject('preflight.missing-recipient', 'recipient is required to generate a label');
  }
  const dimensions = cmd.parcel?.dimensions;
  if (!dimensions) {
    throw reject(
      'preflight.missing-parcel-dimensions',
      'Furgonetka needs the parcel length, width and height for every carrier',
    );
  }

  const address = cmd.recipient.address;
  const isPickup = cmd.shippingMethod === 'pickup';
  if (isPickup && !cmd.paczkomatId) {
    throw reject('preflight.missing-paczkomat-id', 'A pickup-point shipment needs the point code');
  }
  if (!isPickup && !address) {
    throw reject('preflight.missing-recipient-address', 'A courier shipment needs the recipient address');
  }

  const receiver: FurgonetkaPartyRequest = {
    ...toReceiverIdentity(recipientName(cmd.recipient)),
    email: cmd.recipient.email,
    phone: cmd.recipient.phone,
    ...(address
      ? {
          street: toReceiverStreet(address),
          postcode: address.postCode,
          city: address.city,
          country_code: address.countryCode,
        }
      : {}),
    // Sent exactly as given: point codes are case-sensitive and per network.
    ...(isPickup ? { point: cmd.paczkomatId } : {}),
  };

  const weightGrams = cmd.parcel.weightGrams;
  // The value the operator entered, otherwise the order value. The order value
  // is a default, so one Furgonetka cannot insure (not PLN) is dropped rather
  // than refusing a label nobody asked to insure.
  const value = cmd.insuredValue
    ? plnAmount(cmd.insuredValue, 'the declared value', 'preflight.unsupported-insured-value')
    : cmd.orderValue && cmd.orderValue.currency === 'PLN' && Number(cmd.orderValue.amount) > 0
      ? Number(cmd.orderValue.amount)
      : undefined;

  let cod: FurgonetkaCodRequest | undefined;
  if (cmd.cod) {
    const amount = plnAmount(cmd.cod, 'cash on delivery', 'preflight.unsupported-cod');
    if (!config.codIban) {
      throw reject(
        'preflight.missing-cod-iban',
        'Set the bank account for cash on delivery on the Furgonetka connection before sending COD parcels',
      );
    }
    cod = { amount, express: false, iban: config.codIban, name: sender.company ?? sender.name ?? '' };
  }
  // Furgonetka refuses COD above the declared value ("Kwota pobrania nie może
  // być wyższa niż wartość ubezpieczenia", InPost, sandbox 2026-12-07), so a
  // COD parcel is declared at no less than its COD amount.
  const declaredValue = cod && (value === undefined || value < cod.amount) ? cod.amount : value;

  return {
    service_id: serviceId,
    type: 'package',
    pickup: toPickupParty(sender),
    receiver,
    parcels: [
      {
        width: dimensions.width / 10,
        depth: dimensions.length / 10,
        height: dimensions.height / 10,
        ...(weightGrams && weightGrams > 0 ? { weight: weightGrams / 1000 } : {}),
        ...(declaredValue !== undefined ? { value: declaredValue } : {}),
        description: DEFAULT_PARCEL_DESCRIPTION,
      },
    ],
    user_reference_number: toShipmentReference(cmd.shipmentId),
    ...(cod ? { additional_services: { cod } } : {}),
  };
}

/**
 * A Furgonetka 4xx as the neutral rejection (`api.http-NNN`, or `target_point`
 * when the receiver point is what was refused). Anything else is returned
 * unchanged so the retry classifier still sees the original exception.
 */
export function toFurgonetkaRejection(error: unknown): unknown {
  if (!(error instanceof FurgonetkaApiException) || error.statusCode >= 500) {
    return error;
  }
  const pointRefused = error.errors.some((e) => e.path === '/receiver/point');
  return reject(
    pointRefused ? 'target_point' : `api.http-${error.statusCode}`,
    describeFurgonetkaErrors(error.errors) || error.message,
    { errors: error.errors.map((e) => ({ path: e.path, code: e.code, message: e.message })) },
  );
}

/** A command that ended without doing its job, as a rejection with Furgonetka's own messages. */
export function toCommandRejection(command: FurgonetkaCommand, action: string): ShippingProviderRejectionException {
  const errors = (command.errors ?? []).map((e) => ({ path: e.path ?? '', message: e.message ?? '', code: e.code ?? '' }));
  const messages = errors.map((e) => e.message).filter((m) => m.length > 0);
  const details = { status: command.status, errors };
  // The balance refusal carries no code; the wording is the only signal.
  if (messages.some((m) => /saldo/i.test(m))) {
    return reject(
      'command.insufficient-balance',
      `The Furgonetka account balance is too low to pay for this label. Top it up in the Furgonetka panel. (${messages.join('; ')})`,
      details,
    );
  }
  return reject(
    `command.${command.status}`,
    `Furgonetka could not ${action}: ${messages.join('; ') || `command ended '${command.status}'`}`,
    details,
  );
}

export function packageWaybill(pkg: FurgonetkaPackage): string | null {
  const waybill = pkg.parcels?.[0]?.package_no;
  return typeof waybill === 'string' && waybill.length > 0 ? waybill : null;
}

export function toGenerateLabelResult(pkg: FurgonetkaPackage): GenerateLabelResult {
  const id = String(pkg.package_id);
  return {
    providerShipmentId: id,
    trackingNumber: packageWaybill(pkg),
    labelPdfRef: `${LABEL_REF_PREFIX}${id}`,
    ...(pkg.service ? { carrier: canonicalFurgonetkaCarrier(pkg.service), serviceCode: pkg.service } : {}),
  };
}

/** OL status for a Furgonetka tracking state; null for a state this mapping does not know. */
export function mapFurgonetkaTrackingState(state: string): ShipmentStatus | null {
  return TRACKING_STATE_TO_STATUS[state] ?? null;
}

function eventTime(events: readonly FurgonetkaTrackingEvent[], state: string, pick: 'first' | 'last'): Date | undefined {
  // Events come newest first, so the earliest occurrence is the last match.
  const matches = events.filter((e) => e.state === state && e.datetime);
  const event = pick === 'first' ? matches[matches.length - 1] : matches[0];
  const time = event?.datetime ? new Date(event.datetime) : undefined;
  return time && !Number.isNaN(time.getTime()) ? time : undefined;
}

/**
 * Tracking snapshot from the package and its tracking history. The package's
 * own `state` stays `ordered` after delivery, so the newest tracking event
 * decides - except a cancelled package, which may carry no `canceled` event.
 */
export function toTrackingSnapshot(
  pkg: FurgonetkaPackage,
  events: readonly FurgonetkaTrackingEvent[],
): TrackingSnapshot {
  const newest = events[0];
  let status: ShipmentStatus;
  if (pkg.state === 'cancelled') {
    status = 'cancelled';
  } else if (!newest) {
    status = 'generated';
  } else {
    status = mapFurgonetkaTrackingState(newest.state) ?? 'in-transit';
  }
  const waybill = packageWaybill(pkg);
  const dispatchedAt = eventTime(events, 'collected', 'first');
  const deliveredAt = status === 'delivered' ? eventTime(events, 'delivered', 'last') : undefined;
  const exception = newest && status !== 'cancelled' ? TRACKING_STATE_TO_EXCEPTION[newest.state] : undefined;
  return {
    status,
    providerStatus: newest?.state ?? pkg.state,
    ...(pkg.service ? { carrier: canonicalFurgonetkaCarrier(pkg.service) } : {}),
    ...(waybill ? { trackingNumber: waybill } : {}),
    ...(dispatchedAt ? { dispatchedAt } : {}),
    ...(deliveredAt ? { deliveredAt } : {}),
    ...(exception ? { exception } : {}),
  };
}

/** `POST /points/map` body, or null when the query gives nothing to search by. */
export function buildPointsMapRequest(
  query: FindPickupPointsQuery,
  serviceCode: string | null,
): FurgonetkaPointsMapRequest | null {
  const phrase = [query.searchText, query.postalCode, query.city]
    .map((part) => part?.trim())
    .filter((part): part is string => !!part)
    .join(', ');
  if (phrase.length === 0) {
    return null;
  }
  return {
    location: { search_phrase: phrase, points_max_distance: POINT_SEARCH_RADIUS_KM },
    filters: {
      ...(serviceCode ? { services: [serviceCode] } : {}),
      country_codes: ['PL'],
      limit: query.limit ?? DEFAULT_POINT_LIMIT,
    },
  };
}

function toOpeningHours(hours: FurgonetkaPoint['opening_hours']): PickupPointOpeningHours | undefined {
  if (!hours) {
    return undefined;
  }
  const entries = DAY_KEYS.map(([furgonetkaDay, day]) => {
    const slot = hours[furgonetkaDay];
    const intervals = slot?.start_hour && slot.end_hour ? [{ open: slot.start_hour, close: slot.end_hour }] : null;
    return [day, { intervals }] as const;
  });
  return Object.fromEntries(entries) as PickupPointOpeningHours;
}

export function toPickupPoint(point: FurgonetkaPoint): PickupPoint {
  const address = point.address ?? {};
  const street = [address.street, address.house_number].filter((part) => part && part.trim()).join(' ');
  const isMachine = point.service_type === 'parcel_machine' || point.type === 'PACZKOMAT';
  const openingHours = toOpeningHours(point.opening_hours);
  const type = [point.type, point.service_type].filter((t): t is string => !!t);
  return {
    providerId: point.code,
    name: point.name ?? point.code,
    address: {
      line1: street,
      city: address.city ?? '',
      postalCode: address.postcode ?? '',
      country: address.country_code ?? 'PL',
    },
    status: point.active === false ? PICKUP_POINT_STATUS.TemporarilyUnavailable : PICKUP_POINT_STATUS.Active,
    ...(point.coordinates?.latitude !== undefined ? { lat: point.coordinates.latitude } : {}),
    ...(point.coordinates?.longitude !== undefined ? { lon: point.coordinates.longitude } : {}),
    ...(openingHours ? { openingHours } : {}),
    pointType: isMachine ? PICKUP_POINT_TYPE.Automat : PICKUP_POINT_TYPE.PartnerPoint,
    ...(type.length > 0 ? { type } : {}),
  };
}

/** `YYYY-MM-DD HH:mm HH:mm`; Furgonetka may send `HH:mm:ss`, so times are cut to `HH:mm`. */
export function pickupWindowKey(date: string, from: string, to: string): string {
  return `${date} ${from.slice(0, 5)} ${to.slice(0, 5)}`;
}

function parsePickupWindowKey(key: string): PickupWindow {
  const [date, from, to] = key.split(' ');
  return { date, from, to };
}

/**
 * The available proposals offered for EVERY package, keyed by
 * `pickupWindowKey`, each with the hash the booking sends back ('' when the
 * slot carried none). A slot without a date or times is dropped: a
 * `PickupWindow` needs all three.
 */
export function toPickupProposalHashes(reply: FurgonetkaPickupDateProposalsResponse | null): Map<string, string> {
  const groups = (reply?.packages ?? []).map((group) => {
    const slots = new Map<string, string>();
    for (const slot of group.proposals ?? []) {
      if (slot.available === true && slot.date && slot.min_time && slot.max_time) {
        slots.set(pickupWindowKey(slot.date, slot.min_time, slot.max_time), slot.hash ?? '');
      }
    }
    return slots;
  });
  const [first, ...rest] = groups;
  if (!first) {
    return new Map();
  }
  return new Map([...first].filter(([key]) => rest.every((slots) => slots.has(key))));
}

export function toPickupWindows(hashes: Map<string, string>): PickupWindow[] {
  return [...hashes.keys()].sort().map(parsePickupWindowKey);
}

/** The package ids a pickup command ordered, from either field Furgonetka fills. */
function orderedPackageIds(command: FurgonetkaPickupCommand): string[] {
  return [
    ...new Set([
      ...(command.successfully_ordered_packages ?? []).map(String),
      ...(command.pickup_details ?? []).flatMap((d) => (d.package_ids ?? []).map(String)),
    ]),
  ];
}

/**
 * A pickup command as the neutral booking. `pickup_details[].pickup_id` is the
 * carrier's pickup number; a command not terminal yet is `requested`.
 * `partial_success` books some packages: confirmed, with the others named as left out.
 */
export function toPickupBookingSnapshot(
  uuid: string,
  command: FurgonetkaPickupCommand,
  window: PickupWindow | null,
): PickupBookingSnapshot {
  const ids = [
    ...new Set((command.pickup_details ?? []).map((d) => d.pickup_id).filter((id): id is string => !!id)),
  ];
  const base = {
    ref: { commandId: uuid, pickupId: ids[0] ?? null },
    carrierPickupReference: ids.length > 0 ? ids.join(', ') : null,
    window,
    refusalReason: null,
  };
  switch (command.status) {
    case 'successful':
      return { ...base, status: 'confirmed' };
    case 'partial_success':
      // The courier comes for the packages Furgonetka ordered; the rest are
      // named as left out, so they are never shown as covered (#831).
      return {
        ...base,
        status: 'confirmed',
        bookedProviderShipmentIds: orderedPackageIds(command),
        refusalReason: command.errors?.length ? toCommandRejection(command, 'book the courier').message : null,
      };
    case 'error':
      return { ...base, status: 'refused', refusalReason: toCommandRejection(command, 'book the courier').message };
    case 'cancelled':
      return { ...base, status: 'cancelled' };
    default:
      return { ...base, status: 'requested' };
  }
}
