/**
 * Send Buyer Email Test Request DTO (#3555)
 *
 * `POST /buyer-emails/test` - the template editor's "Send a test email".
 *
 * @module apps/api/src/orders/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateBy,
  isUUID,
} from 'class-validator';
import {
  BuyerEmailTemplateValues,
  NO_MAILBOX,
  type BuyerEmailTemplate,
} from '@openlinker/core/identifier-mapping';

/** Every value is a mailbox id or `'none'`, so a junk value is a 400, not a 500 at send time. */
function isSenderMap(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).every((pick) => pick === NO_MAILBOX || (typeof pick === 'string' && isUUID(pick)))
  );
}

export class SendBuyerEmailTestDto {
  @ApiProperty({
    format: 'uuid',
    required: false,
    description: "The channel whose sender the test uses. Absent: the account-email mailbox (#4472).",
  })
  @IsOptional()
  @IsUUID()
  connectionId?: string;

  @ApiProperty({
    enum: BuyerEmailTemplateValues,
    required: false,
    description: 'One of the buyer emails; absent for any other rule email (#4472).',
  })
  @IsOptional()
  @IsIn(BuyerEmailTemplateValues)
  templateKey?: BuyerEmailTemplate;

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
  @ValidateBy({
    name: 'isSenderMap',
    validator: {
      validate: isSenderMap,
      defaultMessage: () => "senders values must each be a mailbox id or 'none'",
    },
  })
  senders?: Record<string, string>;
}

export class SendBuyerEmailTestResponseDto {
  @ApiProperty({ enum: ['sent'] })
  status!: 'sent';
}
