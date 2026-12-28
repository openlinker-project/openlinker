/**
 * Shoper plugin
 *
 * Front for the Shoper connection (#3639): the guided setup route, the setup
 * card, the edit-connection section (webhook callback URL (#3644) and order
 * defaults: delivery / payment / status (#3702)) and the Configure webhooks
 * action (#3644), and the API-token panel (#4447). The components read `enabledCapabilities` only to explain
 * why a control is unavailable.
 *
 * @module plugins/shoper
 */
import { getMessages } from '../../shared/i18n';
import { publicApiBaseUrl } from '../../shared/config/public-api-base-url';
import type { OpenLinkerPlugin } from '../../shared/plugins';
import { definePlugin } from '../define-plugin';
import { getShoperMessages, shoperMessages } from './messages';
import { ShoperConnectionActions } from './components/shoper-connection-actions';
import { ShoperCredentialsPanel } from './components/shoper-credentials-panel';
import { ShoperShippingNoticeEffect } from './components/shoper-shipping-notice-effect';
import {
  ShoperStructuredSection,
  ShoperWebhooksBadge,
} from './components/shoper-structured-section';
import { shoperConnectionConfig } from './shoper-connection-config';
import { shoperSetupRoute } from './shoper-setup.route';

export const shoperPlugin: OpenLinkerPlugin = definePlugin({
  id: 'shoper',
  messages: shoperMessages,
  platformType: 'shoper',
  build: {
    routes: [shoperSetupRoute],
  },
  platform: {
    displayName: 'Shoper',
    setupCard: {
      title: 'Shoper',
      // Getters, not values: the card is read at render, so the copy follows
      // the active language instead of freezing at module load.
      get description(): string {
        return getShoperMessages().plugin.setupCard.description;
      },
      to: '/connections/new/shoper',
      get badge(): string {
        return getShoperMessages().plugin.setupCard.badge;
      },
      tile: {
        wizard: shoperSetupRoute,
        code: 'SR',
        place: 'products',
        counts: 'shops',
        order: 3,
        ordersStartOff: true,
        loginFields: [
          {
            key: 'token',
            get label(): string {
              return getMessages('connections').shoperSetupForm.fields.token.label;
            },
            secret: true,
          },
        ],
        jobs: {
          get products(): string {
            return getShoperMessages().plugin.tile.products;
          },
          get orders(): string {
            return getShoperMessages().plugin.tile.orders;
          },
        },
      },
    },
    // Shoper has no OAuth redirect: re-authenticating means pasting a new token (#4447).
    get reauthActionLabel(): string {
      return getShoperMessages().plugin.reauthAction;
    },
    get sectionTitle(): string {
      return getShoperMessages().plugin.sectionTitle;
    },
    SectionBadge: ShoperWebhooksBadge,
    getCallbackUrlDefault: publicApiBaseUrl,
    StructuredConfigSection: ShoperStructuredSection,
    connectionConfig: shoperConnectionConfig,
    ConnectionActions: ShoperConnectionActions,
    CredentialsPanel: ShoperCredentialsPanel,
    // The status a posted parcel moves the order to (#4465).
    shippingNoticeEffect: ShoperShippingNoticeEffect,
  },
});
