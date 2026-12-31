/**
 * Base Connection Tester Adapter
 *
 * One call, `getInventories`: it proves the token and answers whether the
 * configured catalogue, price group, language and warehouse still exist. Never
 * throws; the token is never logged or returned.
 *
 * @module libs/integrations/baselinker/src/infrastructure/adapters
 * @implements {ConnectionTesterPort}
 */
import type {
  ConnectionTesterPort,
  ConnectionTestResult,
  CredentialsResolverPort,
} from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { Logger } from '@openlinker/shared/logging';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import { resolveBaselinkerToken } from '../../application/baselinker-adapter.factory';
import { BASELINKER_DEFAULT_RATE_LIMIT } from '../../baselinker.constants';
import { BaselinkerApiError } from '../../domain/exceptions/baselinker-api.error';
import { BaselinkerConfigException } from '../../domain/exceptions/baselinker-config.exception';
import { BaselinkerNetworkError } from '../../domain/exceptions/baselinker-network.error';
import { parseBaselinkerConfig } from '../../domain/policies/baselinker-config.policy';
import { baselinkerEntries } from '../../domain/policies/baselinker-wire.policy';
import type { BaselinkerInventory } from '../../domain/types/baselinker-api.types';
import type { BaselinkerResolvedConfig } from '../../domain/types/baselinker-config.types';
import { BaselinkerHttpClient } from '../http/baselinker-http-client';

type Verdict = Omit<ConnectionTestResult, 'latencyMs'>;

export class BaselinkerConnectionTesterAdapter implements ConnectionTesterPort {
  private readonly logger = new Logger(BaselinkerConnectionTesterAdapter.name);

  constructor(private readonly http: HttpTransportFactoryPort) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    const verdict = await this.probe(connection, credentialsResolver).catch((error: unknown) =>
      this.toFailure(error, connection.id),
    );
    return { ...verdict, latencyMs: Date.now() - startedAt };
  }

  private async probe(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<Verdict> {
    const parsed = parseBaselinkerConfig(connection.config);
    if (!parsed.ok) {
      return misconfigured(
        `Invalid connection config: ${parsed.issues.map((i) => `${i.path} ${i.message}`).join('; ')}`,
      );
    }
    const token = await resolveBaselinkerToken(connection, credentialsResolver);
    const client = new BaselinkerHttpClient(
      token,
      this.http.forConnection(connection, BASELINKER_DEFAULT_RATE_LIMIT),
    );
    const { inventories } = await client.call('getInventories', {});
    return checkCatalogue(parsed.config, inventories ?? []);
  }

  private toFailure(error: unknown, connectionId: string): Verdict {
    if (error instanceof BaselinkerConfigException) {
      return misconfigured(error.message);
    }
    if (error instanceof BaselinkerApiError) {
      if (error.isTokenRejected()) {
        return {
          success: false,
          outcome: 'unauthorized',
          message:
            'Base rejected the API token. Check that it was copied whole and that it was not ' +
            'replaced by a newer one in the Base panel',
        };
      }
      if (error.isAccountBlocked()) {
        return { success: false, outcome: 'account-blocked', message: error.message };
      }
      this.logger.warn(`Base connection test failed (connection: ${connectionId}): ${error.message}`);
      return { success: false, outcome: 'unexpected-status', status: error.statusCode, message: error.message };
    }
    const message = error instanceof Error ? error.message : String(error);
    this.logger.warn(`Base connection test failed (connection: ${connectionId}): ${message}`);
    return error instanceof BaselinkerNetworkError
      ? { success: false, outcome: error.timedOut ? 'timeout' : 'unreachable', message }
      : { success: false, outcome: 'failed', message };
  }
}

function checkCatalogue(
  config: BaselinkerResolvedConfig,
  inventories: readonly BaselinkerInventory[],
): Verdict {
  const catalogue = inventories.find((row) => Number(row.inventory_id) === config.inventoryId);
  if (catalogue === undefined) {
    return misconfigured(`The Base account has no catalogue with id ${config.inventoryId}`);
  }
  const priceGroups = baselinkerEntries(catalogue.price_groups).map(([, id]) => Number(id));
  if (!priceGroups.includes(config.priceGroupId)) {
    return misconfigured(
      `Price group ${config.priceGroupId} is not enabled in the Base catalogue "${catalogue.name}"`,
    );
  }
  const languages = baselinkerEntries(catalogue.languages).map(([, language]) => language);
  if (config.language !== null && !languages.includes(config.language)) {
    return misconfigured(
      `The Base catalogue "${catalogue.name}" has no language "${config.language}"`,
    );
  }
  const warehouses = baselinkerEntries(catalogue.warehouses).map(([, id]) => id);
  if (config.warehouseId !== null && !warehouses.includes(config.warehouseId)) {
    return misconfigured(
      `The Base catalogue "${catalogue.name}" has no warehouse "${config.warehouseId}"`,
    );
  }
  return { success: true, status: 200, outcome: 'ok', message: 'OK' };
}

function misconfigured(message: string): Verdict {
  return { success: false, outcome: 'misconfigured', message };
}
