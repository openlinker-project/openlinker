/**
 * WooCommerce Required Permissions
 *
 * The REST endpoint groups the WooCommerce adapters call, each scoped to the
 * OpenLinker capabilities whose adapters use it (#4459). Read by the
 * connection tester (one `GET ?per_page=1` per group) and by the HTTP client
 * (to name the group a runtime 401/403 refusal belongs to).
 *
 * `code` is the REST path under `/wp-json/wc/v3/`; `label` is where the
 * operator finds it in the WooCommerce admin. WooCommerce grants REST access
 * per WordPress user capability, so a refusal on one group says nothing about
 * another: each group is probed on its own.
 *
 * @module libs/integrations/woocommerce/src/infrastructure/adapters
 */
import type { PermissionFinding, RequiredPermission } from '@openlinker/core/integrations';

export const WOOCOMMERCE_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  {
    code: 'products',
    label: 'Products',
    access: 'read',
    capabilities: [
      'ProductMaster',
      'InventoryMaster',
      'ProductPublisher',
      'ShopProductStatusReader',
      'ShopProductVisibilityWriter',
      'OfferManager',
    ],
  },
  {
    code: 'products/categories',
    label: 'Products > Categories',
    access: 'read',
    capabilities: ['ProductMaster', 'ProductPublisher', 'CategoryProvisioner', 'ShopCategoryBrowser'],
  },
  {
    code: 'products/attributes',
    label: 'Products > Attributes',
    access: 'read',
    capabilities: ['ProductPublisher', 'ShopAttributeReader'],
  },
  { code: 'orders', label: 'Orders', access: 'read', capabilities: ['OrderSource', 'OrderProcessorManager'] },
  { code: 'customers', label: 'Customers', access: 'read', capabilities: ['OrderProcessorManager'] },
  {
    // Also covers `taxes/classes`: same WooCommerce permission check.
    code: 'taxes',
    label: 'Settings > Tax',
    access: 'read',
    capabilities: ['ProductMaster', 'ProductPublisher', 'OrderProcessorManager'],
  },
  {
    // Also covers `settings/tax` and `settings/products`: same permission check.
    code: 'settings/general',
    label: 'Settings > General',
    access: 'read',
    capabilities: ['ProductMaster', 'ProductPublisher', 'OrderProcessorManager'],
  },
  { code: 'shipping_methods', label: 'Settings > Shipping', access: 'read', capabilities: ['OrderProcessorManager'] },
  { code: 'payment_gateways', label: 'Settings > Payments', access: 'read', capabilities: ['OrderProcessorManager'] },
  // Order webhooks are installed for the order source (woocommerce-webhook-provisioning.adapter.ts).
  { code: 'webhooks', label: 'Settings > Advanced > Webhooks', access: 'read', capabilities: ['OrderSource'] },
];

/**
 * Capabilities whose adapters write to the store. A key's Read/Write level is
 * invisible to a GET, so the tester lists it as unchecked when one is enabled.
 * OrderSource is here because it installs the order webhooks.
 */
export const WOOCOMMERCE_WRITING_CAPABILITIES: readonly string[] = [
  'ProductMaster',
  'InventoryMaster',
  'OrderProcessorManager',
  'OrderSource',
  'ProductPublisher',
  'CategoryProvisioner',
  'ShopProductVisibilityWriter',
  'OfferManager',
];

const REST_PREFIX = '/wc/v3/';

/**
 * The endpoint group a request URL or path belongs to: the longest declared
 * `code` the REST path starts with (`products/12/variations` -> `products`).
 * A path outside every group is named by its own path.
 */
export function findWooCommercePermissionForPath(
  urlOrPath: string,
): Pick<PermissionFinding, 'code' | 'label'> {
  const withoutQuery = urlOrPath.split('?')[0];
  const at = withoutQuery.indexOf(REST_PREFIX);
  const rest = (at === -1 ? withoutQuery : withoutQuery.slice(at + REST_PREFIX.length)).replace(/^\/+|\/+$/g, '');
  const match = WOOCOMMERCE_REQUIRED_PERMISSIONS.filter(
    (p) => rest === p.code || rest.startsWith(`${p.code}/`),
  ).sort((a, b) => b.code.length - a.code.length)[0];
  return match === undefined ? { code: rest, label: rest } : { code: match.code, label: match.label };
}
