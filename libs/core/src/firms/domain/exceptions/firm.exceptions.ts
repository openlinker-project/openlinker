/**
 * Firm Exceptions
 *
 * @module libs/core/src/firms/domain/exceptions
 */
abstract class FirmError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
    Error.captureStackTrace(this, new.target);
  }
}

export class FirmNotFoundError extends FirmError {
  constructor(public readonly firmId: string) {
    super(`Firm not found: ${firmId}`);
  }
}

export class InvalidFirmNameError extends FirmError {
  constructor() {
    super('A firm name must have between 1 and 120 characters');
  }
}

export class FirmNameTakenError extends FirmError {
  constructor(public readonly firmName: string) {
    super(`A firm named "${firmName}" already exists`);
  }
}

/** The firm still owns connections or uses a shared one. */
export class FirmInUseError extends FirmError {
  constructor(public readonly firmId: string) {
    super(`Firm ${firmId} still owns or uses connections`);
  }
}

/** Only a carrier contract can serve several firms. */
export class ConnectionNotShareableError extends FirmError {
  constructor(
    public readonly connectionId: string,
    public readonly connectionName: string
  ) {
    super(`Connection "${connectionName}" is not a carrier, so it cannot be shared between firms`);
  }
}

/** The OMS connection serves the whole install and belongs to no firm. */
export class InstallWideConnectionError extends FirmError {
  constructor(public readonly connectionId: string) {
    super(`Connection ${connectionId} serves the whole install and cannot belong to a firm`);
  }
}

export class InvalidSetupPlanError extends FirmError {
  constructor(public readonly field: string) {
    super(`Invalid setup plan: ${field}`);
  }
}

/** A link that would carry one firm's orders, products or documents to another. */
export class ConnectionsOfDifferentFirmsError extends FirmError {
  constructor(
    public readonly connection: { readonly id: string; readonly name: string },
    public readonly other: { readonly id: string; readonly name: string }
  ) {
    super(`"${connection.name}" and "${other.name}" belong to different firms, so they cannot work together`);
  }
}
