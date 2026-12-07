/**
 * Furgonetka OAuth Callback Query DTO
 *
 * The `code` and `state` Furgonetka appends to the redirect URI, forwarded by
 * the web callback page. The code is valid for 30 seconds and single use.
 *
 * @module apps/api/src/integrations/http/dto
 */
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class FurgonetkaOAuthCallbackQueryDto {
  @ApiProperty({ description: 'Authorization code from Furgonetka' })
  @IsString()
  @IsNotEmpty()
  code!: string;

  @ApiPropertyOptional({ description: 'State returned by the connect request (CSRF protection)' })
  @IsOptional()
  @IsString()
  state?: string;
}
