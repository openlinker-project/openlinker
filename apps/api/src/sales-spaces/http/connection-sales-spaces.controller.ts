/**
 * Connection Sales spaces Controller
 *
 * Who owns a connection, and which sales spaces use a carrier contract (ADR-093).
 *
 * @module apps/api/src/sales-spaces/http
 */
import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SALES_SPACES_SERVICE_TOKEN, ISalesSpacesService } from '@openlinker/core/sales-spaces';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  CONNECTION_SALES_SPACE_SERVICE_TOKEN,
  IConnectionSalesSpaceService,
} from '../application/connection-sales-space.service.interface';
import {
  IServiceChoicesService,
  SERVICE_CHOICES_SERVICE_TOKEN,
} from '../../integrations/application/interfaces/service-choices.service.interface';
import { AssignSalesSpaceDto } from './dto/assign-sales-space.dto';
import { ServiceChoicesDto } from './dto/service-choices.dto';

@ApiBearerAuth()
@ApiTags('sales-spaces')
@Controller('connections')
export class ConnectionSalesSpacesController {
  constructor(
    @Inject(CONNECTION_SALES_SPACE_SERVICE_TOKEN)
    private readonly connectionSalesSpaces: IConnectionSalesSpaceService,
    @Inject(SALES_SPACES_SERVICE_TOKEN)
    private readonly salesSpaces: ISalesSpacesService,
    @Inject(SERVICE_CHOICES_SERVICE_TOKEN)
    private readonly serviceChoices: IServiceChoicesService
  ) {}

  @Roles('admin')
  @Put(':id/sales-space')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Give a connection to a sales space; orders that waited for this are resumed' })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: 'Connection or sales space not found' })
  @ApiResponse({ status: 409, description: 'A saved link joins it to a connection of another sales space' })
  async assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { salesSpaceId }: AssignSalesSpaceDto
  ): Promise<void> {
    await this.connectionSalesSpaces.assign(id, salesSpaceId);
    await this.serviceChoices.settleOnlyCandidates(id);
  }

  @Roles('admin')
  @Put(':id/service-choices')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Choose the shop, carriers and document issuers of an account, all in one save',
  })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 400, description: 'A connection that cannot do this job; nothing is saved' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  @ApiResponse({ status: 409, description: 'A chosen connection belongs to another sales space' })
  async choose(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() choices: ServiceChoicesDto
  ): Promise<void> {
    await this.serviceChoices.choose(id, choices);
  }

  @Roles('admin')
  @Put(':id/sales-space-shares/:salesSpaceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Let another sales space ship on this carrier contract' })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: 'Connection or sales space not found' })
  @ApiResponse({ status: 409, description: 'The connection is not a carrier contract' })
  async share(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('salesSpaceId', ParseUUIDPipe) salesSpaceId: string
  ): Promise<void> {
    await this.salesSpaces.shareConnection(id, salesSpaceId);
    await this.serviceChoices.settleOnlyCandidates(id, salesSpaceId);
  }

  @Roles('admin')
  @Delete(':id/sales-space-shares/:salesSpaceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Stop a sales space from shipping on a contract it does not own' })
  @ApiResponse({ status: 204 })
  async unshare(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('salesSpaceId', ParseUUIDPipe) salesSpaceId: string
  ): Promise<void> {
    await this.salesSpaces.unshareConnection(id, salesSpaceId);
  }
}
