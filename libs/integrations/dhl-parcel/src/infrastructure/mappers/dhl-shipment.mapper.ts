/**
 * DHL Parcel Polska Shipment Mapper
 *
 * Pure translation between the carrier-neutral `@openlinker/core/shipping`
 * types and DHL24 WebAPI v2 XML. The one place DHL field names, units
 * (grams -> kg, mm -> cm), the digits-only postcode rule and the
 * COD-needs-insurance rule live.
 *
 * Also owns the pre-flight validation: the DHL sandbox accepts a bad postcode,
 * a missing phone and a 40 kg parcel, while production refuses them later and
 * less clearly, so OpenLinker checks them before calling DHL.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/mappers
 */
import {
  PICKUP_POINT_STATUS,
  ShippingProviderRejectionException,
  type FindPickupPointsQuery,
  type GenerateLabelCommand,
  type GenerateLabelResult,
  type LabelDocument,
  type PickupPoint,
  type PickupPointDay,
  type PickupPointDayHours,
  type PickupPointOpeningHours,
  type ShipmentRecipient,
  type ShippingMethod,
} from '@openlinker/core/shipping';
import type { DhlConnectionConfig, DhlSenderContact } from '../../domain/types/dhl-config.types';
import {
  DHL_PRODUCT,
  type DhlCreatedShipment,
  type DhlItemList,
  type DhlLabel,
  type DhlServicePoint,
} from '../../domain/types/dhl-soap.types';
import { el, escapeXml, wrap } from '../http/dhl-xml';

const DHL = 'dhl';

/** Methods this adapter books: courier (product AH) and service point (product SP). */
export const DHL_SUPPORTED_METHODS: readonly ShippingMethod[] = ['kurier', 'pickup'];

/** Domestic parcel limits OpenLinker enforces before calling DHL. */
export const DHL_PARCEL_LIMITS = {
  /** DHL Parcel Polska's parcel weight ceiling. */
  maxWeightGrams: 31_500,
} as const;

/** `content` is required on the waybill (max 30 chars); the command carries no description. */
const SHIPMENT_CONTENT = 'Towar';

const PL_POSTCODE = /^\d{2}-?\d{3}$/;
const AMOUNT = /^\d+(\.\d{1,2})?$/;

function reject(code: string, message: string): ShippingProviderRejectionException {
  return new ShippingProviderRejectionException(DHL, code, message);
}

/** DHL rejects a dashed postcode (fault 117), so it is always sent as five digits. */
export function toDhlPostcode(postcode: string): string {
  return postcode.replace(/\D/g, '');
}

/** `NNNNN` -> `NN-NNN` for display; anything else passes through. */
function toDisplayPostcode(postcode: string): string {
  return /^\d{5}$/.test(postcode) ? `${postcode.slice(0, 2)}-${postcode.slice(2)}` : postcode;
}

function recipientName(recipient: ShipmentRecipient): string | undefined {
  const person = [recipient.firstName, recipient.lastName].filter(Boolean).join(' ').trim();
  return recipient.name?.trim() || person || undefined;
}

/**
 * Pre-flight checks, run before any DHL call. Throws
 * `ShippingProviderRejectionException` with a `preflight.*` code and a
 * message an operator can act on.
 */
export function validateGenerateLabelCommand(cmd: GenerateLabelCommand): void {
  if (!DHL_SUPPORTED_METHODS.includes(cmd.shippingMethod)) {
    throw reject(
      'preflight.unsupported-method',
      `DHL Parcel Polska supports 'kurier' and 'pickup' only; got '${String(cmd.shippingMethod)}'`,
    );
  }
  if (!recipientName(cmd.recipient)) {
    throw reject('preflight.missing-recipient-name', 'The recipient needs a name for a DHL shipment');
  }
  if ((cmd.recipient.phone ?? '').replace(/\D/g, '').length < 9) {
    throw reject(
      'preflight.missing-recipient-phone',
      'The recipient needs a phone number of at least 9 digits for a DHL shipment',
    );
  }

  const { weightGrams, dimensions } = cmd.parcel;
  if (weightGrams === undefined || !(weightGrams > 0)) {
    throw reject('preflight.missing-dimensions-or-weight', 'parcel.weightGrams is required for a DHL shipment');
  }
  if (weightGrams > DHL_PARCEL_LIMITS.maxWeightGrams) {
    throw reject(
      'preflight.weight-over-limit',
      `A DHL parcel may weigh at most ${DHL_PARCEL_LIMITS.maxWeightGrams / 1000} kg; got ${weightGrams / 1000} kg`,
    );
  }
  if (!dimensions || !(dimensions.length > 0 && dimensions.width > 0 && dimensions.height > 0)) {
    throw reject(
      'preflight.missing-parcel-dimensions',
      'parcel.dimensions (length, width, height) are required for a DHL shipment',
    );
  }

  if (cmd.shippingMethod === 'pickup') {
    if (!cmd.paczkomatId || !/^\d+$/.test(cmd.paczkomatId)) {
      throw reject(
        'preflight.missing-paczkomat-id',
        'A DHL service point delivery needs the point number (sap) from the point search',
      );
    }
  } else {
    const address = cmd.recipient.address;
    if (!address) {
      throw reject('preflight.missing-recipient-address', 'recipient.address is required for a DHL courier shipment');
    }
    if (address.countryCode !== 'PL') {
      throw reject(
        'preflight.unsupported-country',
        `DHL Parcel Polska ships domestically only; got recipient country '${address.countryCode}'`,
      );
    }
    if (!PL_POSTCODE.test(address.postCode.trim())) {
      throw reject(
        'preflight.invalid-recipient-postcode',
        `The recipient postcode '${address.postCode}' is not a Polish postcode (NN-NNN)`,
      );
    }
  }

  for (const [label, money] of [
    ['cash on delivery', cmd.cod],
    ['insured value', cmd.insuredValue],
  ] as const) {
    if (!money) {
      continue;
    }
    if (money.currency !== 'PLN') {
      throw reject('preflight.unsupported-currency', `DHL accepts ${label} in PLN only; got ${money.currency}`);
    }
    if (!AMOUNT.test(money.amount)) {
      throw reject('preflight.invalid-amount', `Invalid ${label} amount '${money.amount}'`);
    }
  }
}

function senderXml(sender: DhlSenderContact): string {
  return wrap(
    'shipper',
    el('name', sender.company || sender.name) +
      el('postalCode', toDhlPostcode(sender.postalCode)) +
      el('city', sender.city) +
      el('street', sender.street) +
      el('houseNumber', sender.houseNumber) +
      el('apartmentNumber', sender.apartmentNumber) +
      el('contactPerson', sender.name) +
      el('contactPhone', sender.phone) +
      el('contactEmail', sender.email),
  );
}

function receiverXml(cmd: GenerateLabelCommand): string {
  const { recipient } = cmd;
  const name = recipientName(recipient);
  const contact =
    el('contactPerson', name) + el('contactPhone', recipient.phone) + el('contactEmail', recipient.email);
  // A service-point delivery is addressed by the point; DHL needs only who collects it.
  if (cmd.shippingMethod === 'pickup' || !recipient.address) {
    return wrap('receiver', el('country', 'PL') + el('name', name) + contact);
  }
  const address = recipient.address;
  return wrap(
    'receiver',
    el('country', address.countryCode) +
      el('addressType', 'C') +
      el('name', name) +
      el('postalCode', toDhlPostcode(address.postCode)) +
      el('city', address.city) +
      el('street', address.street) +
      el('houseNumber', address.buildingNumber) +
      contact,
  );
}

function pieceXml(cmd: GenerateLabelCommand): string {
  const { dimensions, weightGrams = 0 } = cmd.parcel;
  const cm = (mm: number): number => Math.max(1, Math.ceil(mm / 10));
  return wrap(
    'pieceList',
    wrap(
      'item',
      el('type', 'PACKAGE') +
        el('width', cm(dimensions?.width ?? 0)) +
        el('height', cm(dimensions?.height ?? 0)) +
        el('length', cm(dimensions?.length ?? 0)) +
        // Rounded up to 0.1 kg so the declared weight is never below the real one.
        el('weight', Math.ceil(weightGrams / 100) / 10) +
        el('quantity', 1) +
        el('nonStandard', false),
    ),
  );
}

function serviceXml(cmd: GenerateLabelCommand): string {
  const product = cmd.shippingMethod === 'pickup' ? DHL_PRODUCT.ServicePoint : DHL_PRODUCT.Courier;
  let xml = el('product', product);
  if (cmd.cod) {
    xml +=
      el('collectOnDelivery', true) +
      el('collectOnDeliveryValue', cmd.cod.amount) +
      el('collectOnDeliveryForm', 'BANK_TRANSFER');
  }
  // DHL refuses COD without insurance, and insurance below the COD amount
  // ("Kwota ubezpieczenia nie może być mniejsza od kwoty pobrania").
  const insured = Math.max(Number(cmd.insuredValue?.amount ?? 0), Number(cmd.cod?.amount ?? 0));
  if (insured > 0) {
    xml += el('insurance', true) + el('insuranceValue', insured.toFixed(2));
  }
  return wrap('service', xml);
}

/** The `<shipments>` body of `createShipments` for one command (one piece). */
export function buildCreateShipmentsBody(
  cmd: GenerateLabelCommand,
  config: DhlConnectionConfig,
  shipmentDate: string,
): string {
  return wrap(
    'shipments',
    wrap(
      'item',
      senderXml(config.senderAddress) +
        receiverXml(cmd) +
        pieceXml(cmd) +
        wrap(
          'payment',
          el('paymentMethod', 'BANK_TRANSFER') +
            el('payerType', 'SHIPPER') +
            el('accountNumber', config.accountNumber),
        ) +
        serviceXml(cmd) +
        el('shipmentDate', shipmentDate) +
        el('content', SHIPMENT_CONTENT) +
        // DHL does not deduplicate on reference; it is what the reconciler searches for.
        el('reference', cmd.shipmentId) +
        (cmd.shippingMethod === 'pickup' ? el('servicePointAccountNumber', cmd.paczkomatId) : '') +
        el('skipRestrictionCheck', false),
    ),
  );
}

export function extractShipmentId(result: DhlItemList<DhlCreatedShipment> | undefined): string {
  const shipmentId = result?.item?.[0]?.shipmentId;
  if (!shipmentId) {
    throw reject('command.success-without-shipment-id', 'DHL accepted the shipment but returned no shipmentId');
  }
  return shipmentId;
}

/** `shipmentId` is also the waybill, and the key `fetchLabel` renders from. */
export function toGenerateLabelResult(shipmentId: string, method: ShippingMethod): GenerateLabelResult {
  return {
    providerShipmentId: shipmentId,
    trackingNumber: shipmentId,
    labelPdfRef: shipmentId,
    serviceCode: method === 'pickup' ? DHL_PRODUCT.ServicePoint : DHL_PRODUCT.Courier,
  };
}

export function buildGetLabelsBody(shipmentId: string, labelType: string): string {
  return wrap('itemsToPrint', wrap('item', el('labelType', labelType) + el('shipmentId', shipmentId)));
}

export function decodeLabel(result: DhlItemList<DhlLabel> | undefined, shipmentId: string): LabelDocument {
  const label = result?.item?.[0];
  if (!label?.labelData) {
    throw reject('command.label-missing', `DHL returned no label data for shipment ${shipmentId}`);
  }
  // DHL reports ZPL as text/plain; the label download keys its file extension on application/zpl.
  const isZpl = label.labelType?.startsWith('ZBLP') === true;
  return {
    contentType: isZpl ? 'application/zpl' : label.labelMimeType || 'application/pdf',
    body: Uint8Array.from(Buffer.from(label.labelData, 'base64')),
  };
}

const DAY_FIELDS: ReadonlyArray<readonly [PickupPointDay, keyof DhlServicePoint, keyof DhlServicePoint]> = [
  ['mo', 'monOpen', 'monClose'],
  ['tu', 'tueOpen', 'tueClose'],
  ['we', 'wedOpen', 'wedClose'],
  ['th', 'thuOpen', 'thuClose'],
  ['fr', 'friOpen', 'friClose'],
  ['sa', 'satOpen', 'satClose'],
  ['su', 'sunOpen', 'sunClose'],
];

function openingHours(point: DhlServicePoint): PickupPointOpeningHours {
  const hours = {} as Record<PickupPointDay, PickupPointDayHours>;
  for (const [day, openKey, closeKey] of DAY_FIELDS) {
    const open = point[openKey];
    const close = point[closeKey];
    const isOpen = typeof open === 'string' && typeof close === 'string' && open !== '' && close !== '' && open !== close;
    hours[day] = { intervals: isOpen ? [{ open, close }] : null };
  }
  return hours;
}

/** Map a `getNearestServicepoints` point. `providerId` is the `sap` DHL expects back. */
export function toPickupPoint(point: DhlServicePoint): PickupPoint | null {
  if (!point.sap) {
    return null;
  }
  const address = point.address ?? {};
  const house = [address.houseNumber, address.apartmentNumber].filter(Boolean).join('/');
  const lat = Number(point.latitude);
  const lon = Number(point.longitude);
  return {
    providerId: point.sap,
    name: point.name || point.sap,
    address: {
      line1: [address.street, house].filter(Boolean).join(' '),
      city: address.city ?? '',
      postalCode: toDisplayPostcode(address.postcode ?? ''),
      country: address.country || 'PL',
    },
    status: PICKUP_POINT_STATUS.Active,
    ...(point.latitude && Number.isFinite(lat) ? { lat } : {}),
    ...(point.longitude && Number.isFinite(lon) ? { lon } : {}),
    openingHours: openingHours(point),
    // A PARCELSTATION is an unattended locker; a PARCELSHOP is a staffed partner point.
    ...(point.type
      ? { pointType: point.type === 'PARCELSTATION' ? 'apm' : 'pop', type: [point.type] }
      : {}),
  };
}

/** Search radius in km; DHL needs a radius and the neutral query carries none. */
const POINT_SEARCH_RADIUS_KM = 5;

/**
 * Body for `getNearestServicepoints`, or `null` when the query carries no
 * postcode. DHL searches by postcode only: a city alone is refused as an
 * invalid postcode (verified live on the sandbox), so a city-only query cannot
 * be answered and is not sent.
 */
/**
 * Alternate lockers (`apm`) with staffed points, keeping DHL's own order
 * within each kind. DHL lists every locker after every staffed point, so a
 * plain head-of-list slice to the caller's limit hid every DHL BOX near any
 * town with enough Żabkas.
 */
export function interleavePointTypes(points: readonly PickupPoint[]): PickupPoint[] {
  const lockers = points.filter((p) => p.pointType === 'apm');
  const others = points.filter((p) => p.pointType !== 'apm');
  const result: PickupPoint[] = [];
  for (let i = 0; i < Math.max(lockers.length, others.length); i += 1) {
    if (i < others.length) result.push(others[i]);
    if (i < lockers.length) result.push(lockers[i]);
  }
  return result;
}

export function buildPointSearchBody(query: FindPickupPointsQuery): string | null {
  const postcode = query.postalCode ? toDhlPostcode(query.postalCode) : undefined;
  const city = query.city || query.searchText;
  if (!postcode) {
    return null;
  }
  return wrap(
    'structure',
    // `country` is mandatory, and DHL also answers fault 101 unless BOTH
    // `postcode` and `city` are present - an empty element is accepted, an
    // absent one is not (verified live on the sandbox), so `el()` cannot be
    // used for them because it drops empty values.
    el('country', 'PL') +
      `<postcode>${escapeXml(postcode)}</postcode>` +
      `<city>${escapeXml(city ?? '')}</city>` +
      el('radius', POINT_SEARCH_RADIUS_KM),
  );
}
