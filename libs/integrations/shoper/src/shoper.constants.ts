/**
 * Shoper Constants
 *
 * Identity of the Shoper plugin and the facts about Shoper's REST API that
 * more than one file needs. Kept in one place so the manifest, the tester and
 * the validators cannot drift apart.
 *
 * @module libs/integrations/shoper/src
 */
import type { AdapterMetadata, RequiredPermission } from '@openlinker/core/integrations';

export const SHOPER_ADAPTER_KEY = 'shoper.restapi.v1';
export const SHOPER_PLATFORM_TYPE = 'shoper';

/**
 * Outbound budget for ONE SHOP, shared by every OpenLinker connection to it.
 *
 * Measured on a live trial shop (2026-10-22/23), not guessed: Shoper's limit
 * is PER SHOP and shared by every token and every integration installed on it.
 * A sustained 10 req/s was answered in full (every response advertises
 * `x-shop-api-limit: 10`); at 15 req/s about 5 req/s came back `429`, an HTML
 * page with no `Retry-After` and none of the `x-shop-*` headers, so the
 * transport cannot learn the wait from the answer and pacing has to be ours.
 * Two tokens hammering the shop together got about 5 req/s each - the limit
 * really is the shop's, not the token's.
 *
 * Because the limit is the shop's, so is this bucket: every connection to one
 * shop paces against it together (`resolveShoperRateLimitBucketKey`, ADR-038 §
 * Amendment), and a connection's own `config.rateLimit` can only lower it for
 * that connection, never raise it. 300/min (5 req/s, spaced - the limiter has
 * no burst) is half the measured 10 req/s: the other half is left to the
 * merchant's admin panel and the other integrations on the shop (ERP,
 * marketplace connectors), where a 429 we cause is a failure in somebody
 * else's integration. `maxConcurrent: 4` keeps a slow request from stacking
 * more than the spacing allows.
 */
export const SHOPER_DEFAULT_RATE_LIMIT: NonNullable<AdapterMetadata['defaultRateLimit']> = {
  requestsPerMinute: 300,
  maxConcurrent: 4,
};

/** Short brand label used as the prefix of domain exceptions and operator-facing messages. */
export const SHOPER_BRAND = 'Shoper';

/** Every Shoper REST resource lives under this prefix on the shop's own host. */
export const SHOPER_API_PATH_PREFIX = '/webapi/rest';

/**
 * Cheap, always-available probe (SPIKE-3638): returns the shop settings dump.
 * Needs no area-specific scope beyond a valid token, so a failure here is about
 * the token or the host, not about a missing permission.
 */
export const SHOPER_CONNECTION_TEST_PATH = '/application-config';

/**
 * The "Obszar sklepu" areas the integration must be granted in the shop's admin
 * panel ("Dodaj integrację"), scoped to the capabilities whose adapters call
 * them. Shoper enforces them server-side (`403 insufficient_scope`, SPIKE-3638
 * C3) and has no endpoint listing what a token holds, so the connection tester
 * probes `GET /<code>?limit=1` once per applicable area: `code` is the resource
 * it probes, `label` the area's name in the panel.
 */
export const SHOPER_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  // `/products`; also `/product-images` and `/product-safety-*` (GPSR), whose area is unverified.
  {
    code: 'products',
    label: 'Produkty',
    access: 'read',
    capabilities: ['ProductMaster', 'InventoryMaster', 'ProductPublisher'],
  },
  // `/product-stocks`; also `/options` and `/option-values`, whose area is unverified.
  {
    code: 'product-stocks',
    label: 'Warianty produktów',
    access: 'read',
    capabilities: ['ProductMaster', 'InventoryMaster'],
  },
  // `/categories`, `/categories-tree`.
  {
    code: 'categories',
    label: 'Kategorie',
    access: 'read',
    capabilities: ['ProductMaster', 'ProductPublisher', 'CategoryProvisioner'],
  },
  {
    code: 'taxes',
    label: 'Stawki VAT',
    access: 'read',
    capabilities: ['ProductMaster', 'OrderProcessorManager'],
  },
  // `/attributes`, `/attribute-groups`.
  {
    code: 'attributes',
    label: 'Atrybuty produktów',
    access: 'read',
    capabilities: ['ProductPublisher'],
  },
  // `/orders`, `/order-products`.
  {
    code: 'orders',
    label: 'Zamówienia',
    access: 'read',
    capabilities: ['OrderSource', 'OrderProcessorManager'],
  },
  {
    code: 'parcels',
    label: 'Przesyłki',
    access: 'read',
    capabilities: ['OrderSource', 'OrderProcessorManager'],
  },
  {
    code: 'statuses',
    label: 'Statusy zamówień',
    access: 'read',
    capabilities: ['OrderSource', 'OrderProcessorManager'],
  },
  // OrderSource never calls `/users`, but Shoper refuses an order read without it (seen live, #4459).
  {
    code: 'users',
    label: 'Klienci',
    access: 'read',
    capabilities: ['OrderSource', 'OrderProcessorManager'],
  },
  {
    code: 'shippings',
    label: 'Dostawy',
    access: 'read',
    capabilities: ['OrderSource', 'OrderProcessorManager'],
  },
  {
    code: 'payments',
    label: 'Płatności',
    access: 'read',
    capabilities: ['OrderSource', 'OrderProcessorManager'],
  },
  {
    code: 'currencies',
    label: 'Waluty',
    access: 'read',
    capabilities: ['OrderSource', 'OrderProcessorManager'],
  },
  // Optional: without webhooks the order poll and the catalogue sweeps still pick changes up, later.
  {
    code: 'webhooks',
    label: 'Webhooki',
    access: 'read',
    capabilities: ['OrderSource', 'ProductMaster'],
    optional: true,
  },
];

/**
 * The capabilities whose adapters WRITE to the shop (products, stocks,
 * categories, orders, parcels, statuses; ProductMaster through the webhook
 * install). Shoper's write level cannot be checked without changing data, so
 * the tester reports it as unchecked when one of them is enabled.
 */
export const SHOPER_WRITING_CAPABILITIES: readonly string[] = [
  'ProductMaster',
  'InventoryMaster',
  'ProductPublisher',
  'CategoryProvisioner',
  'OrderSource',
  'OrderProcessorManager',
];

/** The panel area names to grant, for the operator (README). Derived, so it cannot drift. */
export const SHOPER_REQUIRED_SCOPES: readonly string[] = SHOPER_REQUIRED_PERMISSIONS.map(
  (p) => p.label
);

/** Resources that share a panel area with another resource's probe. */
const SHOPER_RESOURCE_AREA_ALIASES: Readonly<Record<string, string>> = {
  'product-images': 'products',
  'options': 'product-stocks',
  'option-values': 'product-stocks',
  'categories-tree': 'categories',
  'attribute-groups': 'attributes',
  'order-products': 'orders',
};

/**
 * The panel area a REST path belongs to (#4459), so a `403 insufficient_scope`
 * met at runtime names the area to grant. `null` when the path maps to none.
 */
export function shoperAreaOfPath(path: string): { label: string; code: string } | null {
  const resource = path.replace(/^\/+/, '').split(/[/?]/)[0] ?? '';
  const code = resource.startsWith('product-safety-')
    ? 'products'
    : (SHOPER_RESOURCE_AREA_ALIASES[resource] ?? resource);
  const area = SHOPER_REQUIRED_PERMISSIONS.find((p) => p.code === code);
  return area === undefined ? null : { label: area.label, code: area.code };
}
