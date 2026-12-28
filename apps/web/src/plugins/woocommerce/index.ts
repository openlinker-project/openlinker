/**
 * WooCommerce plugin
 *
 * Unified contribution (#702) — WooCommerce contributes both the setup
 * route (build-time) and platform-side affordances (setup card, structured
 * config inputs, credentials panel).
 *
 * @module plugins/woocommerce
 */
import { WoocommercePublishWizard } from '../../features/listings';
import { getMessages } from '../../shared/i18n';
import type { OpenLinkerPlugin } from '../../shared/plugins';
import { definePlugin } from '../define-plugin';
import { getWoocommerceMessages, woocommerceMessages } from './messages';
import { WoocommerceCredentialsPanel } from './components/woocommerce-credentials-panel';
import { woocommerceConnectionConfig } from './woocommerce-connection-config';
import { WoocommerceStructuredSection } from './components/woocommerce-structured-section';
import { woocommerceSetupRoute } from './woocommerce-setup.route';

export const woocommercePlugin: OpenLinkerPlugin = definePlugin({
  id: 'woocommerce',
  messages: woocommerceMessages,
  platformType: 'woocommerce',
  build: {
    routes: [woocommerceSetupRoute],
    // Capability-shaped shop publishing (#1044): the listings page resolves
    // this contribution via `useShopPublishWizard('woocommerce')` and renders
    // the wizard inside the launcher's Dialog.
    shopProductPublishWizard: {
      platformType: 'woocommerce',
      component: WoocommercePublishWizard,
    },
  },
  platform: {
    displayName: 'WooCommerce',
    // What this channel does with the tracking number (#4465); a getter so it follows the language.
    get shippingNoticeEffect(): string {
      return getWoocommerceMessages().plugin.shippingNoticeEffect;
    },
    // Getters, not values: the card is read at render, so the copy follows
    // the active language instead of freezing at module load.
    setupCard: {
      title: 'WooCommerce',
      get description(): string {
        return getWoocommerceMessages().plugin.setupCard.description;
      },
      to: '/connections/new/woocommerce',
      get badge(): string {
        return getWoocommerceMessages().plugin.setupCard.badge;
      },
      tile: {
        wizard: woocommerceSetupRoute,
        code: 'WC',
        place: 'products',
        counts: 'shops',
        order: 2,
        loginFields: [
          {
            key: 'consumerKey',
            get label(): string {
              return getMessages('connections').woocommerceSetupForm.fields.consumerKey.label;
            },
            secret: true,
          },
          {
            key: 'consumerSecret',
            get label(): string {
              return getMessages('connections').woocommerceSetupForm.fields.consumerSecret.label;
            },
            secret: true,
          },
        ],
        jobs: {
          get products(): string {
            return getWoocommerceMessages().plugin.tile.products;
          },
          get orders(): string {
            return getWoocommerceMessages().plugin.tile.orders;
          },
        },
      },
    },
    StructuredConfigSection: WoocommerceStructuredSection,
    connectionConfig: woocommerceConnectionConfig,
    CredentialsPanel: WoocommerceCredentialsPanel,
  },
});
