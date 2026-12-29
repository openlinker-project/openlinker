/**
 * Base (BaseLinker) plugin
 *
 * Front for a Base catalogue connection (#4709). Base declares only
 * `ProductMaster`, so the plugin contributes the guided setup route, the setup
 * card, the edit section (price group and language) and the API token panel.
 *
 * @module plugins/baselinker
 */
import { createBaselinkerApi, type BaselinkerApi } from '../../features/baselinker';
import type { OpenLinkerPlugin } from '../../shared/plugins';
import { definePlugin } from '../define-plugin';
import { baselinkerConnectionConfig } from './baselinker-connection-config';
import { baselinkerSetupRoute } from './baselinker-setup.route';
import { BASELINKER_PLATFORM_TYPE } from './baselinker-setup.schema';
import { BaselinkerCredentialsPanel } from './components/baselinker-credentials-panel';
import { BaselinkerStructuredSection } from './components/baselinker-structured-section';
import { baselinkerMessages, getBaselinkerMessages } from './messages';

declare module '../../app/api/api-client' {
  interface PluginApiNamespaces {
    baselinker: BaselinkerApi;
  }
}

export const baselinkerPlugin: OpenLinkerPlugin = definePlugin({
  id: 'baselinker',
  messages: baselinkerMessages,
  platformType: BASELINKER_PLATFORM_TYPE,
  build: {
    routes: [baselinkerSetupRoute],
    apiNamespaces: (request) => ({ baselinker: createBaselinkerApi(request) }),
  },
  platform: {
    displayName: 'Base',
    // Getters, not values: the card is read at render, so the copy follows
    // the active language instead of freezing at module load.
    setupCard: {
      title: 'Base',
      get description(): string {
        return getBaselinkerMessages().plugin.setupCard.description;
      },
      to: '/connections/new/baselinker',
      get badge(): string {
        return getBaselinkerMessages().plugin.setupCard.badge;
      },
    },
    get reauthActionLabel(): string {
      return getBaselinkerMessages().plugin.reauthAction;
    },
    get sectionTitle(): string {
      return getBaselinkerMessages().structuredSection.title;
    },
    StructuredConfigSection: BaselinkerStructuredSection,
    connectionConfig: baselinkerConnectionConfig,
    CredentialsPanel: BaselinkerCredentialsPanel,
  },
});
