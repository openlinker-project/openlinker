/**
 * Allegro OAuth Connect DTO
 *
 * Request DTO for initiating Allegro OAuth flow. Validates required fields
 * for OAuth authorization URL generation.
 *
 * @module apps/api/src/integrations/http/dto
 */
import {
  IsIn,
  IsString,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsUrl,
  IsUUID,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { OrderSyncStartDto } from './order-sync-start.dto';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SalesSpaceTargetDto } from './sales-space-target.dto';

/**
 * Allegro OAuth Connect DTO
 *
 * Request to initiate OAuth flow. Returns authorization URL that user
 * should redirect to for OAuth consent.
 */
export class AllegroOAuthConnectDto extends SalesSpaceTargetDto {
  @ApiPropertyOptional({
    description: 'Allegro OAuth client ID. Required for a new connection. Optional when `connectionId` is set: the server then reuses the app credentials stored on that connection (#4568). Supplying both replaces them once the login succeeds.',
    example: 'your-client-id',
  })
  @ValidateIf((dto: AllegroOAuthConnectDto) => !dto.connectionId || dto.clientId !== undefined)
  @IsString()
  @IsNotEmpty()
  clientId?: string;

  @ApiPropertyOptional({
    description: 'Allegro OAuth client secret. Required for a new connection. Optional when `connectionId` is set: the server then reuses the app credentials stored on that connection (#4568). Supplying both replaces them once the login succeeds.',
    example: 'your-client-secret',
  })
  @ValidateIf((dto: AllegroOAuthConnectDto) => !dto.connectionId || dto.clientSecret !== undefined)
  @IsString()
  @IsNotEmpty()
  clientSecret?: string;

  @ApiProperty({
    description: 'OAuth redirect URI (must match Allegro app configuration)',
    example: 'https://api.openlinker.com/integrations/allegro/oauth/callback',
  })
  @IsUrl({ require_tld: false })
  @IsString()
  @IsNotEmpty()
  redirectUri!: string;

  @ApiPropertyOptional({
    description:
      'Allegro environment (sandbox or production). Defaults to sandbox for a new connection; ' +
      'a re-authentication without it uses the environment stored on the connection.',
    example: 'sandbox',
  })
  @IsString()
  @IsOptional()
  environment?: string;

  @ApiPropertyOptional({
    description: 'State parameter for OAuth flow (optional, auto-generated if not provided)',
    example: 'random-state-string',
  })
  @IsString()
  @IsOptional()
  state?: string;

  @ApiPropertyOptional({
    description: 'Connection name (optional, for creating connection after OAuth)',
    example: 'My Allegro Store',
  })
  @IsString()
  @IsOptional()
  connectionName?: string;

  @ApiPropertyOptional({
    description: 'UUID of the ProductMaster connection to use for offer-product barcode linking',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @IsUUID()
  @IsOptional()
  masterCatalogConnectionId?: string;

  @ApiPropertyOptional({
    description:
      'UUID of an existing Allegro connection to re-authenticate in place. When set, the ' +
      'callback rotates this connection’s credentials and clears its needs_reauth flag ' +
      'instead of creating a new connection (#819).',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @IsUUID()
  @IsOptional()
  connectionId?: string;

  @ApiPropertyOptional({
    description:
      'How delivery appears on receipts and invoices, seeded into the new connection config ' +
      'as `deliveryOnDocuments` (#3911, ADR-082). Validated when the connection is created. ' +
      'Ignored when re-authenticating an existing connection.',
    type: 'object',
    additionalProperties: true,
  })
  @IsObject()
  @IsOptional()
  deliveryOnDocuments?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'Whether this connection expects its order lines to resolve to catalogue products, seeded ' +
      'into the new connection config as `catalogueMode` (#4280). `none` lets a marketplace-only ' +
      'install ingest orders without any catalogue; `linked` (or omitted) is today’s behaviour. ' +
      'Ignored when re-authenticating an existing connection.',
    enum: ['linked', 'none'],
  })
  @IsIn(['linked', 'none'])
  @IsOptional()
  catalogueMode?: 'linked' | 'none';

  @ApiPropertyOptional({
    description:
      'Where order sync starts for the new connection (#4228): `now` (default, only orders from ' +
      'now on) or `all` (the whole history). Allegro has no date lookup, so `from` is refused. ' +
      'Carried through the OAuth round trip and stored when the connection is created. Ignored ' +
      'when re-authenticating an existing connection.',
    type: OrderSyncStartDto,
    example: { mode: 'all' },
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => OrderSyncStartDto)
  orderSyncStart?: OrderSyncStartDto;
}
