/**
 * Empik Setup Form Schema
 *
 * Zod schema and form-to-API mapping for the guided Empik Marketplace wizard.
 * Empik runs on Mirakl and authenticates a shop with one static API key, sent
 * raw in the `Authorization` header by the backend plugin (#4274). The form
 * collects a connection name, the key, the environment (Production or
 * Staging), an optional shop id and whether new orders are accepted
 * automatically (`config.orderAcceptance`, off by default). It also asks
 * whether the connection has a product catalogue (#4281); only an explicit
 * `none` is persisted as `config.catalogueMode`.
 *
 * The payload persists the neutral `config.environment` choice; the backend
 * maps it to the operator's host, so no Empik URL is stored on the connection.
 * `enabledCapabilities` is omitted so the API defaults it to the manifest's
 * supported set.
 *
 * @module features/connections/components
 */
import { z } from 'zod';
import type { CreateConnectionInput } from '../api/connections.types';
import { CatalogueModeValues } from '../lib/catalogue-mode';
import { schemaMessage } from '../lib/schema-message';

const msg = schemaMessage('empikSetupSchema');

export const EMPIK_ADAPTER_KEY = 'empik.mirakl.v1';

export const EmpikEnvironmentValues = ['production', 'staging'] as const;
export type EmpikEnvironment = (typeof EmpikEnvironmentValues)[number];

export const empikSetupSchema = z.object({
  name: z.string().trim().min(1, msg('nameRequired')),
  apiKey: z.string().trim().min(1, msg('apiKeyRequired')),
  environment: z.enum(EmpikEnvironmentValues),
  shopId: z
    .string()
    .trim()
    .refine((value) => value === '' || /^[1-9]\d{0,15}$/.test(value), msg('shopIdInvalid')),
  acceptOrdersAutomatically: z.boolean(),
  // Whether order lines are expected to match catalogue products (#4281); set
  // through `setValue`.
  catalogueMode: z.enum(CatalogueModeValues),
});

export type EmpikSetupFormValues = z.input<typeof empikSetupSchema>;
export type EmpikSetupFormSubmission = z.output<typeof empikSetupSchema>;

export const EMPIK_SETUP_DEFAULT_VALUES: EmpikSetupFormValues = {
  name: '',
  apiKey: '',
  environment: 'production',
  shopId: '',
  acceptOrdersAutomatically: false,
  catalogueMode: 'linked',
};

export function toCreateConnectionInput(values: EmpikSetupFormSubmission): CreateConnectionInput {
  return {
    name: values.name,
    platformType: 'empik',
    adapterKey: EMPIK_ADAPTER_KEY,
    credentials: { apiKey: values.apiKey },
    config: {
      environment: values.environment,
      orderAcceptance: values.acceptOrdersAutomatically ? 'auto' : 'off',
      // linked is the default and an absent key already reads as linked.
      ...(values.catalogueMode === 'none' ? { catalogueMode: 'none' } : {}),
      ...(values.shopId === '' ? {} : { shopId: values.shopId }),
    },
  };
}
