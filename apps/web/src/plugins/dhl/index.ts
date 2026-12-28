/**
 * DHL Parcel Polska plugin
 *
 * Carrier (shipping-only) FE plugin for the DHL24 WebAPI v2 adapter. DHL
 * declares only `ShippingProviderManager`, so it contributes no marketplace
 * slots: the guided setup route, the setup card, structured-config editing
 * (environment, customer number, label format, sender address), a
 * credentials panel and the shipment details on the label card. Pickup-point
 * choice, label download, cancel and the dispatch protocol are capability
 * driven in the host, so nothing DHL-specific is needed there.
 *
 * @module plugins/dhl
 */
import type { OpenLinkerPlugin } from '../../shared/plugins';
import { definePlugin } from '../define-plugin';
import { DhlConnectionActions } from './components/dhl-connection-actions';
import { DhlCredentialsPanel } from './components/dhl-credentials-panel';
import { DhlShipmentDetailsSection } from './components/dhl-shipment-details-section';
import { DhlStructuredSection } from './components/dhl-structured-section';
import { dhlConnectionConfig } from './dhl-connection-config';
import { dhlSetupRoute } from './dhl-setup.route';
import { DHL_PLATFORM_TYPE } from './dhl-setup.schema';
import { dhlMessages, getDhlMessages } from './messages';

export const dhlPlugin: OpenLinkerPlugin = definePlugin({
  id: 'dhl',
  messages: dhlMessages,
  platformType: DHL_PLATFORM_TYPE,
  build: {
    routes: [dhlSetupRoute],
  },
  platform: {
    displayName: 'DHL Parcel Polska',
    // Getters, not values: the card is read at render, so the copy follows
    // the active language instead of freezing at module load.
    setupCard: {
      title: 'DHL Parcel Polska',
      get description(): string {
        return getDhlMessages().plugin.setupCard.description;
      },
      to: '/connections/new/dhl',
      get badge(): string {
        return getDhlMessages().plugin.setupCard.badge;
      },
      tile: {
        wizard: dhlSetupRoute,
        code: 'DHL',
        place: 'shipping',
        counts: 'accounts',
        order: 3,
        loginFields: [
          {
            key: 'username',
            get label(): string {
              return getDhlMessages().dhlSetupForm.fields.username.label;
            },
          },
          {
            key: 'password',
            get label(): string {
              return getDhlMessages().dhlSetupForm.fields.password.label;
            },
            secret: true,
          },
        ],
        jobs: {
          get labels(): string {
            return getDhlMessages().plugin.tile.labels;
          },
        },
      },
    },
    get sectionTitle(): string {
      return getDhlMessages().dhlConnectionConfig.sectionTitle;
    },
    StructuredConfigSection: DhlStructuredSection,
    connectionConfig: dhlConnectionConfig,
    CredentialsPanel: DhlCredentialsPanel,
    ConnectionActions: DhlConnectionActions,
    shipmentDetailsSection: DhlShipmentDetailsSection,
  },
});
