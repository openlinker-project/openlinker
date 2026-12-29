/**
 * DHL SOAP Fault Exceptions
 *
 * DHL24 reports every business error as a `SOAP-ENV:Fault` with a numeric
 * `faultcode` and a Polish `faultstring`. Each documented code maps to its
 * own subclass so callers can branch with `instanceof` (e.g. "nothing to
 * report" on `getPnp` is not a failure of the request). All extend the shared
 * `ShippingProviderRejectionException` (`providerName: 'dhl'`,
 * `providerCode: 'dhl.fault.<code>'`) so the HTTP layer maps them to 502 with
 * DHL's own message, without importing this package.
 *
 * Fault 100 (bad credentials) is deliberately NOT here: it maps to
 * `DhlUnauthorizedException`, an auth failure rather than a rejection.
 *
 * The family is kept in one file because the subclasses differ only in name;
 * `toDhlFaultException` is the single place a code picks its class.
 *
 * @module libs/integrations/dhl-parcel/src/domain/exceptions
 */
import { ShippingProviderRejectionException } from '@openlinker/core/shipping';
import { DHL_FAULT_CODE } from '../types/dhl-soap.types';

/**
 * DHL repeats a validation sentence once per shipment, joined by commas
 * ("Błędy walidacji zamówienia: X,X,X,X"). Say it once: the repetition tells
 * the operator nothing and buries the sentence (#831).
 */
export function collapseRepeats(text: string): string {
  const colon = text.indexOf(': ');
  const head = colon >= 0 ? text.slice(0, colon + 2) : '';
  const body = colon >= 0 ? text.slice(colon + 2) : text;
  for (let at = body.indexOf(','); at > 0; at = body.indexOf(',', at + 1)) {
    const unit = body.slice(0, at);
    const copies = (body.length + 1) / (unit.length + 1);
    if (Number.isInteger(copies) && copies > 1 && Array(copies).fill(unit).join(',') === body) {
      return head + unit.trim();
    }
  }
  return text;
}

export class DhlSoapFaultException extends ShippingProviderRejectionException {
  constructor(
    public readonly faultCode: string,
    public readonly faultString: string,
  ) {
    super('dhl', `dhl.fault.${faultCode}`, collapseRepeats(faultString), { faultCode });
    this.name = 'DhlSoapFaultException';
  }
}

/** 101 - a required parameter is missing (DHL does not say which). */
export class DhlMissingParameterException extends DhlSoapFaultException {}

/** 106 - shipment validation (date window, product, service point, SAP, …). */
export class DhlShipmentValidationException extends DhlSoapFaultException {}

/** 107 - no shipment under the given id (deleted, or another account's). */
export class DhlNotFoundException extends DhlSoapFaultException {}

/** 111 - courier order validation. */
export class DhlCourierOrderValidationException extends DhlSoapFaultException {}

/** 121 - `getPnp` found no shipments to report for the day. */
export class DhlNothingToReportException extends DhlSoapFaultException {}

const FAULT_CLASSES: Readonly<
  Record<string, new (faultCode: string, faultString: string) => DhlSoapFaultException>
> = {
  [DHL_FAULT_CODE.MissingParameter]: DhlMissingParameterException,
  [DHL_FAULT_CODE.ShipmentValidation]: DhlShipmentValidationException,
  [DHL_FAULT_CODE.NotFound]: DhlNotFoundException,
  [DHL_FAULT_CODE.CourierOrderValidation]: DhlCourierOrderValidationException,
  [DHL_FAULT_CODE.NothingToReport]: DhlNothingToReportException,
};

/** Build the typed exception for a non-auth fault; unmapped codes get the base class. */
export function toDhlFaultException(faultCode: string, faultString: string): DhlSoapFaultException {
  const FaultClass = FAULT_CLASSES[faultCode] ?? DhlSoapFaultException;
  const error = new FaultClass(faultCode, faultString);
  error.name = FaultClass.name;
  return error;
}
