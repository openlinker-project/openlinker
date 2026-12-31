/**
 * Base Connection-Config Contribution
 *
 * The non-render half of the Base settings on the edit page: the price group and
 * the language. The catalogue id is not editable here, because changing it on a
 * connection with products reports every one of them as deleted.
 *
 * An emptied language is written as `null`, not as a deleted key: the host submit
 * merges `{ ...fresh.config, ...input.config }`, so a deleted key would come back.
 *
 * @module plugins/baselinker
 */
import { z } from 'zod';
import type { ConnectionConfigContribution } from '../../shared/plugins';
import { readOptionalConfigString } from '../../shared/plugins';
import {
  BASELINKER_ID_PATTERN,
  BASELINKER_LANGUAGE_PATTERN,
  baselinkerSchemaMessage,
} from './baselinker-setup.schema';

declare module '../../shared/plugins/plugin.types' {
  interface PluginEditConnectionFields {
    /** `config.priceGroupId`, as the string a `<select>` holds. */
    baselinkerPriceGroupId?: string;
    /** `config.language`, `''` for the catalogue's default language. */
    baselinkerLanguage?: string;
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
  return next;
}

export const baselinkerConnectionConfig: ConnectionConfigContribution = {
  schemaShape: baselinkerSchemaShape,
  readConfigToForm: (config) => ({
    baselinkerPriceGroupId: readBaselinkerId(config.priceGroupId),
    baselinkerLanguage: typeof config.language === 'string' ? config.language : '',
  }),
  applyToConfig: applyBaselinkerConfig,
};
