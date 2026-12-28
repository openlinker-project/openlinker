/**
 * Allegro plugin
 *
 * Unified contribution (#702) — Allegro contributes both build-time
 * affordances (routes, typed API namespace) and platform-side affordances
 * (setup card, GPSR extra section, listing-edit gate, content-publish error
 * extractor, bulk-offer config + validation).
 *
 * @module plugins/allegro
 */
import { lazy } from 'react';

import { createAllegroApi, type AllegroApi } from '../../features/allegro';
import {
  allegroBulkConfigIsComplete,
  allegroOfferValidation,
} from '../../features/listings';
import type { OpenLinkerPlugin } from '../../shared/plugins';
import { definePlugin } from '../define-plugin';
import { allegroMessages, getAllegroMessages } from './messages';
import { allegroCallbackRoute } from './allegro-callback.route';
import { allegroSetupRoute } from './allegro-setup.route';
import { allegroConnectionConfig } from './allegro-connection-config';
import { AllegroConnectionActions } from './components/allegro-connection-actions';
import { AllegroExtraSection } from './components/allegro-extra-section';
import { AllegroStructuredSection } from './components/allegro-structured-section';
import { extractAllegroContentPublishErrors } from './extract-content-publish-errors';

// Lazy-loaded bulk config section (#1096) — migrates the delivery-policy +
// currency fields off the host hardcode into Allegro's own contribution.
const AllegroBulkConfigSectionLazy = lazy(() =>
  import('../../features/listings').then((m) => ({ default: m.AllegroBulkConfigSection })),
);

declare module '../../app/api/api-client' {
  interface PluginApiNamespaces {
    allegro: AllegroApi;
  }
}

export const allegroPlugin: OpenLinkerPlugin = definePlugin({
  id: 'allegro',
  messages: allegroMessages,
  platformType: 'allegro',
  build: {
    routes: [allegroCallbackRoute, allegroSetupRoute],
    apiNamespaces: (request) => ({ allegro: createAllegroApi(request) }),
  },
  platform: {
    displayName: 'Allegro',
    // The number a buyer sees on "Dziękujemy" is the payment id; the adapter
    // resolves it to the order, so the hint can offer it (#4458).
    orderReference: {
      get label(): string {
        return getAllegroMessages().plugin.orderReference.label;
      },
      get example(): string {
        return getAllegroMessages().plugin.orderReference.example;
      },
      get hint(): string {
        return getAllegroMessages().plugin.orderReference.hint;
      },
    },
    // What this channel does with the tracking number (#4465); a getter so it follows the language.
    get shippingNoticeEffect(): string {
      return getAllegroMessages().plugin.shippingNoticeEffect;
    },
    setupCard: {
      title: 'Allegro',
      // Getters, not values: the card is read at render, so the copy follows
      // the active language instead of freezing at module load.
      get description(): string {
        return getAllegroMessages().plugin.setupCard.description;
      },
      to: '/connections/new/allegro',
      badge: 'OAuth 2.0',
      tile: {
        wizard: allegroSetupRoute,
        code: 'AL',
        place: 'sales',
        counts: 'accounts',
        order: 1,
        jobs: {
          get offers(): string {
            return getAllegroMessages().plugin.tile.offers;
          },
          get orders(): string {
            return getAllegroMessages().plugin.tile.orders;
          },
          get labels(): string {
            return getAllegroMessages().plugin.tile.labels;
          },
        },
      },
    },
    requiresExternalAuthRedirect: true,
    // One click from the connection page; the server reuses the stored app credentials (#4568, #4569).
    oauthReauth: {
      callbackPath: '/integrations/allegro/connect/callback',
      start(api, input) {
        if (!api.allegro) throw new Error('Allegro API namespace is not registered');
        return api.allegro.startOAuth(input);
      },
    },
    ExtraConfigSection: AllegroExtraSection,
    // Refunds through Allegro opt-in (#4624 E2).
    StructuredConfigSection: AllegroStructuredSection,
    connectionConfig: allegroConnectionConfig,
    ConnectionActions: AllegroConnectionActions,
    supportsListingEdit: true,
    // Allegro Delivery resolves the buyer's locker asynchronously — the order
    // arrives before the pickup-point payload (#839 AC-3, #893).
    pickupPointResolvesAsync: true,
    extractContentPublishErrors: extractAllegroContentPublishErrors,
    // Bulk offer creation (#1096): delivery policy + currency, migrated off
    // the host hardcode into Allegro's own contribution.
    bulkOfferConfigSection: {
      component: AllegroBulkConfigSectionLazy,
      isComplete: allegroBulkConfigIsComplete,
    },
    // Migrated #810 blocker: a no-card row under a category with required
    // product params it hasn't supplied (declared once, single+bulk).
    offerValidation: allegroOfferValidation,
  },
});
