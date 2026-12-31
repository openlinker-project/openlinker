/**
 * Connection Filters DTO
 *
 * Query parameter DTO for filtering connections when listing.
 * All fields are optional.
 *
 * @module apps/api/src/integrations/http/dto
 */
import { IsString, IsOptional, IsEnum, IsUUID } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { ConnectionStatusValues } from '@openlinker/core/identifier-mapping';

export class ConnectionFiltersDto {
  @ApiPropertyOptional({
    description: 'Filter by platform type',
    example: 'prestashop',
  })
  @IsString()
  @IsOptional()
  platformType?: string;

  @ApiPropertyOptional({
    description: 'Filter by connection status',
    enum: ConnectionStatusValues,
    example: 'active',
  })
  @IsEnum(ConnectionStatusValues)
  @IsOptional()
  status?: 'active' | 'disabled' | 'error';

  @ApiPropertyOptional({
    description: 'Connections owned by this sales space. A carrier shared with it is not included.',
  })
  @IsUUID()
  @IsOptional()
  salesSpaceId?: string;
}

