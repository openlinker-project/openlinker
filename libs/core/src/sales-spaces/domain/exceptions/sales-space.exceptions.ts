/**
 * Sales space Exceptions
 *
 * @module libs/core/src/sales-spaces/domain/exceptions
 */
abstract class SalesSpaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
    Error.captureStackTrace(this, new.target);
  }
}

export class SalesSpaceNotFoundError extends SalesSpaceError {
  constructor(public readonly salesSpaceId: string) {
    super(`Sales space not found: ${salesSpaceId}`);
  }
}

export class InvalidSalesSpaceNameError extends SalesSpaceError {
  constructor() {
    super('A sales space name must have between 1 and 120 characters');
  }
}

export class SalesSpaceNameTakenError extends SalesSpaceError {
  constructor(public readonly salesSpaceName: string) {
    super(`A sales space named "${salesSpaceName}" already exists`);
  }
}

/** The sales space still owns connections or uses a shared one. */
export class SalesSpaceInUseError extends SalesSpaceError {
  constructor(public readonly salesSpaceId: string) {
    super(`Sales space ${salesSpaceId} still owns or uses connections`);
  }
}

/** Only a carrier contract can serve several sales spaces. */
export class ConnectionNotShareableError extends SalesSpaceError {
  constructor(
    public readonly connectionId: string,
    public readonly connectionName: string
  ) {
    super(
      `Connection "${connectionName}" is not a carrier, so it cannot be shared between sales spaces`
    );
  }
}

/** The OMS connection serves the whole install and belongs to no sales space. */
export class InstallWideConnectionError extends SalesSpaceError {
  constructor(public readonly connectionId: string) {
    super(`Connection ${connectionId} serves the whole install and cannot belong to a sales space`);
  }
}

export class InvalidSetupPlanError extends SalesSpaceError {
  constructor(public readonly field: string) {
    super(`Invalid setup plan: ${field}`);
  }
}

/** A link that would carry one sales space's orders, products or documents to another. */
export class ConnectionsOfDifferentSalesSpacesError extends SalesSpaceError {
  constructor(
    public readonly connection: { readonly id: string; readonly name: string },
    public readonly other: { readonly id: string; readonly name: string }
  ) {
    super(
      `"${connection.name}" and "${other.name}" belong to different sales spaces, so they cannot work together`
    );
  }
}
