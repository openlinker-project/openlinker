/**
 * DPD Polska Courier Pickup Wire Types (#831)
 *
 * Shapes of the two DPDPackageObjServices SOAP operations behind "zamów
 * kuriera": `getCourierOrderAvailabilityV1` (pickup hours for the sender
 * postcode) and `packagesPickupCallV4` (book or cancel a courier visit).
 * Field names follow the public XSD
 * (`DPDPackageObjServices?xsd=DPDPackageObjServicesService_schema1.xsd`),
 * read 2026-12-14. Every element there is `minOccurs=0` and the response
 * `status` strings are not enumerated, so all read fields stay optional
 * strings (the parser keeps tag values as text).
 *
 * @module libs/integrations/dpd-polska/src/domain/types
 */

/** `senderPlaceV1`. `zipCode` is digits only (`00001`). */
export interface DpdSenderPlace {
  countryCode: string;
  zipCode: string;
}

/** `courierOrderAvailabilityRangeV1`. */
export interface DpdCourierAvailabilityRange {
  offset?: string;
  range?: string;
}

/** `getCourierOrderAvailabilityResponseV1`. */
export interface DpdCourierAvailabilityReturn {
  ranges?: DpdCourierAvailabilityRange[];
  status?: string;
}

export const DpdPickupOperationValues = ['INSERT', 'CANCEL'] as const;
export type DpdPickupOperation = (typeof DpdPickupOperationValues)[number];

/**
 * `dpdPickupCallParamsV3`, keys in XSD sequence order (the serializer emits
 * them as given). Only the fields OpenLinker sends are typed.
 */
export interface DpdPickupCallParams {
  checkSum?: string;
  operationType: DpdPickupOperation;
  orderNumber?: string;
  orderType?: 'DOMESTIC';
  pickupCallSimplifiedDetails?: {
    packagesParams: {
      dox: boolean;
      doxCount: number;
      pallet: boolean;
      palletsCount: number;
      /** kg */
      parcelMaxWeight: number;
      parcelsCount: number;
      /** kg */
      parcelsWeight: number;
      standardParcel: boolean;
    };
    pickupCustomer: { customerFullName: string; customerName: string; customerPhone: string };
    pickupPayer: { payerName: string; payerNumber: string };
    pickupSender: {
      senderAddress: string;
      senderCity: string;
      senderFullName: string;
      senderName: string;
      senderPhone: string;
      senderPostalCode: string;
    };
  };
  /** `YYYY-MM-DD` */
  pickupDate?: string;
  /** `HH:mm` */
  pickupTimeFrom?: string;
  pickupTimeTo?: string;
  waybillsReady?: boolean;
}

/** `errorDetailsPCRV2`. */
export interface DpdPickupErrorDetail {
  code?: string;
  description?: string;
  fields?: string;
}

/** `packagesPickupCallResponseV3`. */
export interface DpdPickupCallReturn {
  checkSum?: string;
  orderNumber?: string;
  statusInfo?: { errorDetails?: DpdPickupErrorDetail[]; status?: string };
}
