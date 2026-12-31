/**
 * Base Config Policy
 *
 * The one rule for reading `connection.config`: used by the shape validator, the
 * connection tester and the adapter factory, so they cannot disagree about what a
 * usable config is.
 *
 * @module libs/integrations/baselinker/src/domain/policies
 */
import type { BaselinkerResolvedConfig } from '../types/baselinker-config.types';

export interface BaselinkerConfigIssue {
  readonly path: string;
  readonly message: string;
}

export type BaselinkerConfigResult =
  | { readonly ok: true; readonly config: BaselinkerResolvedConfig }
  | { readonly ok: false; readonly issues: readonly BaselinkerConfigIssue[] };

const LANGUAGE = /^[a-z]{2}$/i;
/** A warehouse id as Base writes it in a stock map: its type, `_` and its number. */
export const BASELINKER_WAREHOUSE_ID = /^[a-z]+_\d+$/;
const DEFAULT_VARIANT_SEPARATOR = ',';

function positiveInteger(raw: unknown): number | null {
  if (typeof raw !== 'number' && !(typeof raw === 'string' && /^\s*\d+\s*$/.test(raw))) {
    return null;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function parseBaselinkerConfig(
  config: Record<string, unknown> | null | undefined,
): BaselinkerConfigResult {
  const issues: BaselinkerConfigIssue[] = [];

  const inventoryId = positiveInteger(config?.inventoryId);
  if (inventoryId === null) {
    issues.push({ path: 'inventoryId', message: 'must be the id of a Base catalogue' });
  }
  const priceGroupId = positiveInteger(config?.priceGroupId);
  if (priceGroupId === null) {
    issues.push({ path: 'priceGroupId', message: 'must be the id of a Base price group' });
  }

  const rawLanguage = config?.language;
  let language: string | null = null;
  if (rawLanguage !== undefined && rawLanguage !== null && rawLanguage !== '') {
    if (typeof rawLanguage === 'string' && LANGUAGE.test(rawLanguage.trim())) {
      language = rawLanguage.trim().toLowerCase();
    } else {
      issues.push({ path: 'language', message: 'must be a two-letter language code' });
    }
  }

  const rawSeparator = config?.variantSeparator;
  let variantSeparator = DEFAULT_VARIANT_SEPARATOR;
  if (typeof rawSeparator === 'string' && rawSeparator !== '') {
    // Not trimmed: ` - ` splits `blue-grey - M` where `-` would break it.
    variantSeparator = rawSeparator;
  } else if (rawSeparator !== undefined && rawSeparator !== null && rawSeparator !== '') {
    issues.push({ path: 'variantSeparator', message: 'must be text' });
  }

  const variantAxes = readAxisNames(config?.variantAxes);
  if (variantAxes === null) {
    issues.push({ path: 'variantAxes', message: 'must be a list of different, non-empty names' });
  }

  const rawWarehouse = config?.warehouseId;
  let warehouseId: string | null = null;
  if (rawWarehouse !== undefined && rawWarehouse !== null && rawWarehouse !== '') {
    if (typeof rawWarehouse === 'string' && BASELINKER_WAREHOUSE_ID.test(rawWarehouse.trim())) {
      warehouseId = rawWarehouse.trim();
    } else {
      issues.push({ path: 'warehouseId', message: 'must be the id of a Base warehouse, such as bl_206' });
    }
  }

  return inventoryId === null || priceGroupId === null || variantAxes === null || issues.length > 0
    ? { ok: false, issues }
    : {
        ok: true,
        config: { inventoryId, priceGroupId, language, variantSeparator, variantAxes, warehouseId },
      };
}

function readAxisNames(raw: unknown): string[] | null {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw) || !raw.every((name): name is string => typeof name === 'string')) {
    return null;
  }
  const names = raw.map((name) => name.trim());
  const different = new Set(names.map((name) => name.toLowerCase())).size === names.length;
  return different && !names.includes('') ? names : null;
}
