/**
 * Base setup schema
 *
 * Zod schema and form-to-API mapping of the guided Base wizard, plus the rules
 * for a Base id and the variant axes the edit form shares. Ids travel through the form as strings
 * (`<select>` values) and are saved as the numbers Base uses.
 *
 * @module plugins/baselinker
 */
import { z } from 'zod';
import type { CreateConnectionInput } from '../../features/connections';
import { getBaselinkerMessages } from './messages';

export const BASELINKER_PLATFORM_TYPE = 'baselinker';
export const BASELINKER_ADAPTER_KEY = 'baselinker.api.v1';

export const BASELINKER_ID_PATTERN = /^[1-9]\d*$/;
export const BASELINKER_LANGUAGE_PATTERN = /^[a-z]{2}$/i;
/** A Base warehouse as a stock map names it: its type, `_` and its number (`bl_206`). */
export const BASELINKER_WAREHOUSE_ID_PATTERN = /^[a-z]+_\d+$/;
/** What the adapter splits variant names by when the connection does not say. */
export const BASELINKER_DEFAULT_VARIANT_SEPARATOR = ',';

type SchemaKey = keyof ReturnType<typeof getBaselinkerMessages>['schema'];

/** Read at validation time, so the message follows the active language. */
export function baselinkerSchemaMessage(key: SchemaKey): { error: () => string } {
  return { error: () => getBaselinkerMessages().schema[key] };
}

/** `Colour, Size` as the list that is saved. */
export function readVariantAxes(text: string): string[] {
  return text
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
}

export const variantAxesSchema = z.string().refine((text) => {
  const names = readVariantAxes(text).map((name) => name.toLowerCase());
  return new Set(names).size === names.length;
}, baselinkerSchemaMessage('variantAxesUnique'));

export const baselinkerSetupSchema = z.object({
  name: z.string().trim().min(1, baselinkerSchemaMessage('nameRequired')),
  token: z.string().trim().min(1, baselinkerSchemaMessage('tokenRequired')),
  inventoryId: z
    .string()
    .regex(BASELINKER_ID_PATTERN, baselinkerSchemaMessage('catalogueRequired')),
  priceGroupId: z
    .string()
    .regex(BASELINKER_ID_PATTERN, baselinkerSchemaMessage('priceGroupRequired')),
  language: z.string(),
  variantAxes: variantAxesSchema,
  variantSeparator: z.string(),
  /** `''`: the sum of every warehouse of the catalogue. */
  warehouseId: z
    .string()
    .refine(
      (value) => value === '' || BASELINKER_WAREHOUSE_ID_PATTERN.test(value),
      baselinkerSchemaMessage('warehouseFormat')
    ),
  /** Turns on `InventoryMaster`: OpenLinker follows the stock of this warehouse. */
  followStock: z.boolean(),
});

export type BaselinkerSetupFormValues = z.input<typeof baselinkerSetupSchema>;
export type BaselinkerSetupFormSubmission = z.output<typeof baselinkerSetupSchema>;

export const BASELINKER_SETUP_DEFAULT_VALUES: BaselinkerSetupFormValues = {
  name: '',
  token: '',
  inventoryId: '',
  priceGroupId: '',
  language: '',
  variantAxes: '',
  variantSeparator: BASELINKER_DEFAULT_VARIANT_SEPARATOR,
  warehouseId: '',
  followStock: false,
};

export function toCreateConnectionInput(
  values: BaselinkerSetupFormSubmission
): CreateConnectionInput {
  const variantAxes = readVariantAxes(values.variantAxes);
  return {
    name: values.name,
    platformType: BASELINKER_PLATFORM_TYPE,
    adapterKey: BASELINKER_ADAPTER_KEY,
    credentials: { token: values.token },
    config: {
      inventoryId: Number(values.inventoryId),
      priceGroupId: Number(values.priceGroupId),
      ...(values.language ? { language: values.language } : {}),
      ...(variantAxes.length > 0
        ? {
            variantAxes,
            variantSeparator: values.variantSeparator || BASELINKER_DEFAULT_VARIANT_SEPARATOR,
          }
        : {}),
      ...(values.warehouseId ? { warehouseId: values.warehouseId } : {}),
    },
    enabledCapabilities: values.followStock
      ? ['ProductMaster', 'InventoryMaster']
      : ['ProductMaster'],
  };
}
