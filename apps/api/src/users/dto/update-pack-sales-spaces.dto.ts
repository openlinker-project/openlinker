/**
 * Update Pack Sales Spaces DTO (#4667)
 *
 * @module apps/api/src/users/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import { ArrayNotEmpty, IsArray, IsUUID, ValidateIf } from 'class-validator';

export class UpdatePackSalesSpacesDto {
  @ApiProperty({
    type: [String],
    nullable: true,
    description:
      'The sales spaces this packer may pack for. `null` is every sales space, the ones added later too.',
  })
  // Not `IsOptional`: leaving the field out must not mean "all".
  @ValidateIf((_, value) => value !== null)
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('all', { each: true })
  salesSpaceIds!: string[] | null;
}
