/**
 * Dispatch protocol not ready yet (#831)
 *
 * The carrier issues the protocol, just not now: DHL reports parcels only on
 * their shipment day, so a label bought after the daily cutoff has no protocol
 * until tomorrow. The handover is kept; the protocol is fetched again later.
 *
 * @module libs/core/src/shipping/domain/exceptions
 */
export class DispatchProtocolNotReadyException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DispatchProtocolNotReadyException';
    Error.captureStackTrace(this, this.constructor);
  }
}
