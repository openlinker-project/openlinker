/**
 * PrestaShop Permission Denied Exception
 *
 * Thrown when the webservice key is valid but may not use a resource or method
 * (PrestaShop error code 26, or 25 for a method, #4459). Kept apart from
 * `PrestashopAuthenticationException` because the remedy differs: tick the
 * resource on the key's webservice screen, not replace the key, so it must
 * never be read as a rejected credential (no `needs_reauth`).
 *
 * @module libs/integrations/prestashop/src/domain/exceptions
 */
import { missingPermissionErrorText } from '@openlinker/core/integrations';
import { PrestashopApiException } from './prestashop-api.exception';

export class PrestashopPermissionDeniedException extends PrestashopApiException {
  constructor(
    message: string,
    /** The webservice resource the key may not use, e.g. `customer_threads`. */
    public readonly resource: string,
    /** The HTTP method that was refused, e.g. `GET`. */
    public readonly method: string,
    statusCode: number,
    responseBody?: string
  ) {
    // Leads with core's form so the Health tab names the resource (#4459).
    super(missingPermissionErrorText({ label: resource, code: `${resource}:${method}` }, message), statusCode, responseBody);
    this.name = 'PrestashopPermissionDeniedException';
    Error.captureStackTrace(this, this.constructor);
  }
}
