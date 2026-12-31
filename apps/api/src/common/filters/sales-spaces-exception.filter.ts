/**
 * Sales spaces Exception Filter (ADR-093)
 *
 * @module apps/api/src/common/filters
 */
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { Catch, HttpStatus } from '@nestjs/common';
import type { Response } from 'express';
import {
  ConnectionNotShareableError,
  ConnectionsOfDifferentSalesSpacesError,
  SalesSpaceInUseError,
  SalesSpaceNameTakenError,
  SalesSpaceNotFoundError,
  InstallWideConnectionError,
  InvalidSalesSpaceNameError,
  InvalidSetupPlanError,
} from '@openlinker/core/sales-spaces';
import type { ApiErrorCode, ApiErrorParams } from '@openlinker/shared/errors';
import { codedErrorBody } from '../errors/coded-http.exception';

const SALES_SPACE_ERRORS = [
  ConnectionNotShareableError,
  ConnectionsOfDifferentSalesSpacesError,
  SalesSpaceInUseError,
  SalesSpaceNameTakenError,
  SalesSpaceNotFoundError,
  InstallWideConnectionError,
  InvalidSalesSpaceNameError,
  InvalidSetupPlanError,
] as const;
type SalesSpaceError = InstanceType<(typeof SALES_SPACE_ERRORS)[number]>;

@Catch(...SALES_SPACE_ERRORS)
export class SalesSpacesExceptionFilter implements ExceptionFilter {
  catch(exception: SalesSpaceError, host: ArgumentsHost): void {
    const [status, code, params] = describe(exception);
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(status)
      .json(codedErrorBody(status, code, exception.message, params, { error: exception.name }));
  }
}

function describe(error: SalesSpaceError): [HttpStatus, ApiErrorCode, ApiErrorParams?] {
  if (error instanceof ConnectionsOfDifferentSalesSpacesError) {
    return [
      HttpStatus.CONFLICT,
      'CONNECTIONS_OF_DIFFERENT_SALES_SPACES',
      { connectionName: error.connection.name, otherConnectionName: error.other.name },
    ];
  }
  if (error instanceof ConnectionNotShareableError) {
    return [
      HttpStatus.CONFLICT,
      'CONNECTION_NOT_SHAREABLE',
      { connectionName: error.connectionName },
    ];
  }
  if (error instanceof InstallWideConnectionError) {
    return [HttpStatus.CONFLICT, 'CONNECTION_INSTALL_WIDE', { connectionId: error.connectionId }];
  }
  if (error instanceof SalesSpaceNameTakenError) {
    return [
      HttpStatus.CONFLICT,
      'SALES_SPACE_NAME_TAKEN',
      { salesSpaceName: error.salesSpaceName },
    ];
  }
  if (error instanceof SalesSpaceInUseError) {
    return [HttpStatus.CONFLICT, 'SALES_SPACE_IN_USE', { salesSpaceId: error.salesSpaceId }];
  }
  if (error instanceof SalesSpaceNotFoundError) {
    return [HttpStatus.NOT_FOUND, 'SALES_SPACE_NOT_FOUND', { salesSpaceId: error.salesSpaceId }];
  }
  if (error instanceof InvalidSetupPlanError) {
    return [HttpStatus.BAD_REQUEST, 'SALES_SPACE_SETUP_PLAN_INVALID', { field: error.field }];
  }
  return [HttpStatus.BAD_REQUEST, 'SALES_SPACE_NAME_INVALID'];
}
