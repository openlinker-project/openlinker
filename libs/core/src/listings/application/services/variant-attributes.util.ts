/**
 * Variant Attributes Util
 *
 * Pure helpers over a variant's freeform `Record<string, string>` attributes.
 * `flattenAttributes` is shared by `OfferBuilderService` (#1065) and
 * `ProductPublishBuilderService` (#1836): the ordered `OfferVariantAttribute[]`
 * shape both the marketplace `OfferVariantGroup` and the shop
 * `PublishProductVariantGroup` grouping hints carry. `mergeSourceAttributes` is
 * what a shop publish projects (#4711).
 *
 * @module libs/core/src/listings/application/services
 */

import type { Product } from '@openlinker/core/products';
import type { OfferVariantAttribute } from '../../domain/types/offer-create.types';

/**
 * Flatten a variant's attribute map into a sorted, blank-filtered list. Sorted
 * by name so the flattened shape is deterministic regardless of object key
 * insertion order (stable command payloads across re-publishes).
 */
export function flattenAttributes(
  attributes: Record<string, string> | null
): OfferVariantAttribute[] {
  return Object.entries(attributes ?? {})
    .filter(([name, value]) => name.length > 0 && value.length > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, value]) => ({ name, value }));
}

/**
 * The product's features and the variant's attributes as one map. The variant wins
 * when both state the same name, compared without case, and keeps its own spelling.
 * A feature stated more than once (`Material: Cotton`, `Material: Wool`) keeps all of
 * its values, joined by a comma. Blanks are left out.
 */
export function mergeSourceAttributes(
  features: Product['features'],
  attributes: Record<string, string> | null
): Record<string, string> {
  const merged = new Map<string, { name: string; values: string[] }>();
  for (const feature of features ?? []) {
    const name = feature.name.trim();
    const value = feature.value.trim();
    if (name === '' || value === '') continue;
    const existing = merged.get(name.toLowerCase());
    if (!existing) {
      merged.set(name.toLowerCase(), { name, values: [value] });
    } else if (!existing.values.includes(value)) {
      existing.values.push(value);
    }
  }
  for (const { name, value } of flattenAttributes(attributes)) {
    if (value.trim() === '') continue;
    merged.set(name.trim().toLowerCase(), { name, values: [value] });
  }
  return Object.fromEntries([...merged.values()].map(({ name, values }) => [name, values.join(', ')]));
}
