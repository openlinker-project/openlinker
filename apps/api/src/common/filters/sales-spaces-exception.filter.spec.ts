import type { ArgumentsHost } from '@nestjs/common';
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
import { SalesSpacesExceptionFilter } from './sales-spaces-exception.filter';

type SalesSpaceError = Parameters<SalesSpacesExceptionFilter['catch']>[0];

describe('SalesSpacesExceptionFilter', () => {
  it.each<[SalesSpaceError, number, string, Record<string, string> | undefined]>([
    [
      new ConnectionsOfDifferentSalesSpacesError(
        { id: 'a', name: 'Allegro' },
        { id: 'b', name: 'InPost' }
      ),
      409,
      'CONNECTIONS_OF_DIFFERENT_SALES_SPACES',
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
    [
      new SalesSpaceNameTakenError('Firma A'),
      409,
      'SALES_SPACE_NAME_TAKEN',
      { salesSpaceName: 'Firma A' },
    ],
    [
      new SalesSpaceInUseError('sales-space-1'),
      409,
      'SALES_SPACE_IN_USE',
      { salesSpaceId: 'sales-space-1' },
    ],
    [
      new SalesSpaceNotFoundError('sales-space-1'),
      404,
      'SALES_SPACE_NOT_FOUND',
      { salesSpaceId: 'sales-space-1' },
    ],
    [new InvalidSetupPlanError('items'), 400, 'SALES_SPACE_SETUP_PLAN_INVALID', { field: 'items' }],
    [new InvalidSalesSpaceNameError(), 400, 'SALES_SPACE_NAME_INVALID', undefined],
  ])('should answer %s with its own status and code', (error, statusCode, code, params) => {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({ getResponse: () => ({ status }) }),
    } as unknown as ArgumentsHost;

    new SalesSpacesExceptionFilter().catch(error, host);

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
