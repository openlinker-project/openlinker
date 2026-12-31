/**
 * Dispatch Result Response DTO
 *
 * Response for POST /shipments/generate-label. Mirrors the core
 * `ShipmentDispatchResult` discriminated union: `dispatched` carries the
 * created/in-flight shipment; `omp_fulfilled` carries none (the OMP ships
 * externally — no OL label).
 *
 * @module apps/api/src/shipping/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ShipmentDispatchResult } from '@openlinker/core/shipping';
import { ShipmentResponseDto } from './shipment-response.dto';
import { resolveWaybillRelayThresholdFromEnv } from '../waybill-relay-threshold';

export class DispatchResultResponseDto {
  @ApiProperty({ enum: ['dispatched', 'omp_fulfilled'] })
  kind!: 'dispatched' | 'omp_fulfilled';

  @ApiPropertyOptional({
    type: ShipmentResponseDto,
    description: 'Present only when kind=dispatched',
  })
  shipment?: ShipmentResponseDto;

  static fromResult(result: ShipmentDispatchResult): DispatchResultResponseDto {
    const dto = new DispatchResultResponseDto();
    dto.kind = result.kind;
    if (result.kind === 'dispatched') {
      // `canWrite: true` — POST /shipments/generate-label is `@Roles('admin',
      // 'operator')`-gated, so a caller who reached this projection already
      // holds `shipments:write` and there is nothing to redact (#1826).
      dto.shipment = ShipmentResponseDto.fromDomain(
        result.shipment,
        null,
        true,
        null,
        resolveWaybillRelayThresholdFromEnv(),
        null,
        null,
      );
    }
    return dto;
  }
}
