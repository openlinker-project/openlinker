/**
 * InPost Von Halsky connection-config contribution
 *
 * The non-render half of the edit section: `config.environment`,
 * `config.organizationId` and `config.refundsThroughInpost`. The product catalog is a host field, so it is not
 * here. Each keystroke arrives as a one-field patch, so only the keys on the
 * patch change.
 *
 * @module plugins/inpost-vonhalsky
 */
import { z } from 'zod';
import type { ConnectionConfigContribution } from '../../shared/plugins';
import { readConfigString, readOptionalConfigString } from '../../shared/plugins';
import { VONHALSKY_ENVIRONMENT_VALUES, vonHalskyOrganizationIdRule } from './vonhalsky-setup.schema';

declare module '../../shared/plugins/plugin.types' {
  interface PluginEditConnectionFields {
    /** `config.environment`. */
    vonHalskyEnvironment?: string;
    /** `config.organizationId`. */
    vonHalskyOrganizationId?: string;
    /** `config.refundsThroughInpost`, `'true'` or `''`. */
    vonHalskyRefundsThroughInpost?: string;
  }
}

// Annotated so TS keeps the excess-property check live (the KSeF precedent).
const schemaShape: ConnectionConfigContribution['schemaShape'] = {
  // '' is the honest read of a config without an environment. The API refuses that save.
  vonHalskyEnvironment: z.union([z.enum(VONHALSKY_ENVIRONMENT_VALUES), z.literal('')]).optional(),
  vonHalskyOrganizationId: vonHalskyOrganizationIdRule.optional(),
  vonHalskyRefundsThroughInpost: z.enum(['', 'true']).optional(),
};

export const vonHalskyConnectionConfig: ConnectionConfigContribution = {
  schemaShape,
  readConfigToForm: (config) => ({
    vonHalskyEnvironment: readConfigString(config, 'environment'),
    vonHalskyOrganizationId: readConfigString(config, 'organizationId'),
    vonHalskyRefundsThroughInpost: config.refundsThroughInpost === true ? 'true' : '',
  }),
  applyToConfig: (config, patch) => {
    const next: Record<string, unknown> = { ...config };
    const environment = readOptionalConfigString(patch, 'vonHalskyEnvironment');
    if (
      environment !== undefined &&
      (VONHALSKY_ENVIRONMENT_VALUES as readonly string[]).includes(environment)
    ) {
      next.environment = environment;
    }
    const organizationId = readOptionalConfigString(patch, 'vonHalskyOrganizationId');
    if (organizationId !== undefined) next.organizationId = organizationId.trim();
    const refunds = readOptionalConfigString(patch, 'vonHalskyRefundsThroughInpost');
    if (refunds !== undefined) next.refundsThroughInpost = refunds === 'true';
    return next;
  },
};
