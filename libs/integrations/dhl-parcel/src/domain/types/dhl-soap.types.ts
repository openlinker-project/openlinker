/**
 * DHL24 WebAPI v2 Wire Types
 *
 * The SOAP methods this plugin calls and the parsed response shapes it reads.
 * Shapes are post-`fast-xml-parser` (namespace prefixes removed, attributes
 * ignored, every `<item>` forced to an array, no numeric coercion), so every
 * leaf is a string and an empty / `xsi:nil` element reads as `''`.
 *
 * Only the fields the adapter reads are declared; DHL returns more.
 *
 * @module libs/integrations/dhl-parcel/src/domain/types
 */

export const DhlSoapMethodValues = [
  'getVersion',
  'getPostalCodeServices',
  'createShipments',
  'getLabels',
  'getLabelsData',
  'getMyShipments',
  'getTrackAndTraceInfo',
  'deleteShipments',
  'bookCourier',
  'cancelCourierBooking',
  'getNearestServicepoints',
  'getPnp',
  'getPrice',
] as const;
export type DhlSoapMethod = (typeof DhlSoapMethodValues)[number];

/** Fault codes DHL documents and the plugin maps to a typed exception. */
export const DHL_FAULT_CODE = {
  BadCredentials: '100',
  MissingParameter: '101',
  ShipmentValidation: '106',
  NotFound: '107',
  CourierOrderValidation: '111',
  NothingToReport: '121',
  /** The customer number (SAP) is not assigned to this API key. */
  UnauthorizedCustomerNumber: '128',
} as const;

/** Domestic products this plugin books: courier (AH) and service point (SP). */
export const DHL_PRODUCT = { Courier: 'AH', ServicePoint: 'SP' } as const;

export interface DhlCreatedShipment {
  shipmentId?: string;
}

export interface DhlLabel {
  shipmentId?: string;
  labelType?: string;
  labelData?: string;
  labelMimeType?: string;
}

export interface DhlLabelData {
  shipmentId?: string;
  reference?: string;
  shipmentTime?: { shipmentDate?: string };
  /** Where the parcel is sent from, as printed on the label. */
  shipper?: { postalCode?: string; city?: string; street?: string; houseNumber?: string };
  /** Set when the parcel goes to a DHL point (POP) rather than a door. */
  servicepoint?: { servicePointAccountNumber?: string };
}

export interface DhlShipmentBasic {
  shipmentId?: string;
  created?: string;
}

/** Per-item outcome of `deleteShipments` / `cancelCourierBooking` (never a fault). */
export interface DhlItemResult {
  id?: string;
  result?: string;
  error?: string;
}

export interface DhlTrackEvent {
  status?: string;
  description?: string;
  terminal?: string;
  timestamp?: string;
}

export interface DhlTrackResult {
  shipmentId?: string;
  receivedBy?: string;
  events?: '' | { item?: DhlTrackEvent[] };
}

export interface DhlServicePoint {
  type?: string;
  address?: {
    country?: string;
    postcode?: string;
    city?: string;
    street?: string;
    houseNumber?: string;
    apartmentNumber?: string;
  };
  longitude?: string;
  latitude?: string;
  sap?: string;
  name?: string;
  monOpen?: string;
  monClose?: string;
  tueOpen?: string;
  tueClose?: string;
  wedOpen?: string;
  wedClose?: string;
  thuOpen?: string;
  thuClose?: string;
  friOpen?: string;
  friClose?: string;
  satOpen?: string;
  satClose?: string;
  sunOpen?: string;
  sunClose?: string;
}

/**
 * `getPostalCodeServices` - the pickup hours. `ex*` are the hours for parcels
 * up to 31.5 kg, the ones a shop ships; `dr*` are for heavier freight and are
 * narrower (sandbox, 02-495: ex 08:00-19:00, dr 10:00-17:30).
 */
export interface DhlPostalCodeServices {
  exPickupFrom?: string;
  exPickupTo?: string;
}

export interface DhlPnpResult {
  fileName?: string;
  fileData?: string;
  fileMimeType?: string;
}

/** `{ item: T[] }` wrapper DHL uses for every array result. */
export interface DhlItemList<T> {
  item?: T[];
}
