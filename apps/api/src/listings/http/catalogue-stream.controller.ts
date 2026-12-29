/**
 * Catalogue Stream Controller (#4710)
 *
 * What the operator sees of the automatic publishing of one shop connection, and "send
 * the refused products again". The setting itself is part of the connection's config.
 *
 * The prefix is its own, not under `/listings`, whose `GET :id` would take the first
 * path segment.
 *
 * @module apps/api/src/listings/http
 */
import { Controller, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  CATALOGUE_STREAM_SERVICE_TOKEN,
  type ICatalogueStreamService,
} from '@openlinker/core/listings';

import { Roles } from '../../auth/decorators/roles.decorator';
import {
  CatalogueStreamAttentionDto,
  CatalogueStreamOverviewDto,
  CatalogueStreamResendResponseDto,
} from './dto/catalogue-stream.dto';

@ApiTags('listings')
@ApiBearerAuth()
@Controller('catalogue-stream')
export class CatalogueStreamController {
  constructor(
    @Inject(CATALOGUE_STREAM_SERVICE_TOKEN)
    private readonly stream: ICatalogueStreamService
  ) {}

  @Get('attention')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: 'Shops that refused products sent from the catalogue' })
  @ApiResponse({ status: 200, type: [CatalogueStreamAttentionDto] })
  async listAttention(): Promise<CatalogueStreamAttentionDto[]> {
    return (await this.stream.listAttention()).map((shop) => ({
      ...shop,
      lastRefusedAt: shop.lastRefusedAt.toISOString(),
    }));
  }

  @Get('connections/:connectionId')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({
    summary: 'Automatic publishing of one shop: the setting, the counts and the refusals',
  })
  @ApiResponse({ status: 200, type: CatalogueStreamOverviewDto })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async getOverview(
    @Param('connectionId', ParseUUIDPipe) connectionId: string
  ): Promise<CatalogueStreamOverviewDto> {
    const overview = await this.stream.getOverview(connectionId);
    return {
      ...overview,
      refusals: overview.refusals.map((refusal) => ({
        ...refusal,
        errors: refusal.errors.map(({ field, code, message }) => ({
          field: field ?? null,
          code,
          message,
        })),
        refusedAt: refusal.refusedAt.toISOString(),
      })),
    };
  }

  @Post('connections/:connectionId/resend-refused')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send the refused products again on the next run' })
  @ApiResponse({ status: 200, type: CatalogueStreamResendResponseDto })
  async resendRefused(
    @Param('connectionId', ParseUUIDPipe) connectionId: string
  ): Promise<CatalogueStreamResendResponseDto> {
    return { marked: await this.stream.resendRefused(connectionId) };
  }
}
