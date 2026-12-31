/**
 * Base setup schema
 *
 * Zod schema and form-to-API mapping of the guided Base wizard, plus the rule
 * for a Base id the edit form shares. Ids travel through the form as strings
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

type SchemaKey = keyof ReturnType<typeof getBaselinkerMessages>['schema'];

/** Read at validation time, so the message follows the active language. */
export function baselinkerSchemaMessage(key: SchemaKey): { error: () => string } {
  return { error: () => getBaselinkerMessages().schema[key] };
}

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
});

export type BaselinkerSetupFormValues = z.input<typeof baselinkerSetupSchema>;
export type BaselinkerSetupFormSubmission = z.output<typeof baselinkerSetupSchema>;

export const BASELINKER_SETUP_DEFAULT_VALUES: BaselinkerSetupFormValues = {
  name: '',
  token: '',
  inventoryId: '',
  priceGroupId: '',
  language: '',
};

export function toCreateConnectionInput(
  values: BaselinkerSetupFormSubmission
): CreateConnectionInput {
  return {
    name: values.name,
    platformType: BASELINKER_PLATFORM_TYPE,
    adapterKey: BASELINKER_ADAPTER_KEY,
    credentials: { token: values.token },
    config: {
      inventoryId: Number(values.inventoryId),
      priceGroupId: Number(values.priceGroupId),
      ...(values.language ? { language: values.language } : {}),
    },
    enabledCapabilities: ['ProductMaster'],
  };
}
