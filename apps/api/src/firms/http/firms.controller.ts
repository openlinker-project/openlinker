/**
 * Firms Controller
 *
 * Firms and their setup plans (ADR-093).
 *
 * @module apps/api/src/firms/http
 */
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  FIRMS_SERVICE_TOKEN,
  IFirmsService,
  parseSetupPlan,
  type SetupPlan,
} from '@openlinker/core/firms';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  FIRMS_OVERVIEW_SERVICE_TOKEN,
  IFirmsOverviewService,
} from '../application/firms-overview.service.interface';
import { FirmsOverviewDto } from './dto/firms-overview.dto';
import { CreateFirmDto, FirmResponseDto, UpdateFirmDto } from './dto/firm.dto';

@ApiBearerAuth()
@ApiTags('firms')
@Controller('firms')
export class FirmsController {
  constructor(
    @Inject(FIRMS_SERVICE_TOKEN)
    private readonly firms: IFirmsService,
    @Inject(FIRMS_OVERVIEW_SERVICE_TOKEN)
    private readonly overview: IFirmsOverviewService
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get()
  @ApiOperation({ summary: 'List firms, oldest first' })
  @ApiResponse({ status: 200, type: FirmResponseDto, isArray: true })
  async list(): Promise<FirmResponseDto[]> {
    return (await this.firms.list()).map((firm) => FirmResponseDto.fromDomain(firm));
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('overview')
  @ApiOperation({
    summary: 'Every firm and connection, and the way the orders of each account go',
    description: 'Asks no shop, so it answers while a shop is down.',
  })
  @ApiResponse({ status: 200, type: FirmsOverviewDto })
  async readOverview(): Promise<FirmsOverviewDto> {
    return FirmsOverviewDto.fromDomain(await this.overview.read());
  }

  @Roles('admin')
  @Post()
  @ApiOperation({ summary: 'Create a firm' })
  @ApiResponse({ status: 201, type: FirmResponseDto })
  @ApiResponse({ status: 400, description: 'Bad name, or a plan with an unknown field' })
  @ApiResponse({ status: 409, description: 'A firm with this name exists' })
  async create(@Body() { setupPlan, ...dto }: CreateFirmDto): Promise<FirmResponseDto> {
    return FirmResponseDto.fromDomain(
      await this.firms.create({ ...dto, setupPlan: readPlan(setupPlan) })
    );
  }

  @Roles('admin')
  @Patch(':id')
  @ApiOperation({ summary: 'Rename a firm, or save its skipped steps and setup plan' })
  @ApiResponse({ status: 200, type: FirmResponseDto })
  @ApiResponse({ status: 400, description: 'Bad name, or a plan with an unknown field' })
  @ApiResponse({ status: 404, description: 'Firm not found' })
  @ApiResponse({ status: 409, description: 'A firm with this name exists' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { setupPlan, ...dto }: UpdateFirmDto
  ): Promise<FirmResponseDto> {
    return FirmResponseDto.fromDomain(
      await this.firms.update(id, { ...dto, setupPlan: readPlan(setupPlan) })
    );
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a firm that has no connections' })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 409, description: 'The firm still owns or uses connections' })
  async delete(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.firms.delete(id);
  }
}

/** `undefined` leaves the stored plan alone, `null` clears it. */
function readPlan(plan: unknown): SetupPlan | null | undefined {
  return plan === undefined || plan === null ? plan : parseSetupPlan(plan);
}
