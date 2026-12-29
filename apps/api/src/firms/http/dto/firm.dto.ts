/**
 * Firm DTOs
 *
 * `setupPlan` is checked by `parseSetupPlan`, not here: it refuses unknown
 * fields, which is what keeps login data out of the plan.
 *
 * @module apps/api/src/firms/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsIn, IsOptional, IsString, Matches, ValidateIf } from 'class-validator';
import { FIRM_COLOR, SetupStepValues, type Firm, type SetupPlan, type SetupStep } from '@openlinker/core/firms';

class FirmSettingsDto {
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

export class CreateFirmDto extends FirmSettingsDto {
  @ApiProperty({ description: 'Unique, 1 to 120 characters', example: 'Sklep Ani' })
  @IsString()
  name!: string;
}

export class UpdateFirmDto extends FirmSettingsDto {
  @ApiPropertyOptional({ description: 'Unique, 1 to 120 characters', example: 'Sklep Ani' })
  @ValidateIf((dto: UpdateFirmDto) => dto.name !== undefined)
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Colour of the firm, `#rrggbb` in lower case', example: '#3a6fd0' })
  @IsOptional()
  @Matches(FIRM_COLOR)
  color?: string;
}

export class FirmResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: '`null` = the firm was never named; shown as "Moja firma" / "My company"',
  })
  name!: string | null;

  @ApiProperty({ description: 'Colour of the firm, `#rrggbb`', example: '#3a6fd0' })
  color!: string;

  @ApiProperty({ description: 'Holds the connections that existed before firms did' })
  isDefault!: boolean;

  @ApiProperty({ enum: SetupStepValues, isArray: true })
  skippedSteps!: readonly SetupStep[];

  @ApiProperty({ type: 'object', nullable: true, additionalProperties: true })
  setupPlan!: SetupPlan | null;

  static fromDomain(firm: Firm): FirmResponseDto {
    return {
      id: firm.id,
      name: firm.name,
      color: firm.color,
      isDefault: firm.isDefault,
      skippedSteps: firm.skippedSteps,
      setupPlan: firm.setupPlan,
    };
  }
}
