/**
 * Polish shape check
 *
 * Compiled by `tsc -b`, never imported at runtime (Polish files load lazily,
 * one per namespace, see `shared/i18n/messages.ts`). Fails the type-check when
 * a `pl/<namespace>.json` does not fit the shape its English file declares: a
 * string where English has a section or the reverse, or a key English lacks.
 * A missing key is not an error (the type is partial, #3891).
 *
 * Lists every `pl/*.json`; `scripts/check-locales.mjs` fails when a file is
 * missing here.
 *
 * @module locales
 */
import type { PolishCopy } from '../../shared/i18n/copy.types';
import type { Messages } from '../../shared/i18n/messages';
import adapters from './adapters.json';
import aiProviderSettings from './ai-provider-settings.json';
import allegroCore from './allegro-core.json';
import amazon from './amazon.json';
import analytics from './analytics.json';
import app from './app.json';
import auth from './auth.json';
import automation from './automation.json';
import bench from './bench.json';
import bundleReturns from './bundle-returns.json';
import bundles from './bundles.json';
import buyerBlocklist from './buyer-blocklist.json';
import buyerData from './buyer-data.json';
import buyerEmails from './buyer-emails.json';
import buyerMessages from './buyer-messages.json';
import connections from './connections.json';
import content from './content.json';
import currencySettings from './currency-settings.json';
import cursors from './cursors.json';
import customers from './customers.json';
import deliveryOnDocuments from './delivery-on-documents.json';
import demo from './demo.json';
import devUi from './dev-ui.json';
import errors from './errors.json';
import salesSpaces from './sales-spaces.json';
import fiscalization from './fiscalization.json';
import format from './format.json';
import fulfillment from './fulfillment.json';
import fulfillmentAuthority from './fulfillment-authority.json';
import giftDocuments from './gift-documents.json';
import giftReport from './gift-report.json';
import gifts from './gifts.json';
import inventory from './inventory.json';
import invoicing from './invoicing.json';
import listings from './listings.json';
import login from './login.json';
import loginPageSettings from './login-page-settings.json';
import mailboxes from './mailboxes.json';
import mappings from './mappings.json';
import mcpTokens from './mcp-tokens.json';
import omsCore from './oms-core.json';
import omsOnboarding from './oms-onboarding.json';
import packingRules from './packing-rules.json';
import orders from './orders.json';
import posthogSettings from './posthog-settings.json';
import priceChanges from './price-changes.json';
import products from './products.json';
import promotions from './promotions.json';
import promptTemplates from './prompt-templates.json';
import releaseCenter from './release-center.json';
import returnGifts from './return-gifts.json';
import returnReceive from './return-receive.json';
import returns from './returns.json';
import salesDocuments from './sales-documents.json';
import savedViews from './saved-views.json';
import settings from './settings.json';
import shipments from './shipments.json';
import shopify from './shopify.json';
import start from './start.json';
import syncJobs from './sync-jobs.json';
import ui from './ui.json';
import users from './users.json';
import webhookDeliveries from './webhook-deliveries.json';

const polish: PolishCopy<Messages> = {
  adapters,
  'ai-provider-settings': aiProviderSettings,
  'allegro-core': allegroCore,
  amazon,
  analytics,
  app,
  auth,
  automation,
  bench,
  'bundle-returns': bundleReturns,
  bundles,
  'buyer-blocklist': buyerBlocklist,
  'buyer-data': buyerData,
  'buyer-emails': buyerEmails,
  'buyer-messages': buyerMessages,
  connections,
  content,
  'currency-settings': currencySettings,
  cursors,
  customers,
  'delivery-on-documents': deliveryOnDocuments,
  demo,
  'dev-ui': devUi,
  errors,
  'sales-spaces': salesSpaces,
  fiscalization,
  format,
  fulfillment,
  'fulfillment-authority': fulfillmentAuthority,
  'gift-documents': giftDocuments,
  'gift-report': giftReport,
  gifts,
  promotions,
  inventory,
  invoicing,
  listings,
  login,
  'login-page-settings': loginPageSettings,
  mailboxes,
  mappings,
  'mcp-tokens': mcpTokens,
  'oms-core': omsCore,
  'oms-onboarding': omsOnboarding,
  'packing-rules': packingRules,
  orders,
  'posthog-settings': posthogSettings,
  'price-changes': priceChanges,
  products,
  'prompt-templates': promptTemplates,
  'release-center': releaseCenter,
  'return-gifts': returnGifts,
  'return-receive': returnReceive,
  returns,
  'sales-documents': salesDocuments,
  'saved-views': savedViews,
  settings,
  shipments,
  shopify,
  start,
  'sync-jobs': syncJobs,
  ui,
  users,
  'webhook-deliveries': webhookDeliveries,
};
void polish;
