/**
 * Courier Handover Protocol Not Found Exception (#831)
 *
 * The handover does not exist, or its carrier issued no protocol. Mapped to 404.
 *
 * @module libs/core/src/shipping/domain/exceptions
 */
export class CourierHandoverProtocolNotFoundException extends Error {
  constructor(public readonly handoverId: string) {
    super(`No handover protocol stored for handover ${handoverId}`);
    this.name = 'CourierHandoverProtocolNotFoundException';
    Error.captureStackTrace(this, this.constructor);
  }
}
