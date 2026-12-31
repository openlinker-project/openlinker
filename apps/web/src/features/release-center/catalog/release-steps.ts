/**
 * Release step catalog (#4145, ADR-086)
 *
 * The one reviewable list of setup steps a release asks operators for: which
 * exist, since which version, for whom and where they point. Text lives in
 * `locales/{en,pl}/release-center.json` under `steps.<id>.*`, never here.
 * `scripts/check-release-center-catalog.mjs` reads this file textually, so keep
 * each entry's `id`, `introducedIn`, `routePattern` and `target` as plain
 * string literals.
 *
 * @module features/release-center
 */

import type { ReleaseStepEntry } from './release-step.types';

const CONNECTION_UPDATE_KEY = ['connections', 'update'] as const;

function changedConfigKey(variables: unknown, before: unknown, key: string): boolean {
  const next = readConfigValue(variables, key);
  const prev = readConfigValue(before, key);
  return next !== undefined && next !== prev;
}

function readConfigValue(source: unknown, key: string): unknown {
  if (typeof source !== 'object' || source === null) return undefined;
  // A save may send the whole `config` or only `configPatch` (#4387); both say what was set.
  const input = (source as { input?: { config?: unknown; configPatch?: unknown } }).input;
  const config = input?.config ?? input?.configPatch ?? (source as { config?: unknown }).config;
  if (typeof config !== 'object' || config === null) return undefined;
  return key.split('.').reduce<unknown>((value, part) => {
    if (typeof value !== 'object' || value === null) return undefined;
    return (value as Record<string, unknown>)[part];
  }, config);
}

/** A connection test that passed and reported that no permission is missing. */
function passedWithEveryPermission(result: unknown): boolean {
  if (typeof result !== 'object' || result === null) return false;
  const { success, permissions } = result as {
    success?: unknown;
    permissions?: { missing?: unknown };
  };
  return success === true && Array.isArray(permissions?.missing) && permissions.missing.length === 0;
}

export const RELEASE_STEPS: readonly ReleaseStepEntry[] = [
  {
    id: 'shipping-routing',
    viewable: false,
    scope: 'connection',
    introducedIn: '0.21.0',
    // Required only while a channel still has carrier-named delivery methods
    // going through the shop: without a decision the behaviour after the update
    // may differ from what the operator expects.
    // Follow-up: every caller passes `unassignedCarrierMethods: null` (unknown) today, so this
    // reads optional. The count needs the source's delivery methods (a live
    // platform read) plus the routing rules and a definition of "carrier-named";
    // there is no cheap read for it, so it is not issued from the bell.
    importance: (ctx) => ((ctx.unassignedCarrierMethods ?? 0) > 0 ? 'required' : 'optional'),
    requires: 'connections:write',
    routePattern: 'connections/:connectionId/mappings',
    routeParams: (ctx) => ({ connectionId: ctx.connection?.id ?? '' }),
    target: 'label-master',
    appliesWhen: (ctx) =>
      ctx.connection !== null && ctx.connection.capabilities.includes('OrderSource'),
    completeOn: {
      mutationKey: ['mappings', 'fulfillment-routing', 'update'],
      when: () => true,
    },
  },
  {
    id: 'packing-owner',
    viewable: false,
    scope: 'connection',
    introducedIn: '0.21.0',
    importance: () => 'optional',
    requires: 'connections:write',
    routePattern: 'connections/:connectionId/edit',
    routeParams: (ctx) => ({ connectionId: ctx.connection?.id ?? '' }),
    target: 'pack-check',
    appliesWhen: (ctx) =>
      ctx.connection !== null && ctx.connection.capabilities.includes('OrderProcessorManager'),
    completeOn: {
      mutationKey: CONNECTION_UPDATE_KEY,
      when: (variables, before) =>
        changedConfigKey(variables, before, 'fulfilmentOwnedByDestination'),
    },
  },
  {
    // #4452: the own-shop routing rule stopped inferring "my own shop" from the
    // catalogue role, so an install that relied on it now routes those orders
    // until the operator answers. Required while OpenLinker routes orders: an
    // unanswered own shop would get its parcels packed twice. Left out when
    // routing is known to be off, where the question stays collapsed.
    id: 'own-shop-packing',
    viewable: false,
    scope: 'connection',
    introducedIn: '0.23.0',
    importance: (ctx) => (ctx.omsRouting === 'on' ? 'required' : 'optional'),
    requires: 'connections:write',
    routePattern: 'connections/:connectionId',
    routeParams: (ctx) => ({ connectionId: ctx.connection?.id ?? '' }),
    target: 'own-shop-packing',
    appliesWhen: (ctx) =>
      ctx.omsRouting !== 'off' &&
      ctx.connection !== null &&
      ctx.connection.capabilities.includes('ProductMaster') &&
      ctx.connection.capabilities.includes('OrderSource'),
    completeOn: {
      mutationKey: CONNECTION_UPDATE_KEY,
      when: (variables, before) =>
        changedConfigKey(variables, before, 'ownShopOrdersBypassRouting'),
    },
  },
  {
    // #4699: an order paid by transfer now prints the account chosen in OpenLinker. With transfer as the
    // default it always did, so only an install with cash as the default and an account chosen is asked.
    id: 'infakt-bank-account',
    viewable: false,
    scope: 'connection',
    introducedIn: '0.26.0',
    importance: () => 'optional',
    requires: 'connections:write',
    routePattern: 'connections/:connectionId/edit',
    routeParams: (ctx) => ({ connectionId: ctx.connection?.id ?? '' }),
    target: 'infakt-bank-account',
    appliesWhen: (ctx) =>
      ctx.connection !== null &&
      ctx.connection.platformType === 'infakt' &&
      ctx.connection.config.defaultPaymentMethod !== 'transfer' &&
      Boolean(ctx.connection.config.bankAccount),
    completeOn: {
      mutationKey: CONNECTION_UPDATE_KEY,
      when: (variables, before) => changedConfigKey(variables, before, 'bankAccount'),
    },
  },
  {
    // #4652: the module is replaced in the shop, and OpenLinker does not read its version, so the
    // operator marks the step as done.
    id: 'prestashop-module',
    viewable: false,
    scope: 'connection',
    introducedIn: '0.26.0',
    importance: () => 'optional',
    requires: 'connections:write',
    routePattern: 'connections/:connectionId/edit',
    routeParams: (ctx) => ({ connectionId: ctx.connection?.id ?? '' }),
    target: 'prestashop-module',
    appliesWhen: (ctx) =>
      ctx.connection !== null &&
      ctx.connection.platformType === 'prestashop' &&
      ctx.connection.capabilities.includes('OrderSource'),
    completeOn: { mutationKey: CONNECTION_UPDATE_KEY, when: () => false },
  },
  {
    // #4728: a product with variants now needs webservice permissions the key of an
    // existing connection does not have, and until then such a publish is refused.
    id: 'prestashop-variant-permissions',
    viewable: false,
    scope: 'connection',
    introducedIn: '0.27.0',
    importance: () => 'required',
    requires: 'connections:write',
    routePattern: 'connections/:connectionId',
    routeParams: (ctx) => ({ connectionId: ctx.connection?.id ?? '' }),
    search: '?tab=actions',
    target: 'connection-test',
    appliesWhen: (ctx) =>
      ctx.connection !== null &&
      ctx.connection.platformType === 'prestashop' &&
      ctx.connection.capabilities.includes('ProductPublisher'),
    completeOn: {
      mutationKey: ['connections', 'test'],
      when: (_variables, _before, result) => passedWithEveryPermission(result),
    },
  },
];
