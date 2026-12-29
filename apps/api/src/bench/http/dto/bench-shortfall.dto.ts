/**
 * Request bodies for the packer's "cannot find the product" routes (#4364, #4365)
 *
 * No free text and no reason field: the server writes the sentence and fixes the
 * reason, so a packer cannot reach any other hold reason or type into an order.
 *
 * @module apps/api/src/bench/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, IsNotEmpty, IsString, MaxLength, Min } from 'class-validator';

export class PlaceBenchHoldDto {
  @ApiProperty({ description: 'The line of this parcel whose product cannot be found' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  workLineId!: string;

  @ApiProperty({ description: 'The parcel version the packer is looking at' })
  @IsInt()
  @Min(0)
  version!: number;
}

export class BenchOfficeNoteDto {
  @ApiProperty({ enum: ['product-not-found'], description: 'The only kind in v1' })
  @IsIn(['product-not-found'])
  kind!: 'product-not-found';

  @ApiProperty({ description: 'The line of this parcel whose product cannot be found' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  workLineId!: string;
}
