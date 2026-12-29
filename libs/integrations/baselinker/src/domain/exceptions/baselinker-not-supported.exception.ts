/**
 * BaselinkerNotSupportedException
 *
 * Thrown for a port method this integration does not offer. Base is read only, so
 * every write lands here: a silent no-op would read as "done".
 *
 * @module libs/integrations/baselinker/src/domain/exceptions
 */
export class BaselinkerNotSupportedException extends Error {
  constructor(readonly operation: string) {
    super(`The Base integration does not support "${operation}"`);
    this.name = 'BaselinkerNotSupportedException';
    Error.captureStackTrace(this, this.constructor);
  }
}
