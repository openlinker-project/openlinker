/**
 * Connection Payment Methods Service Interface (#3774)
 *
 * @module apps/api/src/orders/application/interfaces
 */
import type { PaymentMethod } from '@openlinker/core/orders';
import type {
  AllPaymentMethodsView,
  ConnectionPaymentMethodsView,
  PaymentMethodMapEntryResult,
  PaymentMethodMapSupport,
} from '../types/connection-payment-methods.types';

export const CONNECTION_PAYMENT_METHODS_SERVICE_TOKEN = Symbol('IConnectionPaymentMethodsService');

export interface IConnectionPaymentMethodsService {
  /**
   * The payment identifiers the connection's recent orders carried, each with
   * how the platform and the operator's map would classify it. Throws only
   * `ConnectionNotFoundException` (404); an unreachable adapter is reported as
   * `mapSupport: 'unknown'`, with the observed identifiers still returned.
   */
  listObserved(connectionId: string): Promise<ConnectionPaymentMethodsView>;

  /**
   * Only the `mapSupport` of {@link listObserved}, for a caller that needs no
   * payment list (order detail): resolves the adapter and reads neither the
   * orders nor the shop's own payment list. Same 404 and `'unknown'` rules.
   */
  getMapSupport(connectionId: string): Promise<PaymentMethodMapSupport>;

  /**
   * {@link listObserved} for every active order-source connection, in one
   * response (#3775). A connection whose read fails is reported with
   * `mapSupport: 'unknown'` and no items rather than failing the whole page.
   */
  listObservedAll(): Promise<AllPaymentMethodsView>;

  /**
   * Set (or, with `null`, remove) ONE entry of the connection's map (#3775),
   * replacing any key that normalises to the same identifier, then fill the
   * orders already waiting on it. Throws `ConnectionNotFoundException` (404),
   * and `PaymentMethodMapUnsupportedError` (409) when setting an entry on a
   * connection whose source sets the kind itself; the map's own save
   * validation (#3774) still applies.
   */
  setMapEntry(
    connectionId: string,
    sourcePaymentMethod: string,
    method: PaymentMethod | null
  ): Promise<PaymentMethodMapEntryResult>;
}
