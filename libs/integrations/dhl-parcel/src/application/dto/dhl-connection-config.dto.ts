/**
 * DHL Parcel Polska Connection Config DTO
 *
 * `class-validator` schema for the DHL `Connection.config` blob. Plugin-private:
 * only `DhlConnectionConfigShapeValidatorAdapter` reaches into it. `username` /
 * `password` are the secret half and are checked at adapter construction.
 *
 * @module libs/integrations/dhl-parcel/src/application/dto
 */
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { DhlEnvironmentValues, DhlLabelTypeValues } from '../../domain/types/dhl-config.types';

export class DhlSenderContactDto {
  @IsString()
  @IsOptional()
  company?: string;

  @IsString()
  @IsOptional()
  name?: string;

  @IsString()
  @IsNotEmpty()
  street!: string;

  @IsString()
  @IsNotEmpty()
  houseNumber!: string;

  @IsString()
  @IsOptional()
  apartmentNumber?: string;

  @IsString()
  @IsNotEmpty()
  city!: string;

  @IsString()
  @Matches(/^\d{2}-?\d{3}$/, { message: 'postalCode must be a Polish postal code (NN-NNN)' })
  postalCode!: string;

  @IsString()
  @Matches(/^\+?[\d\s-]{9,20}$/, { message: 'phone must contain at least 9 digits' })
  phone!: string;

  @IsEmail()
  @IsOptional()
  email?: string;
}

export class DhlConnectionConfigDto {
  @IsIn(DhlEnvironmentValues as readonly string[])
  environment!: (typeof DhlEnvironmentValues)[number];

  @IsString()
  @Matches(/^\d{7}$/, { message: 'accountNumber must be the 7-digit DHL customer number (SAP)' })
  accountNumber!: string;

  @ValidateNested()
  @Type(() => DhlSenderContactDto)
  @IsObject()
  senderAddress!: DhlSenderContactDto;

  @IsOptional()
  @IsIn(DhlLabelTypeValues as readonly string[])
  labelType?: (typeof DhlLabelTypeValues)[number];
}
