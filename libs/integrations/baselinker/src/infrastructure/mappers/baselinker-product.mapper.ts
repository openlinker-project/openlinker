/**
 * Base Product Mapper
 *
 * Pure mapping of a Base product row onto OpenLinker's `Product` and
 * `ProductVariant`. Verified against a live catalogue on 2026-12-29:
 *
 *   - A PRICE of `0` is what Base stores when nobody entered one, and it cannot be
 *     told apart from a free product. It is read as "no price": a price group with
 *     no prices would otherwise send a whole catalogue to the shops for nothing.
 *   - A VARIANT asked for by its own id answers with its own photos and features
 *     when it has them, and with the main product's when it has none. Only what
 *     differs from the main product is the variant's own. What tells the variants
 *     apart is decided for the whole product, see `baselinker-variant-axes.policy`.
 *   - A variant's own WEIGHT and SIZE read `0` even when the main product states
 *     them, so those fall back to the main product.
 *
 * @module libs/integrations/baselinker/src/infrastructure/mappers
 */
import type { Product, ProductVariant } from '@openlinker/core/products';

import {
  baselinkerEntries,
  nonBlank,
  parsePositiveBaselinkerNumber,
} from '../../domain/policies/baselinker-wire.policy';
import {
  resolveBaselinkerVariantAttributes,
  type BaselinkerNamedRow,
} from '../../domain/policies/baselinker-variant-axes.policy';
import type { BaselinkerMap, BaselinkerNumber, BaselinkerProduct } from '../../domain/types/baselinker-api.types';
import type { BaselinkerResolvedConfig } from '../../domain/types/baselinker-config.types';

/** Marks the one variant of a product that has none in Base (the PrestaShop / WooCommerce convention). */
const SYNTHETIC_VARIANT_PREFIX = 'product:';

/** Feature names core reads the manufacturer from; a product that has one gets no second. */
const MANUFACTURER_FEATURE_NAMES: ReadonlySet<string> = new Set([
  'manufacturer',
  'brand',
  'marka',
  'producent',
]);

export interface BaselinkerMapContext {
  readonly priceGroupId: number;
  readonly language: string | null;
  readonly currency: string | null;
}

export function buildSyntheticVariantExternalId(externalProductId: string): string {
  return `${SYNTHETIC_VARIANT_PREFIX}${externalProductId}`;
}

/** `name|de` when the connection reads German and it is filled in, else the catalogue default `name`. */
function readTextField(raw: BaselinkerProduct, field: string, language: string | null): unknown {
  const fields = new Map(baselinkerEntries(raw.text_fields));
  const localised = language === null ? undefined : fields.get(`${field}|${language}`);
  return localised === undefined || localised === null || localised === ''
    ? fields.get(field)
    : localised;
}

export function baselinkerProductName(raw: BaselinkerProduct, language: string | null): string | null {
  return nonBlank(readTextField(raw, 'name', language));
}

/** `{ name: value }` in Base's order, blanks left out. */
function readFeatures(raw: BaselinkerProduct, language: string | null): Map<string, string> {
  const features = new Map<string, string>();
  const stored = readTextField(raw, 'features', language) as BaselinkerMap<unknown> | undefined;
  for (const [rawName, rawValue] of baselinkerEntries(stored)) {
    const name = nonBlank(rawName);
    const value = nonBlank(rawValue);
    if (name !== null && value !== null) {
      features.set(name, value);
    }
  }
  return features;
}

/** Photo URLs in gallery order. Base keys them by position; the order in the JSON is not relied on. */
function readImages(raw: BaselinkerProduct): string[] {
  const urls = baselinkerEntries(raw.images)
    .map(([position, url]) => ({ position: Number(position), url: nonBlank(url) }))
    .filter((image): image is { position: number; url: string } => image.url !== null)
    .sort((a, b) => a.position - b.position)
    .map((image) => image.url);
  return [...new Set(urls)];
}

function readPrice(
  prices: BaselinkerMap<BaselinkerNumber> | undefined,
  priceGroupId: number,
): number | undefined {
  const entry = baselinkerEntries(prices).find(([id]) => id === String(priceGroupId));
  return parsePositiveBaselinkerNumber(entry?.[1]);
}

/** Kilograms and centimetres in, the neutral grams and millimetres out. */
function readPhysicalData(
  own: BaselinkerProduct,
  parent?: BaselinkerProduct,
): Partial<Pick<ProductVariant, 'weight' | 'weightGrams' | 'lengthMm' | 'widthMm' | 'heightMm'>> {
  const read = (field: 'weight' | 'length' | 'width' | 'height'): number | undefined =>
    parsePositiveBaselinkerNumber(own[field]) ?? parsePositiveBaselinkerNumber(parent?.[field]);
  const weight = read('weight');
  const length = read('length');
  const width = read('width');
  const height = read('height');
  return {
    ...(weight === undefined ? {} : { weight, weightGrams: Math.round(weight * 1000) }),
    ...(length === undefined ? {} : { lengthMm: Math.round(length * 10) }),
    ...(width === undefined ? {} : { widthMm: Math.round(width * 10) }),
    ...(height === undefined ? {} : { heightMm: Math.round(height * 10) }),
  };
}

export function mapBaselinkerProduct(
  raw: BaselinkerProduct,
  externalId: string,
  ctx: BaselinkerMapContext,
  manufacturer: string | null,
): Omit<Product, 'id'> {
  const sku = nonBlank(raw.sku);
  const images = readImages(raw);
  const weight = parsePositiveBaselinkerNumber(raw.weight);
  const features = [...readFeatures(raw, ctx.language)].map(([name, value]) => ({ name, value }));
  const namesManufacturer = features.some((feature) =>
    MANUFACTURER_FEATURE_NAMES.has(feature.name.toLowerCase()),
  );
  if (manufacturer !== null && !namesManufacturer) {
    features.push({ name: ctx.language === 'pl' ? 'Producent' : 'Manufacturer', value: manufacturer });
  }

  return {
    name: baselinkerProductName(raw, ctx.language) ?? sku ?? `product-${externalId}`,
    sku,
    price: readPrice(raw.prices, ctx.priceGroupId) ?? null,
    currency: ctx.currency,
    description: nonBlank(readTextField(raw, 'description', ctx.language)),
    images: images.length > 0 ? images : null,
    features,
    ...(raw.category_id ? { categories: [String(raw.category_id)] } : {}),
    ...(weight === undefined ? {} : { weight }),
  };
}

/** The variant of a product that has none in Base: the product itself is what is sold. */
export function mapBaselinkerSimpleVariant(
  raw: BaselinkerProduct,
  productId: string,
  ctx: BaselinkerMapContext,
): Omit<ProductVariant, 'id'> {
  return toVariant(raw, productId, ctx, { attributes: null, images: null });
}

/** The attributes that tell the variants of one product apart, by variant id. */
export function mapBaselinkerVariantAttributes(
  parent: BaselinkerProduct,
  rows: ReadonlyMap<string, BaselinkerProduct>,
  language: string | null,
  config: Pick<BaselinkerResolvedConfig, 'variantSeparator' | 'variantAxes'>,
): Map<string, Record<string, string> | null> {
  const named = (raw: BaselinkerProduct): BaselinkerNamedRow => ({
    name: baselinkerProductName(raw, language),
    features: readFeatures(raw, language),
  });
  return resolveBaselinkerVariantAttributes(
    named(parent),
    new Map([...rows].map(([id, raw]) => [id, named(raw)])),
    {
      separator: config.variantSeparator,
      axes: config.variantAxes,
      fallbackAxis: language === 'pl' ? 'Wariant' : 'Variant',
    },
  );
}

/** One Base variant, read by its own id. */
export function mapBaselinkerVariant(
  raw: BaselinkerProduct,
  parent: BaselinkerProduct,
  productId: string,
  ctx: BaselinkerMapContext,
  attributes: Record<string, string> | null,
): Omit<ProductVariant, 'id'> {
  const images = readImages(raw);
  const parentImages = readImages(parent);
  const inherited =
    images.length === parentImages.length && images.every((url, i) => url === parentImages[i]);

  return toVariant(
    raw,
    productId,
    ctx,
    {
      attributes,
      images: images.length > 0 && !inherited ? images : null,
    },
    parent,
  );
}

function toVariant(
  raw: BaselinkerProduct,
  productId: string,
  ctx: BaselinkerMapContext,
  own: Pick<ProductVariant, 'attributes' | 'images'>,
  parent?: BaselinkerProduct,
): Omit<ProductVariant, 'id'> {
  const ean = nonBlank(raw.ean);
  const price = readPrice(raw.prices, ctx.priceGroupId);
  return {
    productId,
    sku: nonBlank(raw.sku),
    ean,
    gtin: ean,
    ...own,
    ...(price === undefined ? {} : { price }),
    ...readPhysicalData(raw, parent),
  };
}
