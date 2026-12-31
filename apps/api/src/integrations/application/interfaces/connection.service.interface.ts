/**
 * Connection Service Interface
 *
 * Defines the contract for connection management operations in the API layer.
 * Wraps the ConnectionPort from core library with validation and error handling.
 *
 * @module apps/api/src/integrations/application/interfaces
 * @see {@link ConnectionService} for the implementation
 */
import type { OrderSyncStart } from '@openlinker/core/sync';
import type { Connection, ConnectionFilters } from '@openlinker/core/identifier-mapping';
import type {
  ConnectionTestResult,
  WebhookProvisioningResult,
} from '@openlinker/core/integrations';
import type {
  ConnectionCreateInput,
  ConnectionUpdateInput,
  OrderImportRequest,
  OrderSyncRestartResult,
} from './connection.service.types';

export type {
  ConnectionCreateInput,
  ConnectionUpdateInput,
  OrderImportRequest,
  OrderSyncRestartResult,
};

export const CONNECTION_SERVICE_TOKEN = Symbol('IConnectionService');

/** Result of `IConnectionService.updateWithEffects` (#4460). */
export interface ConnectionUpdateResult {
  connection: Connection;
  removedQueuedJobs: number | null;
}

export interface IConnectionService {
  /**
   * Create a new connection
   * @param payload - Connection creation payload
   * @returns Created Connection entity
   */
  create(payload: ConnectionCreateInput): Promise<Connection>;

  /**
   * List connections with optional filters
   * @param filters - Optional filter criteria
   * @returns Array of Connection entities
   */
  list(filters?: ConnectionFilters): Promise<Connection[]>;

  /**
   * Get connection by ID
   * @param connectionId - The connection identifier (UUID)
   * @returns Connection entity or throws if not found
   */
  get(connectionId: string): Promise<Connection>;

  /**
   * Update an existing connection
   * @param connectionId - The connection identifier (UUID)
   * @param patch - Partial update payload
   * @returns Updated Connection entity or throws if not found
   */
  update(connectionId: string, patch: ConnectionUpdateInput): Promise<Connection>;

  /**
   * `update`, also reporting how many queued jobs of a capability switched off
   * were discarded (#4460); `null` when the discard failed after the save.
   */
  updateWithEffects(
    connectionId: string,
    patch: ConnectionUpdateInput
  ): Promise<ConnectionUpdateResult>;

  /**
   * Advisory (#1594): return non-blocking warnings about a connection sharing a
   * provider-side rate-limit bucket with another active connection (same adapter
   * + same seller tax id). Empty when there is no collision. Never throws.
   *
   * @param connection - The just-created/updated connection to check
   * @returns Zero or more operator-facing warning strings
   */
  findSharedRateLimitBucketWarnings(connection: Connection): Promise<string[]>;

  /**
   * Rotate the credentials stored for a connection. Writes to the credential
   * row referenced by `credentialsRef`; the connection row is not modified.
   *
   * @param connectionId - The connection identifier (UUID)
   * @param credentials - Platform-specific credential payload (replaces stored value)
   */
  updateCredentials(connectionId: string, credentials: Record<string, unknown>): Promise<void>;

  /**
   * Probe the connection using its adapter-specific tester. Never throws on
   * network/auth failures — always returns a structured result for the UI.
   *
   * @param connectionId - The connection identifier (UUID)
   * @returns Structured test result
   */
  /** `recordLogin` also saves whether the platform accepted the login. */
  testConnection(
    connectionId: string,
    options?: { recordLogin?: boolean }
  ): Promise<ConnectionTestResult>;

  /**
   * Auto-provision webhook configuration on the external platform for this
   * connection. Routes to the adapter-specific provisioner via the registry;
   * throws `BadRequestException` if the connection's adapter does not support
   * webhook auto-provisioning.
   *
   * @param connectionId - The connection identifier (UUID)
   * @param actorUserId - Optional ID of the user triggering the install (for audit)
   * @returns Structured result with `webhooksConfigured`, `testPingTriggered`, optional `warning`
   */
  installWebhooks(connectionId: string, actorUserId?: string): Promise<WebhookProvisioningResult>;

  /** Restart the order sync from a new start: only new, from a date, or all history (#4228). */
  restartOrderSync(connectionId: string, start: OrderSyncStart): Promise<OrderSyncRestartResult>;

  /** Import orders for a chosen range on demand; returns the run id of the first queued page (#4228). */
  startOrderImport(connectionId: string, request: OrderImportRequest): Promise<{ runId: string }>;

  /** Set the floor "orders placed from" (ISO date-time), or remove it with null (#4776). */
  setOrdersPlacedFrom(
    connectionId: string,
    placedFrom: string | null
  ): Promise<{ placedFrom: string | null }>;

  /**
   * Disable a connection
   * @param connectionId - The connection identifier (UUID)
   * @returns Disabled Connection entity or throws if not found
   */
  disable(connectionId: string): Promise<Connection>;

  /**
   * Archive (soft delete) a disabled connection (#3657): removes its stored
   * credential and hides it from every list. Idempotent on an archived row;
   * 409 for any other status.
   *
   * A consumer that resolves a referenced connection by enumerating
   * `ConnectionPort.list()` loses an archived referent, while one that uses
   * `get()` keeps it - pick `get()` when the referent must still resolve.
   * `config.masterCatalogConnectionId` is resolved through the list (the
   * mapping pages), so archiving is refused with `ConnectionInUseException`
   * (409) while any non-archived connection still names this one as its
   * catalog. `fulfillment_routing_rules`, `routing_decisions.routerConnectionId`
   * and the authority claims in `config` resolve through `get()` or capability
   * listings, so they need no refusal.
   */
  archive(connectionId: string): Promise<Connection>;

  /**
   * Restore an archived connection to `disabled`. Its credential is not
   * restored - it must be re-entered before the connection can be enabled.
   * 409 for any status other than `archived`.
   */
  restore(connectionId: string): Promise<Connection>;
}
