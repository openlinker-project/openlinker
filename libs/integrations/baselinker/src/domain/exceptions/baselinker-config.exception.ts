/**
 * BaselinkerConfigException
 *
 * A connection cannot be turned into a working adapter because its stored config
 * or credentials are unusable. The shape validators normally stop such a
 * connection when it is saved.
 *
 * @module libs/integrations/baselinker/src/domain/exceptions
 */
export class BaselinkerConfigException extends Error {
  constructor(
    readonly connectionId: string,
    detail: string,
  ) {
    super(`Base connection ${connectionId} is misconfigured: ${detail}`);
    this.name = 'BaselinkerConfigException';
    Error.captureStackTrace(this, this.constructor);
  }
}
