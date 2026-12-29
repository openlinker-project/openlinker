/**
 * Mailbox DTOs (#4472)
 *
 * @module apps/api/src/mailer/http/dto
 */
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import type { MailboxView } from '@openlinker/core/mailer';
import type { MailboxUsage } from '../../application/mailbox-usage';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class MailboxFieldsDto {
  @ApiProperty({ example: 'obsluga@ogrod24.pl' })
  @Transform(trim)
  @IsEmail()
  @MaxLength(254)
  fromAddress!: string;

  @ApiProperty({ example: 'Ogród24', description: 'Display name next to the address.' })
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  fromName!: string;

  @ApiPropertyOptional({ nullable: true })
  @Transform(trim)
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @IsEmail()
  replyTo?: string | null;

  @ApiProperty({ example: 'smtp.gmail.com' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(253)
  smtpHost!: string;

  @ApiProperty({ example: 587 })
  @IsInt()
  @Min(1)
  @Max(65535)
  smtpPort!: number;

  @ApiProperty({ description: 'true = implicit TLS (465)' })
  @IsBoolean()
  smtpSecure!: boolean;

  @ApiProperty({ example: 'obsluga@ogrod24.pl' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(254)
  smtpUser!: string;
}

export class CreateMailboxDto extends MailboxFieldsDto {
  @ApiProperty({ description: 'Stored encrypted; never returned.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  password!: string;
}

export class UpdateMailboxDto extends PartialType(MailboxFieldsDto) {
  @ApiPropertyOptional({ description: 'Absent keeps the stored password.' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  password?: string;
}

export class SetAccountMailboxDto {
  @ApiProperty({ nullable: true, description: 'The mailbox for OpenLinker account emails.' })
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  mailboxId!: string | null;
}

class MailboxRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

class MailboxRuleRefDto extends MailboxRefDto {
  @ApiProperty({ description: 'The automation trigger the rule fires on.' }) trigger!: string;
}

export class MailboxUsageDto {
  @ApiProperty() account!: boolean;
  @ApiProperty({ type: [MailboxRefDto] }) connections!: MailboxRefDto[];
  @ApiProperty({ type: [MailboxRuleRefDto] }) rules!: MailboxRuleRefDto[];
}

export class MailboxResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() fromAddress!: string;
  @ApiProperty() fromName!: string;
  @ApiProperty({ nullable: true, type: String }) replyTo!: string | null;
  @ApiProperty() smtpHost!: string;
  @ApiProperty() smtpPort!: number;
  @ApiProperty() smtpSecure!: boolean;
  @ApiProperty() smtpUser!: string;
  @ApiProperty() passwordConfigured!: boolean;
  @ApiProperty({ nullable: true, type: String }) lastTestAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) lastTestError!: string | null;
  @ApiProperty({ type: MailboxUsageDto }) usage!: MailboxUsageDto;

  static from(view: MailboxView, usage: MailboxUsage): MailboxResponseDto {
    return {
      id: view.id,
      fromAddress: view.fromAddress,
      fromName: view.fromName,
      replyTo: view.replyTo,
      smtpHost: view.smtpHost,
      smtpPort: view.smtpPort,
      smtpSecure: view.smtpSecure,
      smtpUser: view.smtpUser,
      passwordConfigured: view.passwordConfigured,
      lastTestAt: view.lastTestAt?.toISOString() ?? null,
      lastTestError: view.lastTestError,
      usage,
    };
  }
}

export class MailboxListResponseDto {
  @ApiProperty({ nullable: true, type: String }) accountMailboxId!: string | null;
  @ApiProperty({ type: [MailboxResponseDto] }) mailboxes!: MailboxResponseDto[];
}

export class MailboxTestResponseDto {
  @ApiProperty({ enum: ['sent', 'failed'] }) status!: 'sent' | 'failed';
  @ApiProperty() to!: string;
  @ApiProperty({ nullable: true, type: String }) message!: string | null;
  @ApiProperty({ type: MailboxResponseDto }) mailbox!: MailboxResponseDto;
}
