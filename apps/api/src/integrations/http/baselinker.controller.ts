/**
 * Base (BaseLinker) Integration Controller
 *
 * Serves the catalogue, price group and language pickers of the Base setup wizard
 * and of the connection edit page, so the operator chooses by name instead of
 * typing ids (#4709). The wizard sends the token it was just given; the edit page
 * names a saved connection.
 *
 * A token Base does not accept and an account Base has blocked are a 400, each with
 * its own code. Any other failure is a 502, never an empty list: an empty picker would read as "this account has no
 * catalogues". The token is never logged.
 *
 * @module apps/api/src/integrations/http
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  BASELINKER_CATALOGUE_READER_TOKEN,
  BASELINKER_PLATFORM_TYPE,
  BaselinkerApiError,
  type BaselinkerCatalogueOption,
  type IBaselinkerCatalogueReader,
} from '@openlinker/integrations-baselinker';
import { Logger } from '@openlinker/shared/logging';

import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  CONNECTION_SERVICE_TOKEN,
  IConnectionService,
} from '../application/interfaces/connection.service.interface';
import {
  BaselinkerCataloguesRequestDto,
  BaselinkerCataloguesResponseDto,
} from './dto/baselinker-catalogues.dto';

@ApiTags('baselinker')
@ApiBearerAuth()
@Controller('integrations/baselinker')
export class BaselinkerController {
  private readonly logger = new Logger(BaselinkerController.name);

  constructor(
    @Inject(BASELINKER_CATALOGUE_READER_TOKEN)
    private readonly catalogueReader: IBaselinkerCatalogueReader,
    @Inject(CONNECTION_SERVICE_TOKEN)
    private readonly connections: IConnectionService
  ) {}

  @Roles('admin')
  @Post('catalogues')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List the catalogues of the Base account a token belongs to' })
  @ApiResponse({ status: 200, type: BaselinkerCataloguesResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Base does not accept the token, or has blocked its account',
  })
  @ApiResponse({ status: 502, description: 'Base could not be read' })
  listForToken(
    @Body() dto: BaselinkerCataloguesRequestDto
  ): Promise<BaselinkerCataloguesResponseDto> {
    return this.read('the setup wizard', () => this.catalogueReader.listForToken(dto.token));
  }

  @Roles('admin')
  @Get('connections/:connectionId/catalogues')
  @ApiOperation({ summary: 'List the catalogues of the Base account behind a saved connection' })
  @ApiResponse({ status: 200, type: BaselinkerCataloguesResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'Not a Base connection, or Base does not accept its token or has blocked its account',
  })
  @ApiResponse({ status: 502, description: 'Base could not be read' })
  async listForConnection(
    @Param('connectionId', ParseUUIDPipe) connectionId: string
  ): Promise<BaselinkerCataloguesResponseDto> {
    const connection = await this.connections.get(connectionId);
    if (connection.platformType !== BASELINKER_PLATFORM_TYPE) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'OAUTH_CONNECTION_PLATFORM_MISMATCH',
        `Connection ${connectionId} is not a Base connection.`,
        {
          connectionId,
          expectedPlatformType: BASELINKER_PLATFORM_TYPE,
          platformType: connection.platformType,
        }
      );
    }
    return this.read(`connection ${connectionId}`, () =>
      this.catalogueReader.listForConnection(connectionId)
    );
  }

  private async read(
    subject: string,
    list: () => Promise<BaselinkerCatalogueOption[]>
  ): Promise<BaselinkerCataloguesResponseDto> {
    try {
      return { catalogues: await list() };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      if (error instanceof BaselinkerApiError && error.isTokenRejected()) {
        throw codedHttpError(
          HttpStatus.BAD_REQUEST,
          'BASE_TOKEN_REJECTED',
          'Base does not accept this API token'
        );
      }
      if (error instanceof BaselinkerApiError && error.isAccountBlocked()) {
        throw codedHttpError(
          HttpStatus.BAD_REQUEST,
          'BASE_ACCOUNT_BLOCKED',
          'Base has blocked this account'
        );
      }
      this.logger.warn(
        `Base catalogues read failed for ${subject}: ${error instanceof Error ? error.message : String(error)}`
      );
      throw codedHttpError(
        HttpStatus.BAD_GATEWAY,
        'BASE_CATALOGUES_UNAVAILABLE',
        'Base could not be read'
      );
    }
  }
}
