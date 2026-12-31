/**
 * Unit tests for BaselinkerController: the catalogue pickers of the Base setup
 * wizard and connection edit page (#4709). The catalogue reader is mocked.
 */
import { BadRequestException, HttpStatus, type HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  BASELINKER_CATALOGUE_READER_TOKEN,
  BaselinkerApiError,
  type BaselinkerCatalogueOption,
  type IBaselinkerCatalogueReader,
} from '@openlinker/integrations-baselinker';
import { Logger } from '@openlinker/shared/logging';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CONNECTION_SERVICE_TOKEN } from '../application/interfaces/connection.service.interface';
import { BaselinkerController } from './baselinker.controller';
import { BaselinkerCataloguesRequestDto } from './dto/baselinker-catalogues.dto';

const CONNECTION_ID = '5b0a8f6e-6c0f-4a53-9d5e-0a8a5f0f1b11';
const TOKEN = 'secret-base-token';

const CATALOGUE: BaselinkerCatalogueOption = {
  id: '307',
  name: 'Default',
  isDefault: true,
  languages: ['pl'],
  defaultLanguage: 'pl',
  defaultPriceGroupId: '105',
  priceGroups: [{ id: '105', name: 'Default', currency: 'PLN' }],
  warehouses: [{ id: 'bl_206', name: 'Default', isDefault: true }],
};

async function refusal(call: Promise<unknown>): Promise<{ status: number; code: unknown }> {
  const error = (await call.catch((caught: unknown) => caught)) as HttpException;
  return { status: error.getStatus(), code: (error.getResponse() as { code?: unknown }).code };
}

describe('BaselinkerController', () => {
  let controller: BaselinkerController;
  let reader: jest.Mocked<IBaselinkerCatalogueReader>;
  let connections: { get: jest.Mock };

  beforeEach(async () => {
    reader = {
      listForToken: jest.fn().mockResolvedValue([CATALOGUE]),
      listForConnection: jest.fn().mockResolvedValue([CATALOGUE]),
    };
    connections = {
      get: jest.fn().mockResolvedValue({ id: CONNECTION_ID, platformType: 'baselinker' }),
    };
    const module = await Test.createTestingModule({
      controllers: [BaselinkerController],
      providers: [
        { provide: BASELINKER_CATALOGUE_READER_TOKEN, useValue: reader },
        { provide: CONNECTION_SERVICE_TOKEN, useValue: connections },
      ],
    }).compile();
    controller = module.get(BaselinkerController);
  });

  afterEach(() => jest.restoreAllMocks());

  it('should list the catalogues of the account when the wizard sends a token', async () => {
    await expect(controller.listForToken({ token: TOKEN })).resolves.toEqual({
      catalogues: [CATALOGUE],
    });
    expect(reader.listForToken).toHaveBeenCalledWith(TOKEN);
  });

  it('should list the catalogues of a saved connection by its id', async () => {
    await expect(controller.listForConnection(CONNECTION_ID)).resolves.toEqual({
      catalogues: [CATALOGUE],
    });
    expect(reader.listForConnection).toHaveBeenCalledWith(CONNECTION_ID);
  });

  it.each([
    ['does not accept the token', 'ERROR_BAD_TOKEN', 'BASE_TOKEN_REJECTED'],
    ['has blocked the account', 'ERROR_USER_ACCOUNT_BLOCKED', 'BASE_ACCOUNT_BLOCKED'],
  ])('should answer 400 with its own code when Base %s', async (_case, baseCode, code) => {
    reader.listForToken.mockRejectedValue(new BaselinkerApiError('getInventories', 200, baseCode));

    await expect(refusal(controller.listForToken({ token: TOKEN }))).resolves.toEqual({
      status: HttpStatus.BAD_REQUEST,
      code,
    });
  });

  it('should answer 502, never an empty list, and keep the token out of the log when Base cannot be read', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    reader.listForToken.mockRejectedValue(new Error('timed out'));

    await expect(refusal(controller.listForToken({ token: TOKEN }))).resolves.toEqual({
      status: HttpStatus.BAD_GATEWAY,
      code: 'BASE_CATALOGUES_UNAVAILABLE',
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN);
  });

  it('should refuse a connection of another platform before reading Base', async () => {
    connections.get.mockResolvedValue({ id: CONNECTION_ID, platformType: 'shopify' });

    await expect(controller.listForConnection(CONNECTION_ID)).rejects.toBeInstanceOf(
      BadRequestException
    );
    expect(reader.listForConnection).not.toHaveBeenCalled();
  });

  it.each([{}, { token: '' }, { token: '   ' }, { token: 12 }, { token: 'x'.repeat(501) }])(
    'should refuse the body %j',
    async (body) => {
      await expect(
        validate(plainToInstance(BaselinkerCataloguesRequestDto, body))
      ).resolves.not.toHaveLength(0);
    }
  );

  it('should drop the spaces a copy of the token brings along', () => {
    expect(plainToInstance(BaselinkerCataloguesRequestDto, { token: ` ${TOKEN}\n` }).token).toBe(
      TOKEN
    );
  });
});
