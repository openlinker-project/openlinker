/**
 * Base Catalogue Picker DTOs
 *
 * The setup wizard sends the API token the operator just pasted, because no
 * connection exists yet. The token is used for the two reads and not stored.
 *
 * @module apps/api/src/integrations/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import type {
  BaselinkerCatalogueOption,
  BaselinkerPriceGroupOption,
  BaselinkerWarehouseOption,
} from '@openlinker/integrations-baselinker';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class BaselinkerCataloguesRequestDto {
  @ApiProperty({
    description: 'API token of the Base account. Used for this read only, never stored.',
  })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  token!: string;
}

export class BaselinkerPriceGroupDto implements BaselinkerPriceGroupOption {
  @ApiProperty({ example: '105' })
  id!: string;

  @ApiProperty({ example: 'Default' })
  name!: string;

  @ApiProperty({ type: String, nullable: true, example: 'PLN' })
  currency!: string | null;
}

export class BaselinkerWarehouseDto implements BaselinkerWarehouseOption {
  @ApiProperty({ example: 'bl_206', description: 'As Base names it in a stock map' })
  id!: string;

  @ApiProperty({ example: 'Default', description: 'The id when Base names no warehouse for it' })
  name!: string;

  @ApiProperty()
  isDefault!: boolean;
}

export class BaselinkerCatalogueDto implements BaselinkerCatalogueOption {
  @ApiProperty({ example: '307' })
  id!: string;

  @ApiProperty({ example: 'Default' })
  name!: string;

  @ApiProperty()
  isDefault!: boolean;

  @ApiProperty({ type: [String], example: ['pl', 'en'] })
  languages!: readonly string[];

  @ApiProperty({ type: String, nullable: true, example: 'pl' })
  defaultLanguage!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '105' })
  defaultPriceGroupId!: string | null;

  @ApiProperty({
    type: [BaselinkerPriceGroupDto],
    description: 'Only the price groups enabled in this catalogue',
  })
  priceGroups!: readonly BaselinkerPriceGroupDto[];

  @ApiProperty({
    type: [BaselinkerWarehouseDto],
    description: 'The warehouses this catalogue keeps stock in',
  })
  warehouses!: readonly BaselinkerWarehouseDto[];
}

export class BaselinkerCataloguesResponseDto {
  @ApiProperty({ type: [BaselinkerCatalogueDto], description: 'The default catalogue first' })
  catalogues!: BaselinkerCatalogueDto[];
}
