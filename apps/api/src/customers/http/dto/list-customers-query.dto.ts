/**
 * List Customers Query DTO
 *
 * Query parameters for GET /customers. All fields are optional.
 *
 * @module apps/api/src/customers/http/dto
 */
import { IsOptional, IsString, IsInt, Min, Max, IsDateString } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginatedReadQueryDto } from '../../../common/dto/paginated-read-query.dto';

export class ListCustomersQueryDto extends PaginatedReadQueryDto {
  @ApiPropertyOptional({
    description: 'Case-insensitive search on emailHash, normalizedEmail, firstName, or lastName',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by last source connection ID' })
  @IsOptional()
  @IsString()
  lastSourceConnectionId?: string;

  @ApiPropertyOptional({
    description:
      'Only customers whose first order was placed at or after this instant (ISO 8601) - "new customers since" (#4552). Uses the earliest placement time across the customer\'s orders (creation time when the source sent none), not when OpenLinker first saw the customer; customers with no order are left out.',
    example: '2026-12-07T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  firstOrderFrom?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100, description: 'Page size' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ default: 0, minimum: 0, description: 'Number of items to skip' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number = 0;
}
