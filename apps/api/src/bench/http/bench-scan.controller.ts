/**
 * Bench Scan Controller (#4340, ADR-088 D11)
 *
 * One read: is an unrecognised scan a tracking number? Granted to a packer like
 * the rest of the bench, and discloses a single boolean-shaped answer, so it
 * cannot be walked into the shipment register `ShipmentController` guards.
 *
 * @module apps/api/src/bench/http
 */
import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

import {
  BENCH_SCAN_SERVICE_TOKEN,
  type IBenchScanService,
} from '../application/interfaces/bench-scan.service.interface';
import type { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { BenchScanClassificationResponseDto } from './dto/bench-scan-response.dto';

export class BenchScanQueryDto {
  @IsString()
  @MaxLength(256)
  code!: string;
}

@ApiBearerAuth()
@ApiTags('bench')
@Controller('bench/scan')
export class BenchScanController {
  constructor(
    @Inject(BENCH_SCAN_SERVICE_TOKEN)
    private readonly scans: IBenchScanService
  ) {}

  @Get('classify')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: 'What is this scanned code?',
    description:
      'Exact match against shipment tracking numbers, then against variant SKU / EAN / GTIN. A waybill never opens a ' +
      'parcel; the bench uses this to say "that is a tracking number" or to name the product in the packer\'s hand ' +
      'instead of "not recognised".',
  })
  @ApiResponse({ status: 200, type: BenchScanClassificationResponseDto })
  async classify(
    @Query() query: BenchScanQueryDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<BenchScanClassificationResponseDto> {
    // Projected field by field: the service result must never widen what a packer is handed.
    const { kind, productName } = await this.scans.classifyCode(query.code, user.id);
    return { kind, productName };
  }
}
