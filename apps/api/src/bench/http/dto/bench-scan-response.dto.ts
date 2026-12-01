/**
 * Bench scan response DTO (#4340, ADR-088 D11)
 *
 * @module apps/api/src/bench/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';

import { BenchScanKindValues, type BenchScanKind } from '../../application/types/bench-scan.types';

export class BenchScanClassificationResponseDto {
  @ApiProperty({
    enum: BenchScanKindValues,
    description:
      '`waybill` when the code is exactly a shipment tracking number; `unknown` otherwise. ' +
      'Never an order: opening a parcel is matched in the browser against the work list.',
  })
  kind!: BenchScanKind;
}
