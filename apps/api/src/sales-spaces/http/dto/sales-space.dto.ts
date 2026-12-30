/**
 * Sales space DTOs
 *
 * `setupPlan` is checked by `parseSetupPlan`, not here: it refuses unknown
 * fields, which is what keeps login data out of the plan.
 *
 * @module apps/api/src/sales-spaces/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsIn, IsOptional, IsString, Matches, ValidateIf } from 'class-validator';
import { SALES_SPACE_COLOR, SetupStepValues, type SalesSpace, type SetupPlan, type SetupStep } from '@openlinker/core/sales-spaces';

class SalesSpaceSettingsDto {
  @ApiPropertyOptional({
    description: 'Steps of the setup guide answered with "I do not need this"',
    enum: SetupStepValues,
    isArray: true,
  })
  @IsOptional()
  @IsArray()
  @IsIn(SetupStepValues, { each: true })
  skippedSteps?: SetupStep[];

  @ApiPropertyOptional({
    description:
      'Connections still to be made: platform keys and roles only. Unknown fields are refused. `null` clears it.',
    type: 'object',
    nullable: true,
    additionalProperties: true,
  })
  @IsOptional()
  setupPlan?: unknown;
}

export class CreateSalesSpaceDto extends SalesSpaceSettingsDto {
  @ApiProperty({ description: 'Unique, 1 to 120 characters', example: 'Sklep Ani' })
  @IsString()
  name!: string;
}

export class UpdateSalesSpaceDto extends SalesSpaceSettingsDto {
  @ApiPropertyOptional({ description: 'Unique, 1 to 120 characters', example: 'Sklep Ani' })
  @ValidateIf((dto: UpdateSalesSpaceDto) => dto.name !== undefined)
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Colour of the sales space, `#rrggbb` in lower case', example: '#3a6fd0' })
  @IsOptional()
  @Matches(SALES_SPACE_COLOR)
  color?: string;
}

export class SalesSpaceResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: '`null` = the sales space was never named; shown as "Moja przestrzeń" / "My space"',
  })
  name!: string | null;

  @ApiProperty({ description: 'Colour of the sales space, `#rrggbb`', example: '#3a6fd0' })
  color!: string;

  @ApiProperty({ description: 'Holds the connections that existed before sales spaces did' })
  isDefault!: boolean;

  @ApiProperty({ enum: SetupStepValues, isArray: true })
  skippedSteps!: readonly SetupStep[];

  @ApiProperty({ type: 'object', nullable: true, additionalProperties: true })
  setupPlan!: SetupPlan | null;

  static fromDomain(salesSpace: SalesSpace): SalesSpaceResponseDto {
    return {
      id: salesSpace.id,
      name: salesSpace.name,
      color: salesSpace.color,
      isDefault: salesSpace.isDefault,
      skippedSteps: salesSpace.skippedSteps,
      setupPlan: salesSpace.setupPlan,
    };
  }
}
