/**
 * Payment Method Map Errors (#3775)
 *
 * @module apps/api/src/orders/application/errors
 */

/**
 * A 409: the connection's order source decides payment kinds itself and never
 * reads the map, so an entry would be saved, back-fill the waiting orders, and
 * then be overwritten by the next sync.
 */
export class PaymentMethodMapUnsupportedError extends Error {
  constructor(public readonly connectionId: string) {
    super(`Connection ${connectionId} does not read a payment-method map; its source sets the payment kind`);
    this.name = 'PaymentMethodMapUnsupportedError';
    Error.captureStackTrace(this, this.constructor);
  }
}
