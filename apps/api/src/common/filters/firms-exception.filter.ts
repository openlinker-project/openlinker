/**
 * Firms Exception Filter (ADR-093)
 *
 * @module apps/api/src/common/filters
 */
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { Catch, HttpStatus } from '@nestjs/common';
import type { Response } from 'express';
import {
  ConnectionNotShareableError,
  ConnectionsOfDifferentFirmsError,
  FirmInUseError,
  FirmNameTakenError,
  FirmNotFoundError,
  InstallWideConnectionError,
  InvalidFirmNameError,
  InvalidSetupPlanError,
} from '@openlinker/core/firms';
import type { ApiErrorCode, ApiErrorParams } from '@openlinker/shared/errors';
import { codedErrorBody } from '../errors/coded-http.exception';

const FIRM_ERRORS = [
  ConnectionNotShareableError,
  ConnectionsOfDifferentFirmsError,
  FirmInUseError,
  FirmNameTakenError,
  FirmNotFoundError,
  InstallWideConnectionError,
  InvalidFirmNameError,
  InvalidSetupPlanError,
] as const;
type FirmError = InstanceType<(typeof FIRM_ERRORS)[number]>;

@Catch(...FIRM_ERRORS)
export class FirmsExceptionFilter implements ExceptionFilter {
  catch(exception: FirmError, host: ArgumentsHost): void {
    const [status, code, params] = describe(exception);
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(status)
      .json(codedErrorBody(status, code, exception.message, params, { error: exception.name }));
  }
}

function describe(error: FirmError): [HttpStatus, ApiErrorCode, ApiErrorParams?] {
  if (error instanceof ConnectionsOfDifferentFirmsError) {
    return [
      HttpStatus.CONFLICT,
      'CONNECTIONS_OF_DIFFERENT_FIRMS',
      { connectionName: error.connection.name, otherConnectionName: error.other.name },
    ];
  }
  if (error instanceof ConnectionNotShareableError) {
    return [HttpStatus.CONFLICT, 'CONNECTION_NOT_SHAREABLE', { connectionName: error.connectionName }];
  }
  if (error instanceof InstallWideConnectionError) {
    return [HttpStatus.CONFLICT, 'CONNECTION_INSTALL_WIDE', { connectionId: error.connectionId }];
  }
  if (error instanceof FirmNameTakenError) {
    return [HttpStatus.CONFLICT, 'FIRM_NAME_TAKEN', { firmName: error.firmName }];
  }
  if (error instanceof FirmInUseError) {
    return [HttpStatus.CONFLICT, 'FIRM_IN_USE', { firmId: error.firmId }];
  }
  if (error instanceof FirmNotFoundError) {
    return [HttpStatus.NOT_FOUND, 'FIRM_NOT_FOUND', { firmId: error.firmId }];
  }
  if (error instanceof InvalidSetupPlanError) {
    return [HttpStatus.BAD_REQUEST, 'FIRM_SETUP_PLAN_INVALID', { field: error.field }];
  }
  return [HttpStatus.BAD_REQUEST, 'FIRM_NAME_INVALID'];
}
