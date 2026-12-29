/**
 * Root authenticated route
 *
 * Composes the operator-facing route tree: a fixed core set + every route
 * contributed by the plugin registry. React Router resolves matches by path
 * specificity, not array position, so appending plugin routes is safe — a
 * plugin can only "shadow" a core path by declaring an identical path.
 *
 * @module app/routes
 * @see apps/web/src/plugins/index.ts — single edit point for plugin routes
 */
import type { RouteObject } from 'react-router-dom';

import { plugins } from '../../plugins';
import { isAiUiEnabled } from '../../shared/config/ai-ui';
import { isOmsRoutingUiEnabled } from '../../shared/config/oms-routing-ui';
import { AuthenticatedAppLayout } from '../layouts/authenticated-app-layout';
import { PageLoadError } from '../new-version';
import { adaptersRoute } from './adapters.route';
import { analyticsRoute } from './analytics.route';
import { startIndexRoute } from './start.route';
import { giftReportRoute } from './gift-report.route';
import { connectionDetailRoute } from './connection-detail.route';
import { connectionCategoryMappingsRoute } from './connection-category-mappings.route';
import { connectionMappingsRoute } from './connection-mappings.route';
import { connectionPricingSyncRoute } from './connection-pricing-sync.route';
import { editConnectionRoute } from './edit-connection.route';
import { connectionsRoute } from './connections.route';
import { cursorsRoute } from './cursors.route';
import { duplicatePositionsRoute } from './duplicate-positions.route';
import { customersRoute } from './customers.route';
import { devUiRoute } from './dev-ui.route';
import { insightsRoute } from './insights.route';
import { inventoryLocationsRoute } from './inventory-locations.route';
import { inventoryMovementsRoute } from './inventory-movements.route';
import { buyerBlocklistRoute } from './buyer-blocklist.route';
import { orderTagsSettingsRoute } from './order-tags-settings.route';
import { buyerDataRoute } from './buyer-data.route';
import { buyerEmailsLegacyRedirects } from './buyer-emails.route';
import { listingsRoute } from './listings.route';
import { aiProviderSettingsRoute } from './ai-provider-settings.route';
import { mcpTokensRoute } from './mcp-tokens.route';
import { invoicesRoute } from './invoices.route';
import { salesDocumentsListRoute } from './sales-documents-list.route';
import { jobsLogsRoute } from './jobs-logs.route';
import { newConnectionRoute } from './new-connection.route';
import { advancedNewConnectionRoute } from './advanced-new-connection.route';
import { ordersRoute } from './orders.route';
import { productsRoute } from './products.route';
import { promptTemplateDetailRoute } from './prompt-template-detail.route';
import { promptTemplatesListRoute } from './prompt-templates-list.route';
import {
  promptTemplateLegacyDetailRedirectRoute,
  promptTemplatesLegacyListRedirectRoute,
} from './prompt-templates-legacy-redirects.route';
import { automationsRoute } from './automations.route';
import { promotionsRoute } from './promotions.route';
import { returnsRoute } from './returns.route';
import { assignPackingWorkLegacyRedirectRoute, fulfillmentRoute } from './fulfillment.route';
import { operationalSettingsRoute } from './operational-settings.route';
import { releaseCenterSettingsRoute } from './release-center-settings.route';
import { loginPageSettingsRoute } from './login-page-settings.route';
import { salesDocumentsRoute } from './sales-documents.route';
import { salesDocumentBatchRoute } from './sales-document-batch.route';
import { salesDocumentsChannelRoutes } from './sales-documents-channel.route';
import { sourcingRulesRoute } from './sourcing-rules.route';
import { omsOnboardingRoute } from './oms-onboarding.route';
import { packingRulesRoute } from './packing-rules.route';
import { mailboxesRoute } from './mailboxes.route';
import { whoDecidesRoute } from './who-decides.route';
import { whatsNewRoute } from './whats-new.route';
import { helpRoute } from './help.route';
import { settingsRoute } from './settings.route';
import { shipmentsRoute } from './shipments.route';
import { courierHandoverRoute } from './courier-handover.route';
import { usersRoute } from './users.route';
import { webhookDeliveriesRoute } from './webhook-deliveries.route';

/**
 * Authenticated route children of `rootRoute`, for a given state of the OMS
 * routing UI flag (#3634). Exported solely so the route contract tests can walk
 * the full tree with the flag on; this is NOT a runtime API for other modules
 * to consume. The runtime composition is `coreChildren` below.
 */
export function buildCoreChildren(
  omsRoutingUiEnabled: boolean,
  aiUiEnabled: boolean
): RouteObject[] {
  return [
    startIndexRoute,
    analyticsRoute,
    giftReportRoute,
    insightsRoute,
    ordersRoute,
    productsRoute,
    cursorsRoute,
    duplicatePositionsRoute,
    inventoryMovementsRoute,
    customersRoute,
    listingsRoute,
    shipmentsRoute,
    courierHandoverRoute,
    returnsRoute,
    fulfillmentRoute,
    assignPackingWorkLegacyRedirectRoute,
    automationsRoute,
    promotionsRoute,
    invoicesRoute,
    salesDocumentsListRoute,
    connectionsRoute,
    ...(omsRoutingUiEnabled ? [inventoryLocationsRoute] : []),
    orderTagsSettingsRoute,
    buyerBlocklistRoute,
    ...buyerEmailsLegacyRedirects,
    buyerDataRoute,
    adaptersRoute,
    newConnectionRoute,
    advancedNewConnectionRoute,
    connectionDetailRoute,
    connectionCategoryMappingsRoute,
    connectionMappingsRoute,
    connectionPricingSyncRoute,
    editConnectionRoute,
    jobsLogsRoute,
    webhookDeliveriesRoute,
    settingsRoute,
    operationalSettingsRoute,
    releaseCenterSettingsRoute,
    loginPageSettingsRoute,
    salesDocumentsRoute,
    salesDocumentBatchRoute,
    ...salesDocumentsChannelRoutes,
    ...(omsRoutingUiEnabled ? [sourcingRulesRoute] : []),
    omsOnboardingRoute,
    packingRulesRoute,
    mailboxesRoute,
    whoDecidesRoute,
    whatsNewRoute,
    helpRoute,
    ...(aiUiEnabled
      ? [
          promptTemplatesListRoute,
          promptTemplateDetailRoute,
          promptTemplatesLegacyListRedirectRoute,
          promptTemplateLegacyDetailRedirectRoute,
          aiProviderSettingsRoute,
        ]
      : []),
    mcpTokensRoute,
    usersRoute,
    devUiRoute,
  ];
}

/** The route tree as registered for this build. */
export const coreChildren: RouteObject[] = buildCoreChildren(
  isOmsRoutingUiEnabled(),
  isAiUiEnabled()
);

const pluginChildren: RouteObject[] = plugins.flatMap((plugin) => plugin.build?.routes ?? []);

export const rootRoute: RouteObject = {
  path: '/',
  element: <AuthenticatedAppLayout />,
  // Pathless, so a page that fails is replaced inside the shell instead of taking it down (#4466).
  children: [{ errorElement: <PageLoadError />, children: [...coreChildren, ...pluginChildren] }],
};
