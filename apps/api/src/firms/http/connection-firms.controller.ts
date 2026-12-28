/**
 * Connection Firms Controller
 *
 * Who owns a connection, and which firms use a carrier contract (ADR-093).
 *
 * @module apps/api/src/firms/http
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
import { FIRMS_SERVICE_TOKEN, IFirmsService } from '@openlinker/core/firms';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  CONNECTION_FIRM_SERVICE_TOKEN,
  IConnectionFirmService,
} from '../application/connection-firm.service.interface';
import {
  IServiceChoicesService,
  SERVICE_CHOICES_SERVICE_TOKEN,
} from '../../integrations/application/interfaces/service-choices.service.interface';
import { AssignFirmDto } from './dto/assign-firm.dto';
import { ServiceChoicesDto } from './dto/service-choices.dto';

@ApiBearerAuth()
@ApiTags('firms')
@Controller('connections')
export class ConnectionFirmsController {
  constructor(
    @Inject(CONNECTION_FIRM_SERVICE_TOKEN)
    private readonly connectionFirms: IConnectionFirmService,
    @Inject(FIRMS_SERVICE_TOKEN)
    private readonly firms: IFirmsService,
    @Inject(SERVICE_CHOICES_SERVICE_TOKEN)
    private readonly serviceChoices: IServiceChoicesService
  ) {}

  @Roles('admin')
  @Put(':id/firm')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Give a connection to a firm; orders that waited for this are resumed' })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: 'Connection or firm not found' })
  @ApiResponse({ status: 409, description: 'A saved link joins it to a connection of another firm' })
  async assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { firmId }: AssignFirmDto
  ): Promise<void> {
    await this.connectionFirms.assign(id, firmId);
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
  @ApiResponse({ status: 409, description: 'A chosen connection belongs to another firm' })
  async choose(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() choices: ServiceChoicesDto
  ): Promise<void> {
    await this.serviceChoices.choose(id, choices);
  }

  @Roles('admin')
  @Put(':id/firm-shares/:firmId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Let another firm ship on this carrier contract' })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: 'Connection or firm not found' })
  @ApiResponse({ status: 409, description: 'The connection is not a carrier contract' })
  async share(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('firmId', ParseUUIDPipe) firmId: string
  ): Promise<void> {
    await this.firms.shareConnection(id, firmId);
    await this.serviceChoices.settleOnlyCandidates(id, firmId);
  }

  @Roles('admin')
  @Delete(':id/firm-shares/:firmId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Stop a firm from shipping on a contract it does not own' })
  @ApiResponse({ status: 204 })
  async unshare(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('firmId', ParseUUIDPipe) firmId: string
  ): Promise<void> {
    await this.firms.unshareConnection(id, firmId);
  }
}
