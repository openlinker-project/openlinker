/**
 * Return photo metadata (#4624 E3). The bytes are served by their own route.
 *
 * @module apps/api/src/returns/dto
 */
import { ApiProperty } from '@nestjs/swagger';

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
