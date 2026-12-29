/**
 * WooCommerce connection-config contribution (#4624 E2)
 *
 * The one structured key this plugin owns beyond the host's own fields:
 * `config.refundsEnabled`, the opt-in that makes a refund confirmed in
 * OpenLinker go to WooCommerce. Off unless the operator turns it on.
 *
 * @module plugins/woocommerce
 */
import { z } from 'zod';
import type { ConnectionConfigContribution } from '../../shared/plugins';
import { readOptionalConfigString } from '../../shared/plugins';

declare module '../../shared/plugins/plugin.types' {
  interface PluginEditConnectionFields {
    /** `config.refundsEnabled` as `'true'` or `''` (#4624 E2). */
    wooRefundsEnabled?: string;
  }
}

export const woocommerceConnectionConfig: ConnectionConfigContribution = {
  schemaShape: { wooRefundsEnabled: z.string().optional() },
  readConfigToForm: (config) => ({
    wooRefundsEnabled: config.refundsEnabled === true ? 'true' : '',
  }),
  applyToConfig: (config, patch) => {
    const refunds = readOptionalConfigString(patch, 'wooRefundsEnabled');
    return refunds === undefined ? config : { ...config, refundsEnabled: refunds === 'true' };
  },
};
