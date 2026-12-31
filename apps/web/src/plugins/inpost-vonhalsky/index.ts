/**
 * InPost Von Halsky plugin (#4690)
 *
 * Front for the InPost Von Halsky (InPost Buy) sales channel: the guided setup
 * route and card, the edit section, the credentials panel and the wording of a
 * failed connection test. The `inpost` plugin is a different product, the ShipX
 * account that buys shipping labels, so both names say what the product does.
 *
 * @module plugins/inpost-vonhalsky
 */
import type { OpenLinkerPlugin } from '../../shared/plugins';
import { definePlugin } from '../define-plugin';
import { VonHalskyCredentialsPanel } from './components/inpost-vonhalsky-credentials-panel';
import { VonHalskyStructuredSection } from './components/inpost-vonhalsky-structured-section';
import { describeVonHalskyTestFailure } from './describe-vonhalsky-test-failure';
import { getVonHalskyMessages, vonHalskyMessages } from './messages';
import { vonHalskyConnectionConfig } from './vonhalsky-connection-config';
import { vonHalskySetupRoute } from './vonhalsky-setup.route';
import { VONHALSKY_PLATFORM_TYPE } from './vonhalsky-setup.schema';

export const inpostVonHalskyPlugin: OpenLinkerPlugin = definePlugin({
  id: 'inpost-vonhalsky',
  messages: vonHalskyMessages,
  platformType: VONHALSKY_PLATFORM_TYPE,
  build: {
    routes: [vonHalskySetupRoute],
  },
  platform: {
    // Getters, not values: the copy follows the active language instead of
    // freezing at module load.
    get displayName(): string {
      return getVonHalskyMessages().plugin.name;
    },
    shortLabel: 'InPost Buy',
    setupCard: {
      get title(): string {
        return getVonHalskyMessages().plugin.name;
      },
      get description(): string {
        return getVonHalskyMessages().plugin.setupCard.description;
      },
      to: '/connections/new/inpost-vonhalsky',
      get badge(): string {
        return getVonHalskyMessages().plugin.setupCard.badge;
      },
      tile: {
        wizard: vonHalskySetupRoute,
        code: 'IB',
        place: 'sales',
        order: 4,
        loginFields: [
          {
            key: 'clientId',
            get label(): string {
              return getVonHalskyMessages().setupForm.fields.clientId.label;
            },
          },
          {
            key: 'clientSecret',
            get label(): string {
              return getVonHalskyMessages().setupForm.fields.clientSecret.label;
            },
            secret: true,
          },
        ],
        jobs: {
          get offers(): string {
            return getVonHalskyMessages().plugin.tile.offers;
          },
          get orders(): string {
            return getVonHalskyMessages().plugin.tile.orders;
          },
        },
      },
    },
    get shippingNoticeEffect(): string {
      return getVonHalskyMessages().plugin.shippingNoticeEffect;
    },
    parcelLink: {
      get notLinked(): string {
        return getVonHalskyMessages().plugin.parcelNotLinked;
      },
      get otherCarrier(): string {
        return getVonHalskyMessages().plugin.parcelOtherCarrier;
      },
      get brokerCarrier(): string {
        return getVonHalskyMessages().plugin.parcelBrokerCarrier;
      },
      get carrierOnlyMethod(): string {
        return getVonHalskyMessages().plugin.parcelLockerOtherCarrier;
      },
    },
    get sectionTitle(): string {
      return getVonHalskyMessages().connectionConfig.sectionTitle;
    },
    StructuredConfigSection: VonHalskyStructuredSection,
    connectionConfig: vonHalskyConnectionConfig,
    CredentialsPanel: VonHalskyCredentialsPanel,
    describeTestFailure: describeVonHalskyTestFailure,
  },
});
