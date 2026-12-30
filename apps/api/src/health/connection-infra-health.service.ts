/**
 * Connection Infra Health Service
 *
 * Rolls up the health of infrastructure-bearing connections (connections
 * that back a real shop/warehouse system, e.g. WooCommerce) into the
 * dashboard's Infrastructure panel (#1619). "Infrastructure-bearing" is
 * defined by capability, not by platform name — any adapter advertising
 * `ProductMaster` and/or `InventoryMaster` qualifies, so a future adapter
 * with the same capability shape is picked up automatically. Marketplace
 * adapters (Allegro, Erli, …) never qualify and are left to the existing
 * "Connection health" panel.
 *
 * Discovery goes through `IIntegrationsService.listCapabilityAdapters` (the
 * same seam `OrderSyncService` and every other core consumer uses) rather
 * than hand-rolling a `metadata.supportedCapabilities` check, so a
 * connection with the capability disabled via `enabledCapabilities` (e.g. a
 * WooCommerce connection with `InventoryMaster` turned off in favor of
 * `OfferManager` — see the mutual-exclusion note in
 * docs/architecture-overview.md) is correctly excluded here too.
 *
 * @module apps/api/src/health
 * @implements {IConnectionInfraHealthService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import {
  getCurrentPriority,
  getCurrentRateLimitSignal,
  runWithPriority,
} from '@openlinker/shared/rate-limit';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { IIntegrationsService } from '@openlinker/core/integrations';
import type { ConnectionTestResult } from '@openlinker/core/integrations';
import { INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import { IConnectionService } from '../integrations/application/interfaces/connection.service.interface';
import { CONNECTION_SERVICE_TOKEN } from '../integrations/application/interfaces/connection.service.interface';
import type { IConnectionInfraHealthService } from './connection-infra-health.service.interface';
import type { ConnectionHealthEntry } from './dev-stack-health.types';
import { ProbeRequestObserver } from './probe-request-observer';
import { HealthCheckTimeoutError, withTimeout } from './with-timeout.util';

const INFRA_CAPABILITIES = ['ProductMaster', 'InventoryMaster'];
const CHECK_TIMEOUT_MS = 5000;
const TIMEOUT_MESSAGE = `Infra connection health check timed out after ${CHECK_TIMEOUT_MS}ms`;
const NETWORK_FAILURE_MESSAGE = 'A request to the system failed at the network';

@Injectable()
export class ConnectionInfraHealthService implements IConnectionInfraHealthService {
  private readonly logger = new Logger(ConnectionInfraHealthService.name);

  constructor(
    @Inject(CONNECTION_SERVICE_TOKEN)
    private readonly connectionService: IConnectionService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService
  ) {}

  async checkInfraConnections(): Promise<ConnectionHealthEntry[]> {
    const infraConnections = await this.discoverInfraBearingConnections();
    if (infraConnections.length === 0) {
      return [];
    }

    return Promise.all(infraConnections.map((connection) => this.checkConnection(connection)));
  }

  /**
   * Discover active connections that both (a) have an adapter advertising an
   * infra-bearing capability and (b) have that capability enabled on the
   * connection itself. `listCapabilityAdapters` already intersects
   * `metadata.supportedCapabilities` with `connection.enabledCapabilities`
   * per capability (#1619 review) — called once per infra capability since
   * the port only takes a single capability, then deduped by connection id
   * (a connection may qualify via both `ProductMaster` and `InventoryMaster`).
   */
  private async discoverInfraBearingConnections(): Promise<Connection[]> {
    const byConnectionId = new Map<string, Connection>();

    for (const capability of INFRA_CAPABILITIES) {
      const entries = await this.integrationsService.listCapabilityAdapters<unknown>({
        capability,
        lazy: true,
      });
      for (const entry of entries) {
        byConnectionId.set(entry.connectionId, entry.connection);
      }
    }

    return Array.from(byConnectionId.values());
  }

  private async checkConnection(connection: Connection): Promise<ConnectionHealthEntry> {
    const observer = new ProbeRequestObserver();
    const entry = {
      connectionId: connection.id,
      name: connection.name,
      platformType: connection.platformType,
    };
    const notChecked: ConnectionHealthEntry = {
      ...entry,
      status: 'warning',
      message: "Not checked: the probe ran out of time in OpenLinker's own rate-limit queue",
      reason: 'held-in-own-queue',
    };
    const networkFailure: ConnectionHealthEntry = {
      ...entry,
      status: 'error',
      message: NETWORK_FAILURE_MESSAGE,
    };

    try {
      const result = await this.probe(connection.id, observer);
      if (result.success) {
        return { ...entry, status: 'ok' };
      }
      if (!observer.wasHeldInQueue()) {
        return { ...entry, status: 'error', message: result.message };
      }
      // The test can fail on the dropped request first and never see this one fail.
      return observer.failedAtNetwork() ? networkFailure : this.notChecked(notChecked);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      const timedOut = error instanceof HealthCheckTimeoutError;
      const held = observer.wasHeldInQueue() && !observer.isAwaitingAnswer();
      if (held && !observer.failedAtNetwork()) {
        return this.notChecked(notChecked);
      }
      this.logger.warn(
        `Infra connection health check ${timedOut ? 'timed out' : 'failed'} for ${connection.id}: ${errorMessage}`
      );
      // Held, so the error can name the dropped request instead of the network failure.
      if (held) return networkFailure;
      return { ...entry, status: timedOut ? 'error' : 'warning', message: errorMessage };
    }
  }

  /** Logged like a timeout, so an operator who sees "Not checked" has a server-side line to match. */
  private notChecked(result: ConnectionHealthEntry): ConnectionHealthEntry {
    this.logger.warn(
      `Infra connection health check not run for ${result.connectionId}: the probe was held in OpenLinker's own rate-limit queue`
    );
    return result;
  }

  /** Ties the probe's own limit to the caller's signal, e.g. a client that went away. */
  private async probe(
    connectionId: string,
    observer: ProbeRequestObserver
  ): Promise<ConnectionTestResult> {
    const limit = new AbortController();
    const caller = getCurrentRateLimitSignal();
    const onCallerAbort = (): void => limit.abort();
    // An already-aborted signal never fires 'abort', so check it before listening.
    if (caller?.aborted) limit.abort();
    else caller?.addEventListener('abort', onCallerAbort, { once: true });
    try {
      return await this.runProbe(connectionId, observer, limit);
    } finally {
      caller?.removeEventListener('abort', onCallerAbort);
    }
  }

  /**
   * Runs the connection test under a time limit. At the limit, requests that
   * still wait in OpenLinker's queue are dropped and never reach the system. A
   * request that was sent shortly before still gets its full time to be
   * answered, so one probe takes at most twice the limit. That holds also when
   * the test sends in parallel and fails on the dropped request first.
   */
  private async runProbe(
    connectionId: string,
    observer: ProbeRequestObserver,
    limit: AbortController
  ): Promise<ConnectionTestResult> {
    const test = runWithPriority(
      { priority: getCurrentPriority(), signal: limit.signal, observer },
      () => this.connectionService.testConnection(connectionId)
    );

    try {
      const result = await this.awaitTest(test, observer, limit);
      if (!result.success) await this.awaitSentRequests(observer);
      return result;
    } catch (error) {
      if (!(error instanceof HealthCheckTimeoutError)) await this.awaitSentRequests(observer);
      throw error;
    }
  }

  private async awaitTest(
    test: Promise<ConnectionTestResult>,
    observer: ProbeRequestObserver,
    limit: AbortController
  ): Promise<ConnectionTestResult> {
    try {
      return await withTimeout(test, TIMEOUT_MESSAGE, CHECK_TIMEOUT_MS);
    } catch (error) {
      if (!(error instanceof HealthCheckTimeoutError)) throw error;
      observer.closeQueue();
      limit.abort();
      const remainingMs = observer.remainingAnswerMs(CHECK_TIMEOUT_MS);
      if (remainingMs === 0) throw error;
      return withTimeout(test, TIMEOUT_MESSAGE, remainingMs);
    }
  }

  /** The test failed, maybe on a dropped request: a sent one still gets its time. */
  private async awaitSentRequests(observer: ProbeRequestObserver): Promise<void> {
    if (!observer.wasHeldInQueue()) return;
    await withTimeout(
      observer.sentRequestsEnded(),
      TIMEOUT_MESSAGE,
      observer.remainingAnswerMs(CHECK_TIMEOUT_MS)
    );
  }
}
