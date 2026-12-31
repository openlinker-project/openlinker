/**
 * Base Connection-Config Contribution
 *
 * The non-render half of the Base settings on the edit page: the price group, the
 * language, how variant names are read and the warehouse stock is read from. The
 * catalogue id is not editable here, because changing it on a connection with
 * products reports every one of them as deleted.
 *
 * An emptied language or warehouse is written as `null`, not as a deleted key: the
 * host submit merges `{ ...fresh.config, ...input.config }`, so a deleted key would
 * come back.
 *
 * @module plugins/baselinker
 */
import { z } from 'zod';
import type { ConnectionConfigContribution } from '../../shared/plugins';
import { readOptionalConfigString } from '../../shared/plugins';
import {
  BASELINKER_DEFAULT_VARIANT_SEPARATOR,
  BASELINKER_ID_PATTERN,
  BASELINKER_LANGUAGE_PATTERN,
  BASELINKER_WAREHOUSE_ID_PATTERN,
  baselinkerSchemaMessage,
  readVariantAxes,
  variantAxesSchema,
} from './baselinker-setup.schema';

declare module '../../shared/plugins/plugin.types' {
  interface PluginEditConnectionFields {
    /** `config.priceGroupId`, as the string a `<select>` holds. */
    baselinkerPriceGroupId?: string;
    /** `config.language`, `''` for the catalogue's default language. */
    baselinkerLanguage?: string;
    /** `config.variantAxes`, the list as `Colour, Size`. */
    baselinkerVariantAxes?: string;
    /** `config.variantSeparator`, spaces included. */
    baselinkerVariantSeparator?: string;
    /** `config.warehouseId`, `''` for the sum of every warehouse. */
    baselinkerWarehouseId?: string;
  }
}

/** A stored Base id (number or numeric string) as a string, `''` when unusable. */
export function readBaselinkerId(value: unknown): string {
  const text = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  return BASELINKER_ID_PATTERN.test(text) ? text : '';
}

// Annotated so TS keeps the excess-property check live (the KSeF precedent).
const baselinkerSchemaShape: ConnectionConfigContribution['schemaShape'] = {
  baselinkerPriceGroupId: z
    .string()
    .trim()
    .regex(BASELINKER_ID_PATTERN, baselinkerSchemaMessage('priceGroupRequired'))
    .optional(),
  baselinkerLanguage: z
    .string()
    .trim()
    .refine(
      (value) => value === '' || BASELINKER_LANGUAGE_PATTERN.test(value),
      baselinkerSchemaMessage('languageFormat')
    )
    .optional(),
  baselinkerVariantAxes: variantAxesSchema.optional(),
  baselinkerVariantSeparator: z.string().optional(),
  baselinkerWarehouseId: z
    .string()
    .trim()
    .refine(
      (value) => value === '' || BASELINKER_WAREHOUSE_ID_PATTERN.test(value),
      baselinkerSchemaMessage('warehouseFormat')
    )
    .optional(),
};

function applyBaselinkerConfig(
  config: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...config };

  const priceGroup = readOptionalConfigString(patch, 'baselinkerPriceGroupId');
  if (priceGroup !== undefined) {
    const id = readBaselinkerId(priceGroup);
    next.priceGroupId = id === '' ? null : Number(id);
  }
  const language = readOptionalConfigString(patch, 'baselinkerLanguage');
  if (language !== undefined) {
    const code = language.trim().toLowerCase();
    next.language = BASELINKER_LANGUAGE_PATTERN.test(code) ? code : null;
  }
  const variantAxes = readOptionalConfigString(patch, 'baselinkerVariantAxes');
  if (variantAxes !== undefined) {
    const names = readVariantAxes(variantAxes);
    next.variantAxes = names.length > 0 ? names : null;
  }
  const variantSeparator = readOptionalConfigString(patch, 'baselinkerVariantSeparator');
  if (variantSeparator !== undefined) {
    next.variantSeparator = variantSeparator === '' ? null : variantSeparator;
  }
  const warehouse = readOptionalConfigString(patch, 'baselinkerWarehouseId');
  if (warehouse !== undefined) {
    const id = warehouse.trim();
    next.warehouseId = BASELINKER_WAREHOUSE_ID_PATTERN.test(id) ? id : null;
  }
  return next;
}

export const baselinkerConnectionConfig: ConnectionConfigContribution = {
  schemaShape: baselinkerSchemaShape,
  readConfigToForm: (config) => ({
    baselinkerPriceGroupId: readBaselinkerId(config.priceGroupId),
    baselinkerLanguage: typeof config.language === 'string' ? config.language : '',
    baselinkerVariantAxes: Array.isArray(config.variantAxes) ? config.variantAxes.join(', ') : '',
    baselinkerVariantSeparator:
      typeof config.variantSeparator === 'string'
        ? config.variantSeparator
        : BASELINKER_DEFAULT_VARIANT_SEPARATOR,
    baselinkerWarehouseId: typeof config.warehouseId === 'string' ? config.warehouseId : '',
  }),
  applyToConfig: applyBaselinkerConfig,
};
