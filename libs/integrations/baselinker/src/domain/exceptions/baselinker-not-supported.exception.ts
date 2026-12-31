/**
 * BaselinkerNotSupportedException
 *
 * Thrown for a port method this integration does not offer. Base is read only, so
 * every write lands here: a silent no-op would read as "done". The `reason`, when
 * given, is the sentence an operator reads, so it says what to do instead.
 *
 * @module libs/integrations/baselinker/src/domain/exceptions
 */
export class BaselinkerNotSupportedException extends Error {
  constructor(
    readonly operation: string,
    reason?: string,
  ) {
    super(`The Base integration does not support "${operation}"${reason ? `. ${reason}` : ''}`);
    this.name = 'BaselinkerNotSupportedException';
    Error.captureStackTrace(this, this.constructor);
  }
}
