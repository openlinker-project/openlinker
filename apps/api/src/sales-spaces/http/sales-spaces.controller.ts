/**
 * Sales spaces Controller
 *
 * Sales spaces and their setup plans (ADR-093).
 *
 * @module apps/api/src/sales-spaces/http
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
  SALES_SPACES_SERVICE_TOKEN,
  ISalesSpacesService,
  parseSetupPlan,
  type SetupPlan,
} from '@openlinker/core/sales-spaces';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  SALES_SPACES_OVERVIEW_SERVICE_TOKEN,
  ISalesSpacesOverviewService,
} from '../application/sales-spaces-overview.service.interface';
import { SalesSpacesOverviewDto } from './dto/sales-spaces-overview.dto';
import {
  CreateSalesSpaceDto,
  SalesSpaceResponseDto,
  UpdateSalesSpaceDto,
} from './dto/sales-space.dto';

@ApiBearerAuth()
@ApiTags('sales-spaces')
@Controller('sales-spaces')
export class SalesSpacesController {
  constructor(
    @Inject(SALES_SPACES_SERVICE_TOKEN)
    private readonly salesSpaces: ISalesSpacesService,
    @Inject(SALES_SPACES_OVERVIEW_SERVICE_TOKEN)
    private readonly overview: ISalesSpacesOverviewService
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get()
  @ApiOperation({ summary: 'List sales spaces, oldest first' })
  @ApiResponse({ status: 200, type: SalesSpaceResponseDto, isArray: true })
  async list(): Promise<SalesSpaceResponseDto[]> {
    return (await this.salesSpaces.list()).map((salesSpace) =>
      SalesSpaceResponseDto.fromDomain(salesSpace)
    );
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('overview')
  @ApiOperation({
    summary: 'Every sales space and connection, and the way the orders of each account go',
    description: 'Asks no shop, so it answers while a shop is down.',
  })
  @ApiResponse({ status: 200, type: SalesSpacesOverviewDto })
  async readOverview(): Promise<SalesSpacesOverviewDto> {
    return SalesSpacesOverviewDto.fromDomain(await this.overview.read());
  }

  @Roles('admin')
  @Post()
  @ApiOperation({ summary: 'Create a sales space' })
  @ApiResponse({ status: 201, type: SalesSpaceResponseDto })
  @ApiResponse({ status: 400, description: 'Bad name, or a plan with an unknown field' })
  @ApiResponse({ status: 409, description: 'A sales space with this name exists' })
  async create(@Body() { setupPlan, ...dto }: CreateSalesSpaceDto): Promise<SalesSpaceResponseDto> {
    return SalesSpaceResponseDto.fromDomain(
      await this.salesSpaces.create({ ...dto, setupPlan: readPlan(setupPlan) })
    );
  }

  @Roles('admin')
  @Patch(':id')
  @ApiOperation({ summary: 'Rename a sales space, or save its skipped steps and setup plan' })
  @ApiResponse({ status: 200, type: SalesSpaceResponseDto })
  @ApiResponse({ status: 400, description: 'Bad name, or a plan with an unknown field' })
  @ApiResponse({ status: 404, description: 'Sales space not found' })
  @ApiResponse({ status: 409, description: 'A sales space with this name exists' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { setupPlan, ...dto }: UpdateSalesSpaceDto
  ): Promise<SalesSpaceResponseDto> {
    return SalesSpaceResponseDto.fromDomain(
      await this.salesSpaces.update(id, { ...dto, setupPlan: readPlan(setupPlan) })
    );
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a sales space that has no connections' })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 409, description: 'The sales space still owns or uses connections' })
  async delete(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.salesSpaces.delete(id);
  }
}

/** `undefined` leaves the stored plan alone, `null` clears it. */
function readPlan(plan: unknown): SetupPlan | null | undefined {
  return plan === undefined || plan === null ? plan : parseSetupPlan(plan);
}
