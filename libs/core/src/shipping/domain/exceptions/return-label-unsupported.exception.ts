/**
 * The carrier connection cannot issue return labels (#4624 E5).
 *
 * @module libs/core/src/shipping/domain/exceptions
 */
export class ReturnLabelUnsupportedException extends Error {
  constructor(public readonly connectionId: string) {
    super(`Connection ${connectionId} cannot issue return labels`);
    this.name = 'ReturnLabelUnsupportedException';
  }
}
