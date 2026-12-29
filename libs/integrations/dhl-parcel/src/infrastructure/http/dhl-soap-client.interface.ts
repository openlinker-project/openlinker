/**
 * DHL SOAP Client Port
 *
 * Narrow transport contract for DHL24 WebAPI v2. An interface (not the
 * concrete client) so the adapter and its specs mock the wire without a
 * real `fetch`.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/http
 */
import type { DhlSoapMethod } from '../../domain/types/dhl-soap.types';

/** Where `authData` goes in the method element. */
export type DhlAuthPlacement =
  /** First child of the method element - every call except the two below. */
  | 'method'
  /** `getVersion` takes no authentication. */
  | 'none'
  /** Inside a wrapper element (`getPnp` -> `pnpRequest`); the body is the wrapper's other children. */
  | { wrapper: string };

export interface DhlCallOptions {
  /**
   * Safe to repeat: a transient failure (transport error, `429`, `5xx`
   * without a fault) is retried. Leave unset for a call that changes state at
   * DHL - `createShipments` especially, since DHL does not deduplicate.
   */
  idempotent?: boolean;
  auth?: DhlAuthPlacement;
}

export interface IDhlSoapClient {
  /**
   * Call `method` with `body` (the method's child elements, minus `authData`)
   * and return the parsed `<method>Result` element. Throws
   * `DhlUnauthorizedException` on fault 100, a `DhlSoapFaultException`
   * subclass on any other fault, `DhlNetworkException` on a transport failure.
   */
  call<T>(method: DhlSoapMethod, body: string, options?: DhlCallOptions): Promise<T>;
}
