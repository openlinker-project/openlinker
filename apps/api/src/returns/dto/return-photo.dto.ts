/**
 * Return photo metadata (#4624 E3). The bytes are served by their own route.
 *
 * @module apps/api/src/returns/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class ReturnPhotoResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  returnLineId!: string;

  @ApiProperty({ example: 'image/jpeg' })
  contentType!: string;

  @ApiProperty()
  byteSize!: number;

  @ApiProperty({ description: 'ISO 8601.' })
  createdAt!: string;
}

/** #4624 E3: `GET /returns/lookup?code=`. */
export class ReturnLookupQueryDto {
  @ApiProperty({ description: 'What the scanner read off the parcel label.', example: 'A-4471-Z1' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  code!: string;
}

export class ReturnLookupMatchDto {
  @ApiProperty()
  returnId!: string;

  @ApiProperty({ enum: ['id', 'return-id', 'reference', 'waybill', 'sku', 'ean'] })
  matchedBy!: 'id' | 'return-id' | 'reference' | 'waybill' | 'sku' | 'ean';
}
