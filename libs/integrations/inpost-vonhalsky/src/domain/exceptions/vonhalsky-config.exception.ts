/**
 * InPost Von Halsky Config Exception
 *
 * The connection cannot be used as saved: an invalid config, or no usable
 * credentials. Only an operator edit changes that, so it is terminal.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/exceptions
 */
export class VonHalskyConfigException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VonHalskyConfigException';
    Error.captureStackTrace(this, VonHalskyConfigException);
  }
}
