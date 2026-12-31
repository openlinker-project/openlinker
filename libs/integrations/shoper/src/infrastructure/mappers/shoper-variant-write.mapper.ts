/**
 * Shoper Variant Write Mapper (#4731)
 *
 * Pure rules for writing a product with choices to Shoper: which axis and value
 * a variant stands for, which existing option group can carry those axes, which
 * value of an option a text means, and the body of a variant stock row. No I/O.
 *
 * Shoper's model (Shoper's OpenAPI, published in the official PHP SDK; the stock
 * row shape also checked live): a product is bound to ONE option group
 * (`products.group_id`), the group holds options (`options.group_id`), an option
 * holds values (`option-values.option_id`), and each variant is a stock row with
 * `extended: 1` whose `options` names one value per stock option of the group.
 *
 * Names and values are compared after trimming, collapsing spaces and folding
 * case, so "Rozmiar" in the catalogue finds "rozmiar " in the shop. Several
 * matches resolve to the lowest id, the rule the category provisioner uses.
 *
 * @module libs/integrations/shoper/src/infrastructure/mappers
 */
import type { PublishProductCommand, PublishProductVariantGroup } from '@openlinker/core/listings';

import type { ShoperOption } from '../../domain/types/shoper-api.types';
import type {
  ShoperVariantChoice,
  ShoperVariantStockFields,
} from '../../domain/types/shoper-variant-write.types';
import type { ShoperOptionEntry } from '../shop-context/shoper-option-table.provider';
import { translatedText } from './shoper-product.mapper';

/** Option types that can make stock rows (Shoper's OpenAPI: `stock` is "only for select, radio, color"). */
const STOCK_OPTION_TYPES: ReadonlySet<string> = new Set(['select', 'radio', 'color']);

const SHOPER_NUMERIC_ID = /^\d+$/;

/** The comparison form of a name or value. */
export function normalizeShoperOptionText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pl-PL');
}

export type ShoperVariantChoicesRead =
  | { readonly ok: true; readonly choices: readonly ShoperVariantChoice[] }
  | { readonly ok: false; readonly problem: string };

/**
 * The axis and value this variant stands for, one per axis the product's
 * siblings share (`groupAttributeValues`, in its order). A variant that has no
 * value for an axis, or two axes that compare equal, cannot be written: Shoper
 * needs one value per stock option on every row.
 */
export function readShoperVariantChoices(group: PublishProductVariantGroup): ShoperVariantChoicesRead {
  const axes = Object.keys(group.groupAttributeValues ?? {})
    .map((axis) => axis.trim())
    .filter((axis) => axis.length > 0);
  if (axes.length === 0) {
    return { ok: false, problem: 'the variants of this product report no choice that tells them apart' };
  }
  const seenAxes = new Set<string>();
  for (const axis of axes) {
    const key = normalizeShoperOptionText(axis);
    if (seenAxes.has(key)) {
      return { ok: false, problem: `two choices of this product are both named "${axis}"` };
    }
    seenAxes.add(key);
  }

  const own = new Map<string, string>();
  for (const attribute of group.attributes ?? []) {
    const key = normalizeShoperOptionText(attribute.name ?? '');
    const value = (attribute.value ?? '').trim();
    if (key.length > 0 && value.length > 0 && !own.has(key)) {
      own.set(key, value);
    }
  }

  const choices: ShoperVariantChoice[] = [];
  const missing: string[] = [];
  for (const axis of axes) {
    const value = own.get(normalizeShoperOptionText(axis));
    if (value === undefined) {
      missing.push(axis);
    } else {
      choices.push({ axis, value });
    }
  }
  if (missing.length > 0) {
    return { ok: false, problem: `this variant has no value for ${missing.map((m) => `"${m}"`).join(', ')}` };
  }
  return { ok: true, choices };
}

/** The option's name in the shop language (else any language), or `null`. */
export function readShoperOptionName(option: ShoperOption, language: string): string | null {
  return translatedText(option.translations ?? {}, 'name', language);
}

function readFlag(value: string | number | boolean | null | undefined): boolean {
  return value === true || value === 1 || value === '1';
}

/** Whether the option makes stock rows: `stock` is on and the type is one that can. */
export function isShoperStockOption(option: ShoperOption): boolean {
  if (!readFlag(option.stock)) {
    return false;
  }
  const type = option.type;
  return type === undefined || type === null || STOCK_OPTION_TYPES.has(String(type));
}

/** The options of the shop, by option group id. Options without a readable group are left out. */
export function groupShoperOptions(options: readonly ShoperOption[]): Map<string, ShoperOption[]> {
  const groups = new Map<string, ShoperOption[]>();
  for (const option of options) {
    const groupId = option.group_id === undefined || option.group_id === null ? '' : String(option.group_id);
    if (!SHOPER_NUMERIC_ID.test(groupId) || groupId === '0') {
      continue;
    }
    const bucket = groups.get(groupId);
    if (bucket === undefined) {
      groups.set(groupId, [option]);
    } else {
      bucket.push(option);
    }
  }
  return groups;
}

export type ShoperOptionGroupMatch =
  | { readonly ok: true; readonly optionIdByAxis: ReadonlyMap<string, string> }
  | { readonly ok: false; readonly problem: string };

/**
 * Whether one option group carries exactly these axes: one stock option per
 * axis and NO other option. An extra option is refused too, a stock option
 * because every row would lack a value for it, any other because the product
 * would show an add-on nobody chose.
 */
export function matchShoperOptionGroup(
  groupOptions: readonly ShoperOption[],
  choices: readonly ShoperVariantChoice[],
  language: string,
): ShoperOptionGroupMatch {
  const byName = new Map<string, ShoperOption[]>();
  for (const option of groupOptions) {
    const name = readShoperOptionName(option, language);
    const key = name === null ? '' : normalizeShoperOptionText(name);
    byName.set(key, [...(byName.get(key) ?? []), option]);
  }

  const names = groupOptions.map((o) => `"${readShoperOptionName(o, language) ?? o.option_id}"`).join(', ');
  const optionIdByAxis = new Map<string, string>();
  for (const { axis } of choices) {
    const found = byName.get(normalizeShoperOptionText(axis)) ?? [];
    if (found.length !== 1) {
      return {
        ok: false,
        problem:
          found.length === 0
            ? `it has no option named "${axis}" (its options: ${names || 'none'})`
            : `it has ${found.length} options named "${axis}"`,
      };
    }
    if (!isShoperStockOption(found[0])) {
      return { ok: false, problem: `its option "${axis}" does not make variants (it is not a stock option)` };
    }
    optionIdByAxis.set(normalizeShoperOptionText(axis), String(found[0].option_id));
  }
  if (groupOptions.length !== choices.length) {
    return { ok: false, problem: `it has other options besides the product's choices (its options: ${names})` };
  }
  return { ok: true, optionIdByAxis };
}

/** The lowest-id option group that carries exactly these axes, or `null`. */
export function findShoperOptionGroup(
  options: readonly ShoperOption[],
  choices: readonly ShoperVariantChoice[],
  language: string,
): { readonly groupId: string; readonly optionIdByAxis: ReadonlyMap<string, string> } | null {
  const matches: Array<{ groupId: string; optionIdByAxis: ReadonlyMap<string, string> }> = [];
  for (const [groupId, groupOptions] of groupShoperOptions(options)) {
    const match = matchShoperOptionGroup(groupOptions, choices, language);
    if (match.ok) {
      matches.push({ groupId, optionIdByAxis: match.optionIdByAxis });
    }
  }
  matches.sort((a, b) => Number(a.groupId) - Number(b.groupId));
  return matches[0] ?? null;
}

/** The lowest-id value of an option whose text is `text`, or `null`. */
export function findShoperOptionValue(entry: ShoperOptionEntry, text: string, language: string): string | null {
  const wanted = normalizeShoperOptionText(text);
  const ids: string[] = [];
  for (const [valueId, value] of entry.values) {
    const own = translatedText(value.translations ?? {}, 'value', language);
    if (own !== null && normalizeShoperOptionText(own) === wanted) {
      ids.push(valueId);
    }
  }
  ids.sort((a, b) => Number(a) - Number(b));
  return ids[0] ?? null;
}

/** The name of an option group the publisher creates for these axes. */
export function shoperOptionGroupName(choices: readonly ShoperVariantChoice[]): string {
  return choices.map((c) => c.axis).join(' / ');
}

/**
 * A stock row's `options` as `option_id -> ovalue_id`, or `null` when it is not
 * an object of ids. Accepts string and number ids: the live shop answered
 * strings, Shoper's OpenAPI describes numbers. `[]` (PHP's empty array) is an
 * empty map.
 */
export function readShoperStockOptionMap(options: unknown): Map<string, string> | null {
  if (options === null || options === undefined) {
    return new Map();
  }
  if (Array.isArray(options)) {
    return options.length === 0 ? new Map() : null;
  }
  if (typeof options !== 'object') {
    return null;
  }
  const map = new Map<string, string>();
  for (const [optionId, valueId] of Object.entries(options as Record<string, unknown>)) {
    const value = typeof valueId === 'number' || typeof valueId === 'string' ? String(valueId) : '';
    if (!SHOPER_NUMERIC_ID.test(optionId) || !SHOPER_NUMERIC_ID.test(value)) {
      return null;
    }
    map.set(optionId, value);
  }
  return map;
}

/** Whether a stock row's options are exactly the wanted choice. */
export function isSameShoperStockChoice(rowOptions: unknown, wanted: Readonly<Record<string, number>>): boolean {
  const row = readShoperStockOptionMap(rowOptions);
  if (row === null) {
    return false;
  }
  const wantedEntries = Object.entries(wanted);
  return row.size === wantedEntries.length && wantedEntries.every(([o, v]) => row.get(o) === String(v));
}

/** `1`/`0` for a readable active flag, `null` for anything else. */
export function readShoperActiveFlag(value: string | number | boolean | null | undefined): 0 | 1 | null {
  if (value === true || value === 1 || value === '1') {
    return 1;
  }
  if (value === false || value === 0 || value === '0') {
    return 0;
  }
  return null;
}

export interface ShoperVariantStockWriteRules {
  /** Write the stock level: on a row this call creates, or when the caller does not keep the shop's state. */
  readonly writeStock: boolean;
  /** With the multi-warehouse module on, `stock` is the sum of the warehouses and is never written. */
  readonly warehousesEnabled: boolean;
}

/**
 * The variant's own fields on its stock row: its price and weight (as its own
 * values, `price_type` / `weight_type` 1), SKU, EAN and, when allowed, its stock.
 * Only what the command carries is written.
 */
export function buildShoperVariantStockFields(
  cmd: PublishProductCommand,
  rules: ShoperVariantStockWriteRules,
): ShoperVariantStockFields {
  const fields: ShoperVariantStockFields = { price: cmd.price.amount, price_type: 1 };
  if (rules.writeStock && !rules.warehousesEnabled) {
    fields.stock = cmd.stock;
  }
  if (cmd.sku !== undefined && cmd.sku.trim().length > 0) {
    fields.code = cmd.sku;
  }
  if (cmd.barcode !== undefined && cmd.barcode.trim().length > 0) {
    fields.ean = cmd.barcode;
  }
  if (cmd.weight !== undefined) {
    fields.weight = cmd.weight;
    fields.weight_type = 1;
  }
  return fields;
}
