/**
 * Furgonetka plugin (#4501)
 *
 * Front for the Furgonetka shipping-broker connection (#4495): the OAuth setup
 * and callback routes, the edit section (company id, sender address, COD
 * account, default carrier services), an OAuth-only credentials panel, the
 * tracking-webhook action and the label card's Furgonetka facts.
 *
 * `isShippingBroker` is the one thing shared surfaces read from here: one
 * Furgonetka connection buys labels from several carriers, so a shipment names
 * its real carrier first ("DPD via ...") instead of the connection name.
 *
 * @module plugins/furgonetka
 */
import { createFurgonetkaApi, type FurgonetkaApi } from '../../features/furgonetka';
import { publicApiBaseUrl } from '../../shared/config/public-api-base-url';
import type { OpenLinkerPlugin } from '../../shared/plugins';
import { definePlugin } from '../define-plugin';
import { FurgonetkaConnectionActions } from './components/furgonetka-connection-actions';
import { FurgonetkaCredentialsPanel } from './components/furgonetka-credentials-panel';
import { FurgonetkaShipmentDetailsSection } from './components/furgonetka-shipment-details-section';
import { FurgonetkaStructuredSection } from './components/furgonetka-structured-section';
import { furgonetkaCallbackRoute } from './furgonetka-callback.route';
import { furgonetkaConnectionConfig } from './furgonetka-connection-config';
import { furgonetkaSetupRoute } from './furgonetka-setup.route';
import { furgonetkaMessages, getFurgonetkaMessages } from './messages';

declare module '../../app/api/api-client' {
  interface PluginApiNamespaces {
    furgonetka: FurgonetkaApi;
  }
}

export const furgonetkaPlugin: OpenLinkerPlugin = definePlugin({
  id: 'furgonetka',
  messages: furgonetkaMessages,
  platformType: 'furgonetka',
  build: {
    routes: [furgonetkaSetupRoute, furgonetkaCallbackRoute],
    apiNamespaces: (request) => ({ furgonetka: createFurgonetkaApi(request) }),
  },
  platform: {
    displayName: 'Furgonetka',
    // Getters, not values: the card is read at render, so the copy follows
    // the active language instead of freezing at module load.
    setupCard: {
      title: 'Furgonetka',
      get description(): string {
        return getFurgonetkaMessages().plugin.setupCard.description;
      },
      to: '/connections/new/furgonetka',
      get badge(): string {
        return getFurgonetkaMessages().plugin.setupCard.badge;
      },
      tile: {
        wizard: furgonetkaSetupRoute,
        code: 'FG',
        place: 'shipping',
        counts: 'accounts',
        order: 4,
        jobs: {
          get labels(): string {
            return getFurgonetkaMessages().plugin.tile.labels;
          },
        },
      },
    },
    get sectionTitle(): string {
      return getFurgonetkaMessages().settings.sectionTitle;
    },
    requiresExternalAuthRedirect: true,
    isShippingBroker: true,
    getCallbackUrlDefault: publicApiBaseUrl,
    StructuredConfigSection: FurgonetkaStructuredSection,
    connectionConfig: furgonetkaConnectionConfig,
    CredentialsPanel: FurgonetkaCredentialsPanel,
    ConnectionActions: FurgonetkaConnectionActions,
    shipmentDetailsSection: FurgonetkaShipmentDetailsSection,
  },
});
