/**
 * Assign Firm DTO
 *
 * @module apps/api/src/firms/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class AssignFirmDto {
  @ApiProperty({ description: 'Firm the connection belongs to from now on' })
  @IsUUID()
  firmId!: string;
}
