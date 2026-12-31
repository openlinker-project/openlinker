/**
 * PrestaShop Connection Tester Adapter
 *
 * Implements ConnectionTesterPort for PrestaShop connections. One read-only
 * request, the webservice root `GET /api`, proves the base URL and key work and
 * lists every resource the key may use with its method flags (#4459), so every
 * missing permission the enabled capabilities need is named in one run. For a
 * connection that creates orders it also checks that the OpenLinker module
 * answers at the storefront URL orders are sent to.
 *
 * Never throws — all failures are translated into a structured
 * `ConnectionTestResult` with `success: false`.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters
 * @implements {ConnectionTesterPort}
 */
import {
  buildPermissionReport,
  withPermissionReport,
  type ConnectionTesterPort,
  type ConnectionTestResult,
  type CredentialsResolverPort,
  type RequiredPermission,
  type UncheckedPermission,
} from '@openlinker/core/integrations';
import type { Connection, ConnectionRateLimit } from '@openlinker/core/identifier-mapping';
import type { FetchLike, HttpTransportFactoryPort } from '@openlinker/shared/http';
import { PrestashopWebserviceClient } from '../http/prestashop-webservice.client';
import { probeOpenLinkerModule } from '../http/prestashop-openlinker-module.client';
import type { PrestashopCredentials } from '../../domain/types/prestashop-credentials.types';
import type { PrestashopConnectionConfig } from '../../domain/types/prestashop-config.types';
import type { IPrestashopWebserviceClient } from '../http/prestashop-webservice.client.interface';
import { PrestashopCountryResolver } from '../provisioners/prestashop-country-resolver';
import { PrestashopSalesCountryResolver } from '../provisioners/prestashop-sales-country.resolver';
import type {
  PrestashopResourcePermissions,
  PrestashopWebserviceMethod,
} from '../../domain/types/prestashop-webservice-permissions.types';

const PM = 'ProductMaster';
const IM = 'InventoryMaster';
const OS = 'OrderSource';
const OPM = 'OrderProcessorManager';
const PP = 'ProductPublisher';
const CP = 'CategoryProvisioner';

type WebserviceMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** `code` is `<resource>:<METHOD>`; `label` the resource as the key's webservice screen lists it. */
function permission(
  resource: string,
  method: WebserviceMethod,
  capabilities: readonly string[],
  optional = false
): RequiredPermission {
  return {
    code: `${resource}:${method}`,
    label: resource,
    access: method === 'GET' ? 'read' : 'write',
    capabilities,
    ...(optional ? { optional } : {}),
  };
}

/**
 * Every webservice resource and method the adapters call, scoped by the
 * capability whose adapter calls it. `configurations` and `currencies` are read
 * for every connection (the shop default currency is resolved when the
 * adapters are built). Kept in step with docs/setup-guide.md.
 */
export const PRESTASHOP_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  permission('configurations', 'GET', []),
  permission('currencies', 'GET', []),
  permission('products', 'GET', [PM, IM, OPM, PP]),
  permission('combinations', 'GET', [PM, PP]),
  permission('stock_availables', 'GET', [IM, OPM, PP]),
  permission('categories', 'GET', [PM, PP, CP]),
  permission('product_options', 'GET', [PM, PP]),
  permission('product_option_values', 'GET', [PM, PP]),
  permission('product_features', 'GET', [PM, PP]),
  permission('product_feature_values', 'GET', [PM, PP]),
  permission('countries', 'GET', [PM, OS, OPM, PP]),
  permission('taxes', 'GET', [PM, OPM, PP]),
  permission('tax_rules', 'GET', [PM, OPM, PP]),
  permission('tax_rule_groups', 'GET', [PM, OPM, PP]),
  permission('orders', 'GET', [OS, OPM]),
  permission('order_details', 'GET', [OS]),
  permission('order_states', 'GET', [OS, OPM]),
  permission('order_histories', 'GET', [OPM]),
  permission('order_carriers', 'GET', [OPM]),
  permission('carriers', 'GET', [OPM]),
  permission('customers', 'GET', [OS, OPM]),
  permission('addresses', 'GET', [OS, OPM]),
  permission('cart_rules', 'GET', [OS]),
  // Order notes: without them an order arrives with "no note known", not an error.
  permission('customer_threads', 'GET', [OS], true),
  permission('customer_messages', 'GET', [OS], true),
  permission('products', 'POST', [PM, PP]),
  permission('products', 'PUT', [PP]),
  permission('combinations', 'POST', [PP]),
  permission('combinations', 'PUT', [PP]),
  permission('product_options', 'POST', [PP]),
  permission('product_option_values', 'POST', [PP]),
  permission('categories', 'POST', [PP, CP]),
  permission('product_features', 'POST', [PP]),
  permission('product_feature_values', 'POST', [PP]),
  permission('images', 'POST', [PP]),
  permission('stock_availables', 'PUT', [IM, PP]),
  permission('carts', 'POST', [OPM]),
  permission('customers', 'POST', [OPM]),
  permission('addresses', 'POST', [OPM]),
  permission('order_histories', 'POST', [OPM]),
  permission('order_carriers', 'PUT', [OPM]),
  permission('specific_prices', 'POST', [OPM]),
  permission('specific_prices', 'DELETE', [OPM]),
  // Webhook install: without it the shop is only polled, never pushes changes.
  permission('configurations', 'POST', [OS, PM, IM], true),
  permission('configurations', 'PUT', [OS, PM, IM], true),
];

function isGrantedBy(
  granted: PrestashopResourcePermissions
): (permission: RequiredPermission) => boolean {
  return (p) => {
    const [resource = '', method = ''] = p.code.split(':');
    return granted[resource]?.[method.toLowerCase() as PrestashopWebserviceMethod] === true;
  };
}

export class PrestashopConnectionTesterAdapter implements ConnectionTesterPort {
  constructor(
    private readonly httpTransportFactory: HttpTransportFactoryPort,
    // The plugin manifest's `defaultRateLimit` (#1810) — passed in by the
    // registration call site (`prestashop-plugin.ts`) rather than imported
    // back from it, which would create a module-load cycle
    // (prestashop-plugin.ts -> this file -> prestashop-plugin.ts).
    private readonly defaultRateLimit?: ConnectionRateLimit
  ) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      const baseUrl = (connection.config as Record<string, unknown>).baseUrl;
      if (typeof baseUrl !== 'string' || baseUrl.length === 0) {
        return {
          success: false,
          outcome: 'misconfigured',
          message: 'Connection config is missing baseUrl',
          latencyMs: Date.now() - startedAt,
        };
      }

      const credentials = await credentialsResolver.get<PrestashopCredentials>(
        connection.credentialsRef
      );

      const config: PrestashopConnectionConfig = {
        baseUrl,
        timeoutMs: 5000,
        pageSize: 1,
        langId: 1,
        responseFormat: 'auto',
      };

      // Connection-bound outbound transport (#1810) — a "Test connection"
      // click is operator-triggered and can be repeated in quick succession;
      // it must go through the same rate limiter as every other PS call
      // site, not a bare globalThis.fetch.
      const fetchImpl = this.httpTransportFactory.forConnection(connection, this.defaultRateLimit);

      const client = new PrestashopWebserviceClient(baseUrl, credentials, config, {
        retryConfig: {
          maxRetries: 0,
          initialDelayMs: 0,
          maxDelayMs: 0,
          backoffMultiplier: 1,
        },
        fetchImpl,
      });

      const granted = await client.listPermittedResources();
      const enabled = connection.enabledCapabilities;
      // The OL module's order import is signed with a shared secret the key cannot see.
      // No label: the web names the module in the operator's language.
      const unchecked: UncheckedPermission[] =
        enabled.length === 0 || enabled.includes(OPM) ? [{ kind: 'module-secret' }] : [];
      const report = buildPermissionReport(
        PRESTASHOP_REQUIRED_PERMISSIONS,
        enabled,
        isGrantedBy(granted),
        unchecked
      );

      const moduleFailure = await this.probeOrderModule(connection, baseUrl, fetchImpl, startedAt);
      if (moduleFailure) {
        return moduleFailure;
      }

      return withPermissionReport(
        {
          success: true,
          status: 200,
          message: `OK. ${await this.describeSalesCountry(connection, client)}`,
          latencyMs: Date.now() - startedAt,
        },
        report
      );
    } catch (error) {
      const err = error as { name?: string; statusCode?: number; message?: string };
      let status: number | undefined;
      if (typeof err.statusCode === 'number') {
        status = err.statusCode;
      } else if (err.name === 'PrestashopAuthenticationException') {
        status = 401;
      } else if (err.name === 'PrestashopResourceNotFoundException') {
        status = 404;
      }
      return {
        success: false,
        status,
        message: err.message ?? 'PrestaShop probe failed',
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  /**
   * When this connection creates orders, check the OpenLinker module answers
   * where orders are sent: the storefront URL, falling back to the webservice
   * URL exactly as the adapter factory does. A wrong storefront URL (a stale
   * tunnel, say) otherwise breaks order creation while every other check
   * stays green. Returns null when the module answered or is not needed.
   */
  private async probeOrderModule(
    connection: Connection,
    baseUrl: string,
    fetchImpl: FetchLike,
    startedAt: number
  ): Promise<ConnectionTestResult | null> {
    if (!connection.enabledCapabilities.includes('OrderProcessorManager')) {
      return null;
    }
    const storefront = (connection.config as Record<string, unknown>).storefrontBaseUrl;
    const probe = await probeOpenLinkerModule(
      typeof storefront === 'string' ? storefront : baseUrl,
      fetchImpl
    );
    if (probe.reachable) {
      return null;
    }
    return {
      success: false,
      outcome: 'module-unreachable',
      status: probe.status,
      message:
        `The webservice works, but the OpenLinker module is not reachable at ${probe.url} ` +
        `(${probe.detail ?? 'no answer'}). Orders will not reach PrestaShop.`,
      latencyMs: Date.now() - startedAt,
    };
  }

  /**
   * One sentence on the country catalogue prices are read for (ADR-077) - the
   * operator-facing place a wrong one shows up. Without a country, or with a
   * country no tax rule names, products in taxed groups report no price, and
   * the product master only says so in the worker log.
   *
   * Best-effort: the connection itself already proved to work, so a failure
   * here only weakens the note, never the result.
   */
  private async describeSalesCountry(
    connection: Connection,
    client: IPrestashopWebserviceClient
  ): Promise<string> {
    try {
      const configured = (connection.config as Record<string, unknown>).salesCountryIso2;
      const country = await new PrestashopSalesCountryResolver(
        new PrestashopCountryResolver()
      ).resolve(
        connection.id,
        typeof configured === 'string' && configured.trim().length > 0 ? configured : undefined,
        client
      );
      if (country === null) {
        return (
          'Warning: no sales country could be resolved, so catalogue prices will be unavailable. ' +
          'Set "salesCountryIso2" on the connection (for example PL).'
        );
      }
      const source = country.source === 'setting' ? 'connection setting' : 'shop default country';
      if (!country.taxesEnabled) {
        return `Prices are read for ${country.iso2} (${source}); taxes are switched off in the shop.`;
      }
      const rules = await client.listResources(
        'tax_rules',
        { custom: { id_country: country.countryId } },
        1
      );
      if (rules.length === 0) {
        return (
          `Warning: prices are read for ${country.iso2} (${source}), but no tax rule in the shop ` +
          `names ${country.iso2}, so taxed products will report no price. Set "salesCountryIso2" ` +
          `to the country you sell in.`
        );
      }
      return `Prices are read for ${country.iso2} (${source}).`;
    } catch {
      return 'The sales country could not be checked.';
    }
  }
}
