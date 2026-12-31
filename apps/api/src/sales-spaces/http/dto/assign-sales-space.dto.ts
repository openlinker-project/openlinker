/**
 * Assign Sales space DTO
 *
 * @module apps/api/src/sales-spaces/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class AssignSalesSpaceDto {
  @ApiProperty({ description: 'Sales space the connection belongs to from now on' })
  @IsUUID()
  salesSpaceId!: string;
}
