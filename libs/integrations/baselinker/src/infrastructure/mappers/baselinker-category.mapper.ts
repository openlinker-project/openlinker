/**
 * Base Category Mapper
 *
 * Base sends categories as a flat list with `parent_id` (`0` for a root).
 *
 * @module libs/integrations/baselinker/src/infrastructure/mappers
 */
import type { Category } from '@openlinker/core/products';

import type { BaselinkerCategory } from '../../domain/types/baselinker-api.types';

/**
 * The categories from the root down to `leafId`, or `null` when the path cannot
 * be completed: a category is missing from the list, or the parents loop. Never a
 * shortened path, because a publisher would create its first node at the root.
 */
export function baselinkerCategoryPath(
  table: ReadonlyMap<string, BaselinkerCategory>,
  leafId: string,
): Category[] | null {
  const chain: BaselinkerCategory[] = [];
  const seen = new Set<string>();
  for (let id = leafId; id !== '0'; ) {
    const category = table.get(id);
    if (category === undefined || seen.has(id)) {
      return null;
    }
    seen.add(id);
    chain.unshift(category);
    id = String(category.parent_id);
  }
  return chain.map((category, depth) => toCategory(category, depth));
}

/** Every category of the catalogue. One whose path is broken is returned without a depth. */
export function baselinkerCategoryDirectory(
  table: ReadonlyMap<string, BaselinkerCategory>,
): Category[] {
  return [...table].map(([id, category]) => {
    const path = baselinkerCategoryPath(table, id);
    return toCategory(category, path === null ? undefined : path.length - 1);
  });
}

function toCategory(category: BaselinkerCategory, depth: number | undefined): Category {
  return {
    id: String(category.category_id),
    name: category.name,
    ...(String(category.parent_id) === '0' ? {} : { parentId: String(category.parent_id) }),
    ...(depth === undefined ? {} : { depth }),
  };
}
