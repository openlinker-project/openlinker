/**
 * Erli plugin
 *
 * Unified contribution (#990) — Erli contributes the guided setup route
 * (build-time) and platform-side affordances (setup card, credentials panel).
 * Erli is a marketplace authenticated with a single Shop API key (sent as a
 * bearer token by the BE adapter, #981), so the only credential the operator
 * supplies is `apiKey`; `baseUrl` is an optional advanced config override.
 *
 * Structured config editing contributes exactly one field: `callbackBaseUrl`
 * (#1454 follow-up) — the public OL URL Erli posts webhook events to, needed
 * before "Configure webhooks" can do anything. Every other config field
 * (`baseUrl`, `masterCatalogConnectionId`, `allegroCategoryAccessEnabled`) is
 * either set at create time via the guided wizard or rare enough that the
 * generic raw-JSON config block remains the right place to edit it.
 *
 * @module plugins/erli
 */
import { lazy } from 'react';

import { erliBulkConfigIsComplete, erliOfferValidation } from '../../features/listings';
import { getMessages } from '../../shared/i18n';
import { publicApiBaseUrl } from '../../shared/config/public-api-base-url';
import type { OpenLinkerPlugin } from '../../shared/plugins';
import { definePlugin } from '../define-plugin';
import { erliMessages, getErliMessages } from './messages';
import { ErliConnectionActions } from './components/erli-connection-actions';
import { ErliCredentialsPanel } from './components/erli-credentials-panel';
import { ErliStructuredSection } from './components/erli-structured-section';
import { erliSetupRoute } from './erli-setup.route';

// Lazy-loaded so adding marketplaces doesn't bloat the main bundle (#1096).
// Component-lazy (NOT route-lazy); the host render sites provide the
// `<Suspense>` boundary. The contribution holds a `LazyExoticComponent`,
// assignable to `ComponentType<…>`.
const ErliBulkConfigSectionLazy = lazy(() =>
  import('../../features/listings').then((m) => ({ default: m.ErliBulkConfigSection }))
);
const ErliBulkRowSectionLazy = lazy(() =>
  import('../../features/listings').then((m) => ({ default: m.ErliBulkRowSection }))
);

export const erliPlugin: OpenLinkerPlugin = definePlugin({
  id: 'erli',
  messages: erliMessages,
  platformType: 'erli',
  build: {
    routes: [erliSetupRoute],
  },
  platform: {
    displayName: 'Erli',
    // What this channel does with the tracking number (#4465); a getter so it follows the language.
    get shippingNoticeEffect(): string {
      return getErliMessages().plugin.shippingNoticeEffect;
    },
    // Erli takes Allegro category IDs (borrowed taxonomy, #1045).
    categoryIdSource: 'Allegro',
    setupCard: {
      title: 'Erli',
      // Getters, not values: the card is read at render, so the copy follows
      // the active language instead of freezing at module load.
      get description(): string {
        return getErliMessages().plugin.setupCard.description;
      },
      to: '/connections/new/erli',
      get badge(): string {
        return getErliMessages().plugin.setupCard.badge;
      },
      tile: {
        wizard: erliSetupRoute,
        code: 'ER',
        place: 'sales',
        counts: 'accounts',
        order: 2,
        loginFields: [
          {
            key: 'apiKey',
            get label(): string {
              return getMessages('connections').erliSetupForm.fields.apiKey.label;
            },
            secret: true,
          },
        ],
        jobs: {
          get offers(): string {
            return getErliMessages().plugin.tile.offers;
          },
          get orders(): string {
            return getErliMessages().plugin.tile.orders;
          },
        },
      },
    },
    getCallbackUrlDefault: publicApiBaseUrl,
    callbackUrlConfigKey: 'callbackBaseUrl',
    StructuredConfigSection: ErliStructuredSection,
    CredentialsPanel: ErliCredentialsPanel,
    ConnectionActions: ErliConnectionActions,
    // Bulk offer creation (#1096): dispatch time, no policies, PLN-only.
    bulkOfferConfigSection: {
      component: ErliBulkConfigSectionLazy,
      isComplete: erliBulkConfigIsComplete,
    },
    // Per-product dispatch-time override in the Review edit modal (#1096).
    bulkOfferRowSection: ErliBulkRowSectionLazy,
    // Shared single+bulk blocker: Erli requires ≥1 image (declared once).
    offerValidation: erliOfferValidation,
    // Bulk Review edit modal: Erli's category browsing is a dynamic
    // per-connection toggle (`allegroCategoryAccessEnabled`, set via the
    // credentials panel), not a static adapter capability — the manifest
    // deliberately never declares `CategoryBrowser` (most Erli connections
    // don't have Allegro category access configured). Without this, the
    // bulk edit modal always falls back to the manual Allegro-category-id
    // input even when the operator *has* configured category access.
    bulkCategoryBrowsingEnabled: (connection) =>
      connection.config.allegroCategoryAccessEnabled === true,
    // Listing-detail: opt into the generic "Edit offer" drawer (#1215). The BE
    // adapter already implements OfferFieldUpdater; this exposes the FE button.
    supportsListingEdit: true,
  },
});
