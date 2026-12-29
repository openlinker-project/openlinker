/**
 * DHL Parcel Polska Connection Config Types
 *
 * Non-secret per-connection configuration: the DHL24 WebAPI v2 environment,
 * the 7-digit customer number (SAP, panel field "Nr klienta (krajowy)") that
 * bills every shipment, the sender block printed on the waybill, and the
 * default label format `fetchLabel` renders.
 *
 * The environment is the ONE value both the endpoint URL and the SOAP
 * namespace derive from (they are the same string on DHL's side), so a
 * connection cannot address one environment with the other's namespace.
 *
 * `username` / `password` are the secret half and live in credentials.
 *
 * @module libs/integrations/dhl-parcel/src/domain/types
 */

export const DhlEnvironmentValues = ['sandbox', 'production'] as const;
export type DhlEnvironment = (typeof DhlEnvironmentValues)[number];

/** Label formats DHL renders for a domestic parcel (BLP/LBLP/LP = PDF, ZBLP* = ZPL). */
export const DhlLabelTypeValues = ['BLP', 'LBLP', 'ZBLP', 'ZBLP300', 'LP'] as const;
export type DhlLabelType = (typeof DhlLabelTypeValues)[number];

export const DHL_DEFAULT_LABEL_TYPE: DhlLabelType = 'BLP';

/** Sender block - maps to the DHL `shipper` address. */
export interface DhlSenderContact {
  company?: string;
  name?: string;
  street: string;
  houseNumber: string;
  apartmentNumber?: string;
  city: string;
  /** PL postal code, `NN-NNN` or `NNNNN`. Sent digits-only (DHL rejects the dash). */
  postalCode: string;
  phone: string;
  email?: string;
}

export interface DhlConnectionConfig {
  environment: DhlEnvironment;
  /** 7-digit DHL customer number (SAP) billed for every shipment. */
  accountNumber: string;
  senderAddress: DhlSenderContact;
  /** Label format `fetchLabel` requests. Defaults to `BLP`. */
  labelType?: DhlLabelType;
}
