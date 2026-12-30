/**
 * Firm Target DTO
 *
 * Whose the new connection is, and which item of that firm's setup plan it
 * completes (ADR-093). Shared by the plain create request and by the three
 * logins on the platform's own page, which carry both through the login.
 *
 * @module apps/api/src/integrations/http/dto
 */
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';

export class FirmTargetDto {
  @ApiPropertyOptional({
    description:
      'Firm that owns the new connection. Absent, it goes to the only firm there is; with several firms it stays unassigned. Ignored on re-authentication.',
  })
  @IsOptional()
  @IsUUID()
  firmId?: string;

  @ApiPropertyOptional({
    description: "Item of the firm's setup plan that this connection completes",
  })
  @IsOptional()
  @Matches(/^[A-Za-z0-9-]{1,64}$/)
  setupItemId?: string;
}
