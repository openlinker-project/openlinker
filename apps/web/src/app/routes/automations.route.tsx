/**
 * Automations route (#2364)
 *
 * `/automations` (the trigger index), `/automations/:trigger` (that trigger's
 * rules), and `/automations/activity` (the run log, W2-48 — see the page's own
 * header for why it is registered now).
 *
 * `activity` is declared BEFORE `:trigger`, though React Router ranks static
 * segments above dynamic ones regardless. The order is kept explicit because
 * the two are indistinguishable to a reader otherwise, and a future rename of
 * the static path would silently start resolving as a trigger id.
 *
 * Every leaf carries its own crumb — the crumb-contract test asserts each lazy
 * leaf does, and a parent that only groups children has no semantic title.
 *
 * @module app/routes
 */
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';
import { giftRulesLegacyRedirects } from './promotions.route';

const automationsIndexCrumb: RouteCrumbHandle = {
  crumb: { group: 'administration', page: 'automations' },
};

const automationActivityCrumb: RouteCrumbHandle = {
  crumb: { group: 'administration', page: 'runLog' },
};

const buyerEmailCrumb: RouteCrumbHandle = {
  crumb: { group: 'administration', page: 'buyerEmail' },
};

const automationTriggerCrumb: RouteCrumbHandle = {
  crumb: { group: 'administration', page: 'automationRules' },
};

export const automationsRoute: RouteObject = {
  path: 'automations',
  children: [
    {
      index: true,
      handle: automationsIndexCrumb,
      lazy: async () => {
        const { AutomationsPage } = await import('../../pages/automations/automations-page');
        return { Component: AutomationsPage };
      },
    },
    {
      path: 'activity',
      handle: automationActivityCrumb,
      lazy: async () => {
        const { AutomationActivityPage } = await import(
          '../../pages/automations/automation-activity-page'
        );
        return { Component: AutomationActivityPage };
      },
    },
    {
      // #4472: one buyer email (one automation rule): content and channels.
      path: 'emails/:template',
      handle: buyerEmailCrumb,
      lazy: async () => {
        const { BuyerEmailEditorPage } = await import('../../pages/automations/buyer-email-editor-page');
        return { Component: BuyerEmailEditorPage };
      },
    },
    // Gift rules moved to Promotions (#3935); the old addresses redirect.
    ...giftRulesLegacyRedirects,
    {
      path: ':trigger',
      handle: automationTriggerCrumb,
      lazy: async () => {
        const { AutomationTriggerPage } = await import(
          '../../pages/automations/automation-trigger-page'
        );
        return { Component: AutomationTriggerPage };
      },
    },
  ],
};
