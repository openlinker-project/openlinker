/**
 * Category Parameter Values Query DTO (#4616)
 *
 * Validates the value search for a parameter whose list is too long to send
 * (`valueSearch: true`). `limit` arrives as a string, so it is coerced; a
 * query shorter than two characters would match most of a list of tens of
 * thousands of entries, so it is refused.
 *
 * @module apps/api/src/listings/http/dto
 */
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

/** Below this, a query is noise rather than a search. Mirrored by the FE. */
export const PARAMETER_VALUE_SEARCH_MIN_QUERY_LENGTH = 2;
/** Most entries one search returns. */
export const PARAMETER_VALUE_SEARCH_MAX_LIMIT = 50;

export class CategoryParameterValuesQueryDto {
  @IsString()
  @MinLength(PARAMETER_VALUE_SEARCH_MIN_QUERY_LENGTH)
  @MaxLength(200)
  query!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PARAMETER_VALUE_SEARCH_MAX_LIMIT)
  limit?: number;
}
