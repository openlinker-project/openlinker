/**
 * BaselinkerNotMappedException
 *
 * An OpenLinker product has no Base id on this connection. A mapping gap, not a
 * statement by Base, so it is never the neutral `MasterProductNotFoundError`.
 *
 * @module libs/integrations/baselinker/src/domain/exceptions
 */
export class BaselinkerNotMappedException extends Error {
  constructor(
    readonly productId: string,
    readonly connectionId: string,
  ) {
    super(`Product ${productId} has no Base id on connection ${connectionId}`);
    this.name = 'BaselinkerNotMappedException';
    Error.captureStackTrace(this, this.constructor);
  }
}
