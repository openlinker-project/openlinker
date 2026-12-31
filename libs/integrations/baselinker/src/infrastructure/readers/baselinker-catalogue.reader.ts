/**
 * Base Catalogue Reader
 *
 * Lists the catalogues of a Base account with their price groups, languages and
 * warehouses, for the pickers of the setup wizard and the connection edit page. It never reads
 * `connection.config`, because the picker is how an operator fixes a wrong one.
 *
 * The wizard asks before a connection exists, so there is no connection-bound
 * transport to pace its three reads (the Allegro / Shopify setup precedent).
 *
 * @module libs/integrations/baselinker/src/infrastructure/readers
 * @implements {IBaselinkerCatalogueReader}
 */
import type { ConnectionPort } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { FetchLike, HttpTransportFactoryPort } from '@openlinker/shared/http';

import { resolveBaselinkerToken } from '../../application/baselinker-adapter.factory';
import { BASELINKER_DEFAULT_RATE_LIMIT, BASELINKER_PLATFORM_TYPE } from '../../baselinker.constants';
import { BaselinkerConfigException } from '../../domain/exceptions/baselinker-config.exception';
import { baselinkerEntries } from '../../domain/policies/baselinker-wire.policy';
import type {
  BaselinkerInventory,
  BaselinkerPriceGroup,
  BaselinkerWarehouse,
} from '../../domain/types/baselinker-api.types';
import type {
  BaselinkerCatalogueOption,
  IBaselinkerCatalogueReader,
} from '../../domain/types/baselinker-catalogue.types';
import { BaselinkerHttpClient } from '../http/baselinker-http-client';

// eslint-disable-next-line no-restricted-globals -- three reads with a pasted token during setup; no Connection exists yet, so no connection-bound transport is resolvable
const setupFetch: FetchLike = (input, init) => fetch(input, init);

export class BaselinkerCatalogueReader implements IBaselinkerCatalogueReader {
  constructor(
    private readonly connectionPort: ConnectionPort,
    private readonly credentialsResolver: CredentialsResolverPort,
    private readonly http: HttpTransportFactoryPort,
    private readonly fetchBeforeConnection: FetchLike = setupFetch,
  ) {}

  listForToken(token: string): Promise<BaselinkerCatalogueOption[]> {
    return readCatalogues(new BaselinkerHttpClient(token.trim(), this.fetchBeforeConnection));
  }

  async listForConnection(connectionId: string): Promise<BaselinkerCatalogueOption[]> {
    const connection = await this.connectionPort.get(connectionId);
    if (connection.platformType !== BASELINKER_PLATFORM_TYPE) {
      throw new BaselinkerConfigException(connectionId, 'not a Base connection');
    }
    return readCatalogues(
      new BaselinkerHttpClient(
        await resolveBaselinkerToken(connection, this.credentialsResolver),
        this.http.forConnection(connection, BASELINKER_DEFAULT_RATE_LIMIT),
      ),
    );
  }
}

async function readCatalogues(client: BaselinkerHttpClient): Promise<BaselinkerCatalogueOption[]> {
  // One after the other: a rejected token then costs one call, not three.
  const { inventories } = await client.call('getInventories', {});
  const { price_groups: priceGroups } = await client.call('getInventoryPriceGroups', {});
  const { warehouses } = await client.call('getInventoryWarehouses', {});
  return toCatalogueOptions(inventories ?? [], priceGroups ?? [], warehouses ?? []);
}

export function toCatalogueOptions(
  inventories: readonly BaselinkerInventory[],
  priceGroups: readonly BaselinkerPriceGroup[],
  warehouses: readonly BaselinkerWarehouse[] = [],
): BaselinkerCatalogueOption[] {
  // A stock map names a warehouse `<type>_<id>`; the warehouse list gives its name.
  const warehouseNames = new Map(
    warehouses.map((row) => [`${row.warehouse_type}_${row.warehouse_id}`, row.name?.trim() || null]),
  );
  return inventories
    .map((inventory) => {
      const enabled = new Set(baselinkerEntries(inventory.price_groups).map(([, id]) => Number(id)));
      return {
        id: String(inventory.inventory_id),
        name: inventory.name,
        isDefault: inventory.is_default === true,
        languages: baselinkerEntries(inventory.languages).map(([, language]) => language),
        defaultLanguage: inventory.default_language ?? null,
        defaultPriceGroupId: inventory.default_price_group ? String(inventory.default_price_group) : null,
        priceGroups: priceGroups
          .filter((group) => enabled.has(group.price_group_id))
          .map((group) => ({
            id: String(group.price_group_id),
            name: group.name,
            currency: group.currency ?? null,
          })),
        warehouses: baselinkerEntries(inventory.warehouses).map(([, id]) => ({
          id,
          name: warehouseNames.get(id) ?? id,
          isDefault: inventory.default_warehouse === id,
        })),
      };
    })
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
}
