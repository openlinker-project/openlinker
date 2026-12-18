/**
 * Product Response DTO
 *
 * Response shape for a single product. Dates are serialised as ISO 8601 strings.
 * Variants and external IDs are optionally included in detail responses.
 *
 * @module apps/api/src/products/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ProductVariantResponseDto } from './product-variant-response.dto';
import { ExternalIdMappingDto } from './external-id-mapping.dto';
import { ProductListingsCoverageDto } from './product-listings-coverage.dto';

export class BundleComponentRefDto {
  @ApiProperty() variantId!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) name!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) sku!: string | null;
}

export class ProductBundleSummaryDto {
  @ApiProperty({ description: 'The bundle variant' }) variantId!: string;
  @ApiProperty() componentCount!: number;
  @ApiPropertyOptional({
    type: () => BundleComponentRefDto,
    nullable: true,
    description: 'The component that supports the fewest bundles; null when availability is unknown',
  })
  limitedBy!: BundleComponentRefDto | null;
  @ApiPropertyOptional({
    type: () => BundleComponentRefDto,
    nullable: true,
    description: 'The first component whose stock OpenLinker does not know; why availability is unknown',
  })
  unknownComponent!: BundleComponentRefDto | null;
}

export class ProductResponseDto {
  @ApiProperty({ description: 'Internal product ID' })
  id!: string;

  @ApiProperty({ description: 'Product name' })
  name!: string;

  @ApiPropertyOptional({ nullable: true, description: 'Product SKU' })
  sku!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Gross catalogue price (what a buyer pays in the master connection sales country, excluding promotions). Null when the master could not state a gross figure.',
  })
  price!: number | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'ISO 4217 currency code (e.g., PLN, EUR), resolved from the master catalog at sync time. Null when the adapter did not provide a currency.',
  })
  currency!: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Product description' })
  description!: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Product image URLs' })
  images!: string[] | null;

  @ApiPropertyOptional({
    nullable: true,
    type: [String],
    description:
      'Source-platform external category ids (#1034), populated at product sync. ' +
      'Drives the per-source-category mapping fallback in the bulk-offer wizard (#1522). ' +
      'Null until a sync populates it.',
  })
  categories!: string[] | null;

  @ApiPropertyOptional({
    type: 'array',
    items: {
      type: 'object',
      properties: { name: { type: 'string' }, value: { type: 'string' } },
    },
    description:
      'Source-platform product-level attributes (#1752), e.g. Brand / Material. ' +
      'Distinct from variant-distinguishing attributes. Absent until a sync populates it.',
  })
  features?: { name: string; value: string }[];

  @ApiPropertyOptional({
    type: 'array',
    items: {
      type: 'object',
      properties: { id: { type: 'string' }, name: { type: 'string' } },
    },
    description:
      "The master's own category path, root to leaf (source-shop category id + name). " +
      'Absent until a sync populates it, or when the master reports no path.',
  })
  categoryBreadcrumb?: { id: string; name: string }[];

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Neutral tax-rate code the shop stated (#2054): "23", "8", "5", "0", "zw", "np", "oo". ' +
      'null means the shop stated none — which, paired with a non-null taxRateReadAt, is a ' +
      'DIFFERENT fact from never having been asked.',
  })
  taxRate?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'ISO 3166-1 alpha-2 the rate was resolved against. Provenance only.',
  })
  taxRateCountry?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'When the shop was last asked for a rate (ISO 8601). null means NEVER — the only thing ' +
      'that separates "the shop has no rate" from "nobody has looked", and on the day this ' +
      'ships it is the whole catalogue.',
  })
  taxRateReadAt?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    enum: ['not-configured', 'ambiguous', 'unreadable'],
    description:
      'Why the shop named no rate (#2264), meaningful only when taxRateReadAt is set and ' +
      'taxRate is null. null means no reason was recorded, which is NOT "not-configured" ' +
      '(a real answer the shop gave). "ambiguous" is the case a plain taxRate:null cannot ' +
      'tell apart from a shop with none configured at all.',
  })
  taxRateUnknownReason?: string | null;

  @ApiProperty({ description: 'Creation timestamp (ISO 8601)' })
  createdAt!: string;

  @ApiProperty({ description: 'Last update timestamp (ISO 8601)' })
  updatedAt!: string;

  @ApiPropertyOptional({ type: [ProductVariantResponseDto], description: 'Product variants (detail only)' })
  variants?: ProductVariantResponseDto[];

  @ApiPropertyOptional({ type: [ExternalIdMappingDto], description: 'External platform identifiers (detail and list)' })
  externalIds?: ExternalIdMappingDto[];

  @ApiPropertyOptional({
    description:
      'Total available quantity summed across the product inventory rows (#1720, list only; zero-filled when the product has no inventory rows)',
  })
  totalAvailable?: number;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Units OpenLinker will promise for the product (#3621, list only): the sum of its variants\' global-scope available-to-promise, ' +
      'net of published reservation holds and with NO per-channel buffer applied. null means OpenLinker could not determine it ' +
      '(any variant unknown, or the product has no variants) and is NEVER a zero. Independent of totalAvailable, which is the raw master sum.',
  })
  availableToPromise?: number | null;

  @ApiPropertyOptional({
    enum: ['computed', 'authority', 'unknown'],
    description:
      'Where availableToPromise came from (#3621, list only). unknown is paired with a null availableToPromise.',
  })
  atpProvenance?: 'computed' | 'authority' | 'unknown';

  @ApiPropertyOptional({
    description: 'Total reserved quantity summed across the product inventory rows (#1720, list only)',
  })
  totalReserved?: number;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Most recent inventory write for the product (ISO 8601; #1720, list only). Null when the product has no inventory rows.',
  })
  stockUpdatedAt?: string | null;

  @ApiPropertyOptional({ description: 'Number of variants of the product (#1720, list only)' })
  variantCount?: number;

  @ApiPropertyOptional({ description: 'The product, or any of its variants, has packing steps (#4363, list only)' })
  hasPackingSteps?: boolean;

  @ApiPropertyOptional({
    type: [ProductListingsCoverageDto],
    description: 'Per-connection listed-variant counts (#1720, list only)',
  })
  listingsCoverage?: ProductListingsCoverageDto[];

  @ApiPropertyOptional({
    description:
      'Number of the product\'s variants deleted at the master (#1599, list only). 0 when none ' +
      'are stale; compare against variantCount to tell "some" apart from "all" (#2447).',
  })
  staleVariantCount?: number;

  @ApiPropertyOptional({
    type: () => ProductBundleSummaryDto,
    nullable: true,
    description:
      'Set when one of the product\'s variants is a bundle (#3624, list only): which variant, how many components, and which component limits or blocks its availability.',
  })
  bundle?: ProductBundleSummaryDto | null;

  @ApiPropertyOptional({
    description:
      'How many live bundles list one of this product\'s variants as a component (list only). Absent when the count could not be read; 0 means none.',
  })
  usedInBundlesCount?: number;
}
