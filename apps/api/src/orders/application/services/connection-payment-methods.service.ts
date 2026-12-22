/**
 * Connection Payment Methods Service (#3774)
 *
 * Discovery read behind the operator's payment-method map: composes OL's own
 * observed identifiers (`orders`) with the connection's adapter (`integrations`),
 * so it lives in the host interface layer like `SourceFulfillmentStatusService`.
 *
 * Classification goes through the SAME resolver ingestion uses
 * (`resolveSourcePaymentMethod`), so what is reported is what is written.
 * A failed orders read is a 5xx - an empty list there would read as "no
 * gateways seen" - while an unresolvable adapter only degrades `mapSupport`.
 *
 * @module apps/api/src/orders/application/services
 * @implements {IConnectionPaymentMethodsService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  IOrderRecordService,
  ORDER_RECORD_SERVICE_TOKEN,
  PAYMENT_METHOD_MAP_CONFIG_KEY,
  isPlatformPaymentMethodClassifier,
  isSourceOptionsReader,
  normalizeSourcePaymentMethodKey,
  readPaymentMethodMap,
  resolveSourcePaymentMethod,
  type OrderSourcePort,
  type PaymentMethod,
  type PlatformPaymentMethodClassifier,
} from '@openlinker/core/orders';
import { ConnectionNotFoundException } from '@openlinker/core/identifier-mapping';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import { Logger } from '@openlinker/shared/logging';
import {
  CONNECTION_SERVICE_TOKEN,
  type IConnectionService,
} from '../../../integrations/application/interfaces/connection.service.interface';
import { PaymentMethodMapUnsupportedError } from '../errors/payment-method-map.errors';
import type { IConnectionPaymentMethodsService } from '../interfaces/connection-payment-methods.service.interface';
import type {
  AllPaymentMethodsView,
  ConnectionPaymentMethodsGroup,
  ConnectionPaymentMethodsView,
  PaymentMethodMapEntryResult,
  PaymentMethodMapSupport,
} from '../types/connection-payment-methods.types';

const WINDOW_DAYS = 90;
const MAX_ITEMS = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class ConnectionPaymentMethodsService implements IConnectionPaymentMethodsService {
  private readonly logger = new Logger(ConnectionPaymentMethodsService.name);

  constructor(
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecords: IOrderRecordService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(CONNECTION_SERVICE_TOKEN)
    private readonly connections: IConnectionService
  ) {}

  async listObservedAll(): Promise<AllPaymentMethodsView> {
    const sources = await this.integrations.listCapabilityAdapters<OrderSourcePort>({
      capability: 'OrderSource',
      lazy: true,
    });
    const connections = await Promise.all(
      sources.map(async ({ connection }): Promise<ConnectionPaymentMethodsGroup> => {
        const base = {
          connectionId: connection.id,
          connectionName: connection.name,
          platformType: connection.platformType,
        };
        try {
          return { ...base, ...(await this.listObserved(connection.id)) };
        } catch (error) {
          // One unreadable connection must not blank the whole page; it is
          // reported as "could not be asked", never as "no payments".
          this.logger.warn(
            `payment_methods_all_connection_failed: ${connection.id}: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
          return { ...base, mapSupport: 'unknown', windowDays: WINDOW_DAYS, items: [] };
        }
      })
    );
    return { windowDays: WINDOW_DAYS, connections };
  }

  async setMapEntry(
    connectionId: string,
    sourcePaymentMethod: string,
    method: PaymentMethod | null
  ): Promise<PaymentMethodMapEntryResult> {
    const key = normalizeSourcePaymentMethodKey(sourcePaymentMethod);
    // Read-modify-write of this ONE key, sent as a configPatch so the server
    // merges it against the config it reads itself: no other key can be lost.
    const connection = await this.connections.get(connectionId);
    // A source that sets the kind itself never reads the map: an entry would
    // fill the waiting orders and the next sync would write `unknown` back.
    // Removing an entry stays allowed, and an unresolvable adapter ('unknown')
    // is not refused, since the entry applies once the adapter answers.
    if (method !== null) {
      const { mapSupport } = await this.resolveClassifier(connectionId, connection);
      if (mapSupport === 'unsupported') {
        throw new PaymentMethodMapUnsupportedError(connectionId);
      }
    }
    const current = connection.config?.[PAYMENT_METHOD_MAP_CONFIG_KEY];
    const entries: [string, string][] =
      typeof current === 'object' && current !== null && !Array.isArray(current)
        ? Object.entries(current).filter(
            ([existing]) => normalizeSourcePaymentMethodKey(existing) !== key
          )
        : [];
    if (method !== null) {
      entries.push([key, method]);
    }
    await this.connections.update(connectionId, {
      configPatch: { [PAYMENT_METHOD_MAP_CONFIG_KEY]: Object.fromEntries(entries) },
    });

    const filledOrders =
      method === null
        ? 0
        : await this.orderRecords.fillUnknownPaymentMethodForKey(connectionId, key, method);
    return { sourcePaymentMethod: key, method, filledOrders };
  }

  async getMapSupport(connectionId: string): Promise<PaymentMethodMapSupport> {
    const connection = await this.loadConnection(connectionId);
    return (await this.resolveClassifier(connectionId, connection)).mapSupport;
  }

  async listObserved(connectionId: string): Promise<ConnectionPaymentMethodsView> {
    const connection = await this.loadConnection(connectionId);
    const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS);
    const observed = await this.orderRecords.listObservedSourcePaymentMethods(
      connectionId,
      since,
      MAX_ITEMS
    );

    const { mapSupport, classifier, adapter } = await this.resolveClassifier(
      connectionId,
      connection
    );
    const map = readPaymentMethodMap(connection?.config);
    const fallbackLabels = observed.some((row) => row.label === null)
      ? await this.readSourceLabels(connectionId, adapter)
      : new Map<string, string>();

    const items = observed.map((rawRow) => {
      const row = {
        ...rawRow,
        label: rawRow.label ?? fallbackLabels.get(rawRow.sourcePaymentMethod) ?? null,
      };
      if (classifier === null) {
        return {
          ...row,
          platformMethod: null,
          operatorMethod: null,
          resolvedMethod: null,
          resolvedBy: null,
        };
      }
      const platformMethod = classifier.classifyPlatformPaymentMethod(row.sourcePaymentMethod);
      const resolved = resolveSourcePaymentMethod({
        platformMethod,
        sourcePaymentMethod: row.sourcePaymentMethod,
        map,
      });
      return {
        ...row,
        platformMethod,
        operatorMethod: map.get(normalizeSourcePaymentMethodKey(row.sourcePaymentMethod)) ?? null,
        resolvedMethod: resolved.method,
        resolvedBy: resolved.resolvedBy,
      };
    });

    return { mapSupport, windowDays: WINDOW_DAYS, items };
  }

  /** Null when the connection exists but cannot be resolved (e.g. disabled). */
  private async loadConnection(connectionId: string): Promise<Connection | null> {
    try {
      return (await this.integrations.getAdapter(connectionId)).connection;
    } catch (error) {
      if (error instanceof ConnectionNotFoundException) {
        throw error;
      }
      this.logger.warn(
        `payment_methods_connection_unresolved: ${connectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return null;
    }
  }

  /**
   * Names from the connection's own payment list (#3775), for sources whose
   * orders carry only an id (Shoper's numeric payment id). Best-effort: a
   * failed list leaves the id as the only name, never fails the read.
   */
  private async readSourceLabels(
    connectionId: string,
    adapter: OrderSourcePort | null
  ): Promise<Map<string, string>> {
    if (adapter === null || !isSourceOptionsReader(adapter)) {
      return new Map();
    }
    try {
      const options = await adapter.listPaymentMethods();
      return new Map(
        options
          .filter((option) => option.label.trim() !== '' && option.label !== option.value)
          .map((option) => [normalizeSourcePaymentMethodKey(option.value), option.label.trim()])
      );
    } catch (error) {
      this.logger.warn(
        `payment_methods_labels_unavailable: ${connectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return new Map();
    }
  }

  private async resolveClassifier(
    connectionId: string,
    connection: Connection | null
  ): Promise<{
    mapSupport: PaymentMethodMapSupport;
    classifier: PlatformPaymentMethodClassifier | null;
    adapter: OrderSourcePort | null;
  }> {
    if (connection === null) {
      return { mapSupport: 'unknown', classifier: null, adapter: null };
    }
    try {
      const adapter = await this.integrations.getCapabilityAdapter<OrderSourcePort>(
        connectionId,
        'OrderSource'
      );
      if (!isPlatformPaymentMethodClassifier(adapter)) {
        return { mapSupport: 'unsupported', classifier: null, adapter };
      }
      return { mapSupport: 'supported', classifier: adapter, adapter };
    } catch (error) {
      this.logger.warn(
        `payment_methods_adapter_unresolved: ${connectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return { mapSupport: 'unknown', classifier: null, adapter: null };
    }
  }
}
