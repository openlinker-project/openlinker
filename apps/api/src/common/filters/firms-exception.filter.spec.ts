import type { ArgumentsHost } from '@nestjs/common';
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
import { FirmsExceptionFilter } from './firms-exception.filter';

type FirmError = Parameters<FirmsExceptionFilter['catch']>[0];

describe('FirmsExceptionFilter', () => {
  it.each<[FirmError, number, string, Record<string, string> | undefined]>([
    [
      new ConnectionsOfDifferentFirmsError(
        { id: 'a', name: 'Allegro' },
        { id: 'b', name: 'InPost' }
      ),
      409,
      'CONNECTIONS_OF_DIFFERENT_FIRMS',
      { connectionName: 'Allegro', otherConnectionName: 'InPost' },
    ],
    [
      new ConnectionNotShareableError('a', 'Allegro'),
      409,
      'CONNECTION_NOT_SHAREABLE',
      { connectionName: 'Allegro' },
    ],
    [
      new InstallWideConnectionError('oms'),
      409,
      'CONNECTION_INSTALL_WIDE',
      { connectionId: 'oms' },
    ],
    [new FirmNameTakenError('Firma A'), 409, 'FIRM_NAME_TAKEN', { firmName: 'Firma A' }],
    [new FirmInUseError('firm-1'), 409, 'FIRM_IN_USE', { firmId: 'firm-1' }],
    [new FirmNotFoundError('firm-1'), 404, 'FIRM_NOT_FOUND', { firmId: 'firm-1' }],
    [new InvalidSetupPlanError('items'), 400, 'FIRM_SETUP_PLAN_INVALID', { field: 'items' }],
    [new InvalidFirmNameError(), 400, 'FIRM_NAME_INVALID', undefined],
  ])('should answer %s with its own status and code', (error, statusCode, code, params) => {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({ getResponse: () => ({ status }) }),
    } as unknown as ArgumentsHost;

    new FirmsExceptionFilter().catch(error, host);

    expect(status).toHaveBeenCalledWith(statusCode);
    expect(json).toHaveBeenCalledWith({
      statusCode,
      code,
      message: error.message,
      error: error.name,
      ...(params ? { params } : {}),
    });
  });
});
