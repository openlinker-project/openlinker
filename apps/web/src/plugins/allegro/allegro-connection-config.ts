/**
 * Allegro connection-config contribution (#4624 E2)
 *
 * `config.refundsEnabled`, the opt-in that makes a refund confirmed in
 * OpenLinker go to Allegro (`POST /payments/refunds`). Off unless the operator
 * turns it on.
 *
 * @module plugins/allegro
 */
import { z } from 'zod';
import type { ConnectionConfigContribution } from '../../shared/plugins';
import { readOptionalConfigString } from '../../shared/plugins';

declare module '../../shared/plugins/plugin.types' {
  interface PluginEditConnectionFields {
    /** `config.refundsEnabled` as `'true'` or `''` (#4624 E2). */
    allegroRefundsEnabled?: string;
  }
}

export const allegroConnectionConfig: ConnectionConfigContribution = {
  schemaShape: { allegroRefundsEnabled: z.string().optional() },
  readConfigToForm: (config) => ({
    allegroRefundsEnabled: config.refundsEnabled === true ? 'true' : '',
  }),
  applyToConfig: (config, patch) => {
    const refunds = readOptionalConfigString(patch, 'allegroRefundsEnabled');
    return refunds === undefined ? config : { ...config, refundsEnabled: refunds === 'true' };
  },
};
