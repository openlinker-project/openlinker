/**
 * Furgonetka OAuth Connect DTO
 *
 * Starts the authorization-code flow that connects a Furgonetka account. The
 * OAuth app's client id + secret and redirect URI are deployment settings
 * (`OL_FURGONETKA_*` env vars), not request input: every operator of an
 * install authorizes the same registered app.
 *
 * @module apps/api/src/integrations/http/dto
 */
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FurgonetkaEnvironmentValues, type FurgonetkaEnvironment } from '@openlinker/integrations-furgonetka';
import { SalesSpaceTargetDto } from './sales-space-target.dto';

export class FurgonetkaOAuthConnectDto extends SalesSpaceTargetDto {
  @ApiProperty({ description: 'Furgonetka environment', enum: FurgonetkaEnvironmentValues, example: 'sandbox' })
  @IsIn(FurgonetkaEnvironmentValues)
  environment!: FurgonetkaEnvironment;

  @ApiPropertyOptional({ description: 'Name of the connection to create', example: 'Furgonetka' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  connectionName?: string;

  @ApiPropertyOptional({
    description: 'Set to re-authorize this existing connection in place instead of creating one',
  })
  @IsOptional()
  @IsUUID()
  connectionId?: string;

  @ApiPropertyOptional({
    description: 'Company to act for (sent as X-Company-Id); omit to use the account\'s current company',
    example: 524123,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  companyId?: number;
}
