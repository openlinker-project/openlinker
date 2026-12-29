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
      '`waybill` when the code is exactly a shipment tracking number; `product` when it is exactly a variant ' +
      'SKU, EAN or GTIN; `unknown` otherwise. Never an order: opening a parcel is matched in the browser ' +
      'against the work list.',
  })
  kind!: BenchScanKind;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "The catalogue's name for the product, set only when `kind` is `product` and the catalogue names it; null otherwise.",
  })
  productName!: string | null;
}
