/**
 * Send Buyer Email Test Request DTO (#3555)
 *
 * `POST /buyer-emails/test` - the template editor's "Send a test email".
 *
 * @module apps/api/src/orders/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import {
  BuyerEmailTemplateValues,
  type BuyerEmailTemplate,
} from '@openlinker/core/identifier-mapping';

export class SendBuyerEmailTestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  connectionId!: string;

  @ApiProperty({ enum: BuyerEmailTemplateValues })
  @IsIn(BuyerEmailTemplateValues)
  templateKey!: BuyerEmailTemplate;

  @ApiProperty({ description: 'One address to send the test to.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(320)
  to!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(998)
  subject!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  body!: string;

  @ApiProperty({ enum: ['text', 'html'], required: false, description: '`html`: the body is formatted (#4472).' })
  @IsOptional()
  @IsIn(['text', 'html'])
  bodyFormat?: 'text' | 'html';

  @ApiProperty({
    required: false,
    description: "The editor's senders per connection, saved or not: a mailbox id or 'none' (#4472).",
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  @IsOptional()
  @IsObject()
  senders?: Record<string, string>;
}

export class SendBuyerEmailTestResponseDto {
  @ApiProperty({ enum: ['sent'] })
  status!: 'sent';
}
