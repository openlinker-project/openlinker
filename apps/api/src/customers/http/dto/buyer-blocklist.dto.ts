/**
 * Buyer Blocklist DTOs (#3597)
 *
 * @module apps/api/src/customers/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDefined,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  BuyerBlocklistEntryTypeValues,
  type BuyerBlocklistEntryType,
} from '@openlinker/core/customers';

export class BuyerBlocklistAddressDto {
  @ApiProperty({ maxLength: 255 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  address1!: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  address2?: string;

  @ApiPropertyOptional({ maxLength: 128 })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  city?: string;

  @ApiProperty({ maxLength: 32 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  postcode!: string;

  @ApiProperty({ example: 'PL' })
  @Matches(/^[A-Za-z]{2}$/)
  countryIso2!: string;
}

export class AddBuyerBlocklistEntryDto {
  @ApiProperty({ enum: BuyerBlocklistEntryTypeValues })
  @IsIn(BuyerBlocklistEntryTypeValues)
  type!: BuyerBlocklistEntryType;

  @ApiPropertyOptional({
    maxLength: 320,
    description:
      'The email, phone or tax id. For `buyer-account` it is the NUMBER OF AN ORDER the buyer ' +
      'placed: OpenLinker reads the account from that order. Not used for `address`.',
  })
  @ValidateIf((dto: AddBuyerBlocklistEntryDto) => dto.type !== 'address')
  @IsString()
  @IsNotEmpty()
  @MaxLength(320)
  value?: string;

  @ApiPropertyOptional({ type: BuyerBlocklistAddressDto, description: 'Required for `address`.' })
  @ValidateIf((dto: AddBuyerBlocklistEntryDto) => dto.type === 'address')
  @IsDefined()
  @ValidateNested()
  @Type(() => BuyerBlocklistAddressDto)
  address?: BuyerBlocklistAddressDto;

  @ApiPropertyOptional({
    maxLength: 500,
    description:
      'Shown to whoever reviews a held order. Never put buyer data here. Cleared together with ' +
      'the value once the buyer-data erase period passes.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class BuyerAccountQueryDto {
  @ApiProperty({ description: 'The number of an order this buyer placed.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(320)
  orderNumber!: string;
}

export class BuyerAccountResponseDto {
  @ApiProperty()
  connectionId!: string;

  @ApiProperty({
    nullable: true,
    description: 'The account id, or null when this installation does not store buyer data.',
  })
  account!: string | null;
}

export class BuyerBlocklistEntryResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: BuyerBlocklistEntryTypeValues })
  type!: BuyerBlocklistEntryType;

  @ApiProperty({
    nullable: true,
    description: 
      'Null when this installation does not store buyer data, or once the buyer-data erase ' +
      'period passed; show `valueHash` instead.',
  })
  value!: string | null;

  @ApiProperty()
  valueHash!: string;

  @ApiProperty({ nullable: true, description: 'Set for `buyer-account`: the channel it belongs to.' })
  connectionId!: string | null;

  @ApiProperty({ nullable: true })
  reason!: string | null;

  @ApiProperty()
  addedByUsername!: string;

  @ApiProperty({ description: 'ISO 8601.' })
  createdAt!: string;
}
