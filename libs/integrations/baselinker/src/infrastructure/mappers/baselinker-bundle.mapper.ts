/**
 * Base Bundle Mapper
 *
 * Pure mapping of a Base bundle onto `ExternalBundleComposition` (#4770, ADR-083).
 * Base keeps the composition on the bundle row as `bundle_products`: units by the
 * component's Base id. Measured on a live catalogue on 2026-12-31 (100 bundles, 2 to 3
 * components, 1 to 3 units each): a component is a product without variants or one
 * variant, never a product with variants and never another bundle.
 *
 * Each component is expressed the way the product sync keys its variant mappings:
 * a variant by its own id under its main product, a product without variants by its
 * synthetic variant `product:<id>`. Mapping those to OpenLinker variants is core's job.
 *
 * A component OpenLinker cannot use as Base states it makes the whole bundle
 * unreadable, with every such component named:
 *   - Base did not return it (deleted),
 *   - it is a product with variants, so Base names no variant,
 *   - it is a bundle itself,
 *   - its id or its quantity is not a positive whole number.
 *
 * @module libs/integrations/baselinker/src/infrastructure/mappers
 */
import type { ExternalBundleComponent } from '@openlinker/core/products';

import { baselinkerEntries, parseBaselinkerNumber } from '../../domain/policies/baselinker-wire.policy';
import type { BaselinkerProduct } from '../../domain/types/baselinker-api.types';
import type { BaselinkerBundleRead } from '../../domain/types/baselinker-bundle.types';
import { baselinkerVariantIds, isMainProduct } from '../readers/baselinker-product.reader';
import { buildSyntheticVariantExternalId } from './baselinker-product.mapper';

const NUMERIC_ID = /^\d+$/;

export function isBaselinkerBundle(row: BaselinkerProduct): boolean {
  return row.is_bundle === true && baselinkerEntries(row.bundle_products).length > 0;
}

/** The Base ids the bundle lists, to read their rows before mapping. */
export function baselinkerBundleComponentIds(row: BaselinkerProduct): string[] {
  return baselinkerEntries(row.bundle_products)
    .map(([id]) => id)
    .filter((id) => NUMERIC_ID.test(id));
}

/**
 * @param components the rows of the listed components that Base returned
 */
export function mapBaselinkerBundle(
  bundle: BaselinkerProduct,
  components: ReadonlyMap<string, BaselinkerProduct>,
): BaselinkerBundleRead {
  if (!isBaselinkerBundle(bundle)) {
    return { kind: 'not-a-bundle' };
  }
  const mapped: ExternalBundleComponent[] = [];
  const faults: Array<{ id: string; reason: string }> = [];
  for (const [id, rawQuantity] of baselinkerEntries(bundle.bundle_products)) {
    const quantity = parseBaselinkerNumber(rawQuantity);
    if (!NUMERIC_ID.test(id)) {
      faults.push({ id, reason: 'is not a Base product id' });
      continue;
    }
    if (quantity === undefined || !Number.isInteger(quantity) || quantity <= 0) {
      faults.push({ id, reason: `has quantity ${String(rawQuantity)}, not a positive whole number` });
      continue;
    }
    const row = components.get(id);
    if (row === undefined) {
      faults.push({ id, reason: 'is not in the Base catalogue' });
    } else if (row.is_bundle === true) {
      faults.push({ id, reason: 'is a bundle itself' });
    } else if (isMainProduct(row) && baselinkerVariantIds(row).length > 0) {
      faults.push({ id, reason: 'is a product with variants, and Base names no variant' });
    } else {
      mapped.push(toComponent(id, row, quantity));
    }
  }
  if (faults.length > 0) {
    return {
      kind: 'unreadable',
      componentIds: faults.map((fault) => fault.id),
      detail: faults.map((fault) => `component ${fault.id} ${fault.reason}`).join('; '),
    };
  }
  return { kind: 'bundle', composition: { components: mapped } };
}

function toComponent(id: string, row: BaselinkerProduct, quantity: number): ExternalBundleComponent {
  return isMainProduct(row)
    ? { externalProductId: id, externalVariantId: buildSyntheticVariantExternalId(id), quantity }
    : { externalProductId: String(row.parent_id), externalVariantId: id, quantity };
}
