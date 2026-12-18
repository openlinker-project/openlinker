/**
 * Furgonetka Config Exception
 *
 * The connection cannot be used as configured: an invalid config, no stored
 * credentials, or a token that needs refreshing in a process that has no lock
 * or credentials writer to refresh it safely with. Deterministic, so the retry
 * classifier makes it terminal.
 *
 * @module libs/integrations/furgonetka/src/domain/exceptions
 */
export class FurgonetkaConfigException extends Error {
  constructor(
    message: string,
    public readonly connectionId?: string,
  ) {
    super(message);
    this.name = 'FurgonetkaConfigException';
    Error.captureStackTrace(this, FurgonetkaConfigException);
  }
}
