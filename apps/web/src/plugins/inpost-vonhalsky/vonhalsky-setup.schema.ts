/**
 * InPost Von Halsky setup schema
 *
 * Fields of the guided setup and their mapping to the create payload, plus the
 * rules the edit form (`vonhalsky-connection-config.ts`) shares. The rules
 * mirror the plugin's `parseVonHalskyConfig`; the server stays the authority.
 *
 * `enabledCapabilities` is left out of the payload on purpose: the API then
 * enables everything the adapter supports, so a capability that the adapter
 * gains reaches new connections without a change here.
 *
 * @module plugins/inpost-vonhalsky
 */
import { z } from 'zod';
import {
  ORDER_SYNC_START_DEFAULT_VALUE,
  orderSyncStartSchema,
  toOrderSyncStart,
  type CreateConnectionInput,
} from '../../features/connections';
import { getVonHalskyMessages } from './messages';

export const VONHALSKY_PLATFORM_TYPE = 'inpost-vonhalsky';
export const VONHALSKY_ADAPTER_KEY = 'inpost.vonhalsky.v1';

export const VONHALSKY_ENVIRONMENT_VALUES = ['production', 'stage'] as const;

/** Every permission the application needs, by the names InPost gives them. */
export const VONHALSKY_SCOPES = [
  'api:categories:read',
  'api:offers:read',
  'api:offers:write',
  'api:orders:read',
  'api:orders:write',
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SchemaKey = keyof ReturnType<typeof getVonHalskyMessages>['schema'];

/** Read at validation time, so the message follows the active language. */
function msg(key: SchemaKey): { error: () => string } {
  return { error: () => getVonHalskyMessages().schema[key] };
}

export const vonHalskyOrganizationIdRule = z.string().trim().regex(UUID, msg('organizationIdFormat'));

export function isVonHalskyOrganizationId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value.trim());
}

export const vonHalskySetupSchema = z.object({
  name: z.string().trim().min(1, msg('nameRequired')),
  environment: z.enum(VONHALSKY_ENVIRONMENT_VALUES),
  clientId: z.string().trim().min(1, msg('clientIdRequired')),
  clientSecret: z.string().trim().min(1, msg('clientSecretRequired')),
  organizationId: vonHalskyOrganizationIdRule,
  orderSyncStart: orderSyncStartSchema.default(ORDER_SYNC_START_DEFAULT_VALUE),
});

export type VonHalskySetupFormValues = z.input<typeof vonHalskySetupSchema>;
export type VonHalskySetupFormSubmission = z.output<typeof vonHalskySetupSchema>;

export const VONHALSKY_SETUP_DEFAULT_VALUES: VonHalskySetupFormValues = {
  name: '',
  environment: 'production',
  clientId: '',
  clientSecret: '',
  organizationId: '',
  orderSyncStart: ORDER_SYNC_START_DEFAULT_VALUE,
};

/** The API refuses `orderSyncStart` for an adapter that reads no orders, so the caller says. */
export function toCreateConnectionInput(
  values: VonHalskySetupFormSubmission,
  adapterReadsOrders: boolean,
): CreateConnectionInput {
  const orderSyncStart = adapterReadsOrders ? toOrderSyncStart(values.orderSyncStart) : undefined;
  return {
    name: values.name,
    platformType: VONHALSKY_PLATFORM_TYPE,
    adapterKey: VONHALSKY_ADAPTER_KEY,
    credentials: { clientId: values.clientId, clientSecret: values.clientSecret },
    config: { environment: values.environment, organizationId: values.organizationId },
    ...(orderSyncStart ? { orderSyncStart } : {}),
  };
}
