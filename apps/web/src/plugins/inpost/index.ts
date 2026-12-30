/**
 * InPost plugin (FE)
 *
 * Carrier (shipping-only) FE plugin. Contributes the guided setup route
 * (build-time) plus the platform-side connection-settings surface (#771):
 * a setup card, structured-config editing (environment, organization id,
 * sender address), and a credentials panel for the ShipX API token. The
 * webhook runbook `ConnectionActions` (#768) is retained.
 *
 * InPost declares one capability (`ShippingProviderManager`), so it contributes
 * none of the marketplace slots.
 *
 * @module plugins/inpost
 */
import { getMessages } from '../../shared/i18n';
import type { OpenLinkerPlugin } from '../../shared/plugins';
import { definePlugin } from '../define-plugin';
import { getInpostMessages, inpostMessages } from './messages';
import { InpostCredentialsPanel } from './components/inpost-credentials-panel';
import { InpostStructuredSection } from './components/inpost-structured-section';
import { InpostShipmentDetailsSection } from './components/inpost-shipment-details-section';
import { InpostConnectionActions } from './components/inpost-connection-actions';
import { inpostSetupRoute } from './inpost-setup.route';

export const inpostPlugin: OpenLinkerPlugin = definePlugin({
  id: 'inpost',
  messages: inpostMessages,
  platformType: 'inpost',
  build: {
    routes: [inpostSetupRoute],
  },
  platform: {
    // Says what the connection does: `inpost-vonhalsky` is another InPost product.
    get displayName(): string {
      return getInpostMessages().plugin.name;
    },
    shortLabel: 'InPost',
    // InPost reports `taken_by_courier`, so a shop on the handover moment needs no click (#4465).
    reportsCarrierPickup: true,
    // Getters, not values: the card is read at render, so the copy follows
    // the active language instead of freezing at module load.
    setupCard: {
      get title(): string {
        return getInpostMessages().plugin.name;
      },
      get description(): string {
        return getInpostMessages().plugin.setupCard.description;
      },
      to: '/connections/new/inpost',
      get badge(): string {
        return getInpostMessages().plugin.setupCard.badge;
      },
      tile: {
        wizard: inpostSetupRoute,
        code: 'IP',
        place: 'shipping',
        counts: 'accounts',
        order: 1,
        parcelLockers: true,
        loginFields: [
          {
            key: 'apiToken',
            get label(): string {
              return getMessages('connections').inpostSetupForm.fields.apiToken.label;
            },
            secret: true,
          },
        ],
        jobs: {
          get labels(): string {
            return getInpostMessages().plugin.tile.labels;
          },
        },
      },
    },
    get sectionTitle(): string {
      return getInpostMessages().settings.sectionTitle;
    },
    StructuredConfigSection: InpostStructuredSection,
    CredentialsPanel: InpostCredentialsPanel,
    ConnectionActions: InpostConnectionActions,
    shipmentDetailsSection: InpostShipmentDetailsSection,
  },
});
