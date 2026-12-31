/**
 * Bench Work Filter DTO (#4667)
 *
 * @module apps/api/src/bench/http/dto
 */
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class BenchWorkFilterDto {
  @ApiPropertyOptional({
    description: 'Only the parcels of this sales space. Not read for a packer, who has their own.',
  })
  @IsOptional()
  @IsUUID()
  salesSpaceId?: string;
}
