/**
 * Fulfillment Routing Service
 *
 * Owns the general fulfillment-routing model (#832, epic #732): read/replace
 * connection-scoped routing rules and resolve a routing decision for an order.
 *
 * `replaceRules` validates each rule's processor for **capability + topology**
 * compatibility (ADR-012) — it does NOT check method-granular eligibility
 * (the OQ-B1 `/shipment-management/delivery-services` question), which is a
 * #833 refinement layered behind this same seam. `resolve` falls back to the
 * `omp_fulfilled` default (today's PrestaShop-fulfilled behaviour) when no
 * rule matches, preserving no-regression.
 *
 * @module application/services
 * @implements {IFulfillmentRoutingService}
 */

import {
  FIRM_SCOPE_SERVICE_TOKEN,
  IFirmScopeService,
  type FirmScope,
} from '@openlinker/core/firms';
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import {
  type CoreCapability,
  IIntegrationsService,
  INTEGRATIONS_SERVICE_TOKEN,
} from '@openlinker/core/integrations';
import { CONNECTION_PORT_TOKEN, type ConnectionPort, type Connection } from '@openlinker/core/identifier-mapping';
import type { IFulfillmentRoutingService } from '../interfaces/fulfillment-routing.service.interface';
import { FULFILLMENT_ROUTING_REPOSITORY_TOKEN } from '../../mappings.tokens';
import { FulfillmentRoutingRepositoryPort } from '../../domain/ports/fulfillment-routing-repository.port';
import type { FulfillmentRoutingRule } from '../../domain/entities/fulfillment-routing-rule.entity';
import {
  type CandidateProcessor,
  FULFILLMENT_PROCESSOR_KIND,
  FulfillmentProcessorKindValues,
  normalizeParcelProfile,
  type FulfillmentProcessorKind,
  type FulfillmentRoutingQuery,
  type FulfillmentRoutingResolution,
  type FulfillmentRoutingRuleInput,
} from '../../domain/types/fulfillment-routing.types';
import { IncompatibleProcessorException } from '../../domain/exceptions/incompatible-processor.exception';
import { InvalidParcelProfileException } from '../../domain/exceptions/invalid-parcel-profile.exception';
import { DuplicateRoutingRuleException } from '../../domain/exceptions/duplicate-routing-rule.exception';
import { UnknownProviderServiceException } from '../../domain/exceptions/unknown-provider-service.exception';
import { ProviderServiceCatalogUnavailableException } from '../../domain/exceptions/provider-service-catalog-unavailable.exception';
// Type-only: `shipping` value-imports this context (MappingsModule, tokens), so a
// value import of its guard here would close a CJS module-load cycle.
import type {
  ShippingServiceCatalogReader,
  ShippingServiceOption,
} from '@openlinker/core/shipping';

/** Per-call catalog cache: `null` = the processor exposes no catalog. */
type CatalogCache = Map<string, ShippingServiceOption[] | null>;

/**
 * Capability a connection must declare to be an `omp_fulfilled` processor.
 * Typed as `CoreCapability` so a rename in the closed capability set fails at
 * compile time here.
 */
const ORDER_PROCESSOR_MANAGER_CAPABILITY: CoreCapability = 'OrderProcessorManager';
/**
 * Capability a connection must declare to be a label-generating processor.
 * `ShippingProviderManager` is an open/plugin capability (#763) — not a member
 * of the closed `CoreCapability` set — so it stays a bare literal here, matching
 * the InPost adapter manifest that registers it.
 */
const SHIPPING_PROVIDER_MANAGER_CAPABILITY = 'ShippingProviderManager';

@Injectable()
export class FulfillmentRoutingService implements IFulfillmentRoutingService {
  private readonly logger = new Logger(FulfillmentRoutingService.name);

  constructor(
    @Inject(FULFILLMENT_ROUTING_REPOSITORY_TOKEN)
    private readonly repository: FulfillmentRoutingRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connectionPort: ConnectionPort,
    @Inject(FIRM_SCOPE_SERVICE_TOKEN)
    private readonly firmScope: IFirmScopeService,
  ) {}

  async getRules(sourceConnectionId: string): Promise<FulfillmentRoutingRule[]> {
    // Validate existence (throws ConnectionNotFoundException → 404 on unknown),
    // but NOT active status — an operator can still read the routing config of a
    // disabled connection. Uniform "unknown connection → 404" with
    // getCandidateProcessors / replaceRules, which additionally require active
    // (they resolve adapter metadata via getAdapter).
    await this.connectionPort.get(sourceConnectionId);
    return this.repository.findBySourceConnectionId(sourceConnectionId);
  }

  async getCandidateProcessors(sourceConnectionId: string): Promise<CandidateProcessor[]> {
    // Validates the source exists + is active (throws ConnectionNotFound /
    // ConnectionDisabled, mapped to 404/400 at the HTTP boundary).
    await this.integrations.getAdapter(sourceConnectionId);

    // Metadata-only enumeration: `getAdapter` is a metadata-only lookup (no
    // adapter instance is constructed), so listing candidates can't fail on a
    // connection whose adapter wouldn't construct (e.g. missing credentials).
    const scope = await this.firmScope.forConnection(sourceConnectionId);
    const connections = (await this.connectionPort.list({ status: 'active' })).filter((connection) =>
      scope.allows(connection),
    );

    // Resolve each connection's adapter metadata concurrently (the lookups are
    // independent). A connection whose metadata can't be resolved (e.g. its
    // plugin was removed, leaving a stale adapterKey) is simply not an offerable
    // processor — drop it rather than blanking the whole candidate list.
    const resolved = await Promise.all(
      connections.map(async (connection) => {
        try {
          const { metadata } = await this.integrations.getAdapter(connection.id);
          return { connectionId: connection.id, capabilities: metadata.supportedCapabilities };
        } catch (error) {
          this.logger.debug(
            `Skipping connection ${connection.id} in candidate enumeration: ` +
              `adapter metadata unresolved (${(error as Error).message})`,
          );
          return null;
        }
      }),
    );

    // Promise.all preserves input order, so candidate order follows the
    // connection list deterministically.
    const candidates: CandidateProcessor[] = [];
    for (const entry of resolved) {
      if (!entry) continue;
      for (const processorKind of FulfillmentProcessorKindValues) {
        if (
          this.evaluateCompatibility(
            processorKind,
            sourceConnectionId,
            entry.connectionId,
            entry.capabilities,
          ).compatible
        ) {
          candidates.push({ processorKind, processorConnectionId: entry.connectionId });
        }
      }
    }
    return candidates;
  }

  async replaceRules(
    sourceConnectionId: string,
    items: FulfillmentRoutingRuleInput[],
  ): Promise<FulfillmentRoutingRule[]> {
    // Validate the whole batch before writing any — a single bad rule rejects
    // the entire replace (the repository's delete+insert is atomic). Validating
    // here keeps the `(source, method)` unique constraint and the connection FKs
    // from surfacing as raw QueryFailedErrors.
    this.assertNoDuplicateMethods(items);
    this.assertValidParcelProfiles(items);
    // The source must resolve to a known connection; getAdapter throws
    // ConnectionNotFoundException / ConnectionDisabledException otherwise.
    await this.integrations.getAdapter(sourceConnectionId);
    const catalogs: CatalogCache = new Map();
    let saved: FulfillmentRoutingRule[] | undefined;
    for (const item of items) {
      await this.assertCompatible(sourceConnectionId, item);
      // Only rules naming a new or changed service pay for a live catalog read:
      // an unchanged one was checked when saved (and `resolveService` still
      // refuses a since-withdrawn id at label time), so a broker outage does not
      // block saving edits to unrelated rules.
      if (item.providerServiceId != null) {
        saved ??= await this.repository.findBySourceConnectionId(sourceConnectionId);
        if (!this.isUnchangedService(saved, item)) {
          await this.assertKnownProviderService(item, item.providerServiceId, catalogs);
        }
      }
    }
    return this.repository.replaceForConnection(sourceConnectionId, items);
  }

  async resolve(query: FulfillmentRoutingQuery): Promise<FulfillmentRoutingResolution> {
    const { sourceConnectionId, sourceDeliveryMethodId } = query;

    if (sourceDeliveryMethodId) {
      const rule = await this.repository.findRule(sourceConnectionId, sourceDeliveryMethodId);
      if (rule) {
        const [active, scope] = await Promise.all([
          this.loadActiveConnections(),
          this.firmScope.forConnection(sourceConnectionId),
        ]);
        return this.toResolution(rule, active, scope);
      }
    }

    return this.defaultResolution();
  }

  /**
   * Batched counterpart to {@link resolve} (#1791) — resolves many orders'
   * `(source, method)` pairs in one pass, avoiding an N+1 repository round
   * trip for a page of orders. Groups queries by distinct `sourceConnectionId`
   * (typically 1-3 per page) and fetches each connection's full rule set once
   * via `findBySourceConnectionId` — the same read `getRules` uses — instead
   * of one `findRule` call per order. Returns resolutions in the same order
   * as `queries`, one-to-one.
   */
  async resolveBatch(
    queries: FulfillmentRoutingQuery[],
  ): Promise<FulfillmentRoutingResolution[]> {
    const connectionIds = Array.from(
      new Set(
        queries.filter((q) => q.sourceDeliveryMethodId !== null).map((q) => q.sourceConnectionId),
      ),
    );

    const ruleSets = await Promise.all(
      connectionIds.map((id) => this.repository.findBySourceConnectionId(id)),
    );
    const rulesByConnection = new Map(connectionIds.map((id, i) => [id, ruleSets[i]]));

    // Load the active-connection id set once for the whole batch (not per order),
    // so a matched rule's processor availability is a Set membership check.
    const anyRuleMatch = queries.some(
      (query) =>
        query.sourceDeliveryMethodId !== null &&
        (rulesByConnection.get(query.sourceConnectionId) ?? []).some(
          (r) => r.sourceDeliveryMethodId === query.sourceDeliveryMethodId,
        ),
    );
    const [active, scopes] = anyRuleMatch
      ? await Promise.all([
          this.loadActiveConnections(),
          this.firmScope.forConnections(connectionIds),
        ])
      : [new Map<string, Connection>(), new Map<string, FirmScope>()];

    return queries.map((query) => {
      if (query.sourceDeliveryMethodId) {
        const rule = (rulesByConnection.get(query.sourceConnectionId) ?? []).find(
          (r) => r.sourceDeliveryMethodId === query.sourceDeliveryMethodId,
        );
        if (rule) {
          return this.toResolution(rule, active, scopes.get(query.sourceConnectionId));
        }
      }
      return this.defaultResolution();
    });
  }

  /**
   * The ids of all currently-active connections — the same `status: 'active'`
   * gate {@link getCandidateProcessors} applies, reused here so a rule pointing
   * at a disabled processor resolves `processorAvailable: false` (#1799).
   */
  private async loadActiveConnections(): Promise<Map<string, Connection>> {
    const active = await this.connectionPort.list({ status: 'active' });
    return new Map(active.map((connection) => [connection.id, connection]));
  }

  /** Shared rule → resolution mapping between {@link resolve} and {@link resolveBatch}. */
  private toResolution(
    rule: FulfillmentRoutingRule,
    active: ReadonlyMap<string, Connection>,
    scope: FirmScope | undefined,
  ): FulfillmentRoutingResolution {
    const processor = active.get(rule.processorConnectionId);
    return {
      processorKind: rule.processorKind,
      processorConnectionId: rule.processorConnectionId,
      source: 'rule',
      // A carrier moved to another firm is as good as switched off here.
      processorAvailable: processor !== undefined && (scope?.allows(processor) ?? true),
      parcelProfile: rule.parcelProfile,
      providerServiceId: rule.providerServiceId,
    };
  }

  /**
   * Shared default fallback between {@link resolve} and {@link resolveBatch}:
   * today's PrestaShop-fulfilled default. Under fan-out there is no single
   * fulfilling OMP, so `processorConnectionId` is null.
   */
  private defaultResolution(): FulfillmentRoutingResolution {
    return {
      processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled,
      processorConnectionId: null,
      source: 'default',
      // No processor to gate on the default fallback — always available.
      processorAvailable: true,
      parcelProfile: null,
      providerServiceId: null,
    };
  }

  /**
   * Capability + topology compatibility for a single rule (write path).
   * Resolves the processor connection's adapter metadata (`getAdapter` throws
   * `ConnectionNotFoundException` / `ConnectionDisabledException` for an
   * invalid processor connection — those propagate unchanged) and delegates
   * the decision to the shared `evaluateCompatibility` predicate.
   */
  private async assertCompatible(
    sourceConnectionId: string,
    item: FulfillmentRoutingRuleInput,
  ): Promise<void> {
    const { processorKind, processorConnectionId } = item;
    const { metadata } = await this.integrations.getAdapter(processorConnectionId);
    await this.firmScope.assertMayWorkTogether(sourceConnectionId, processorConnectionId);
    const { compatible, reason } = this.evaluateCompatibility(
      processorKind,
      sourceConnectionId,
      processorConnectionId,
      metadata.supportedCapabilities,
    );
    if (!compatible) {
      throw new IncompatibleProcessorException(processorConnectionId, processorKind, reason);
    }
  }

  /**
   * A rule's `providerServiceId` must name a service in its processor's catalog
   * (#4497). A processor with no catalog - an OMP, or an own-contract carrier
   * that does not implement `ShippingServiceCatalogReader` - accepts none, since
   * the id would be silently ignored at label time.
   */
  private async assertKnownProviderService(
    item: FulfillmentRoutingRuleInput,
    providerServiceId: string,
    catalogs: CatalogCache,
  ): Promise<void> {
    const { sourceDeliveryMethodId, processorKind, processorConnectionId } = item;
    const unknownService = (reason: string): UnknownProviderServiceException =>
      new UnknownProviderServiceException(
        sourceDeliveryMethodId,
        processorConnectionId,
        providerServiceId,
        reason,
      );
    if (processorKind === FULFILLMENT_PROCESSOR_KIND.OmpFulfilled) {
      throw unknownService('an OMP-fulfilled processor generates no label and takes no service');
    }
    let services = catalogs.get(processorConnectionId);
    if (services === undefined) {
      services = await this.readCatalog(item);
      catalogs.set(processorConnectionId, services);
    }
    if (services === null) {
      throw unknownService('the processor exposes no shipping-service catalog');
    }
    if (!services.some((service) => service.id === providerServiceId)) {
      throw unknownService("the id is not in the processor's shipping-service catalog");
    }
  }

  /**
   * Read a processor's live catalog, or `null` when it has none. A failed read
   * is a provider condition, not a bad rule, so it surfaces as a retryable
   * `ProviderServiceCatalogUnavailableException` instead of an unmapped 500.
   */
  private async readCatalog(
    item: FulfillmentRoutingRuleInput,
  ): Promise<ShippingServiceOption[] | null> {
    const { sourceDeliveryMethodId, processorConnectionId } = item;
    const adapter = await this.integrations.getCapabilityAdapter<unknown>(
      processorConnectionId,
      SHIPPING_PROVIDER_MANAGER_CAPABILITY,
    );
    // Inline method probe mirroring `isShippingServiceCatalogReader` - see the
    // type-only import above for why the guard itself cannot be imported here.
    const listShippingServices = (adapter as Partial<ShippingServiceCatalogReader> | null)
      ?.listShippingServices;
    if (typeof listShippingServices !== 'function') {
      return null;
    }
    try {
      return await listShippingServices.call(adapter);
    } catch (error) {
      this.logger.warn(
        `Shipping-service catalog read failed for processor ${processorConnectionId}: ` +
          (error instanceof Error ? error.message : String(error)),
      );
      throw new ProviderServiceCatalogUnavailableException(
        sourceDeliveryMethodId,
        processorConnectionId,
        error,
      );
    }
  }

  /** True when the saved rule for this method already names the same processor + service. */
  private isUnchangedService(
    saved: FulfillmentRoutingRule[],
    item: FulfillmentRoutingRuleInput,
  ): boolean {
    return saved.some(
      (rule) =>
        rule.sourceDeliveryMethodId === item.sourceDeliveryMethodId &&
        rule.processorKind === item.processorKind &&
        rule.processorConnectionId === item.processorConnectionId &&
        rule.providerServiceId === item.providerServiceId,
    );
  }

  /**
   * Pure per-kind capability + topology predicate — the **single source of
   * truth** shared by `assertCompatible` (write-path validation) and
   * `getCandidateProcessors` (read-path offer-set). Keeping both paths on one
   * predicate guarantees the routing-config UI never offers a processor that
   * `replaceRules` would reject, nor hides one it would accept (#836).
   */
  private evaluateCompatibility(
    processorKind: FulfillmentProcessorKind,
    sourceConnectionId: string,
    processorConnectionId: string,
    capabilities: readonly string[],
  ): { compatible: boolean; reason: string } {
    switch (processorKind) {
      case FULFILLMENT_PROCESSOR_KIND.OmpFulfilled:
        return capabilities.includes(ORDER_PROCESSOR_MANAGER_CAPABILITY)
          ? { compatible: true, reason: '' }
          : {
              compatible: false,
              reason: `does not declare the ${ORDER_PROCESSOR_MANAGER_CAPABILITY} capability`,
            };

      case FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier:
        if (!capabilities.includes(SHIPPING_PROVIDER_MANAGER_CAPABILITY)) {
          return {
            compatible: false,
            reason: `does not declare the ${SHIPPING_PROVIDER_MANAGER_CAPABILITY} capability`,
          };
        }
        if (processorConnectionId === sourceConnectionId) {
          return {
            compatible: false,
            reason: 'an OL-managed carrier must be a connection distinct from the order source',
          };
        }
        return { compatible: true, reason: '' };

      case FULFILLMENT_PROCESSOR_KIND.SourceBrokered:
        if (!capabilities.includes(SHIPPING_PROVIDER_MANAGER_CAPABILITY)) {
          return {
            compatible: false,
            reason: `does not declare the ${SHIPPING_PROVIDER_MANAGER_CAPABILITY} capability`,
          };
        }
        if (processorConnectionId !== sourceConnectionId) {
          return {
            compatible: false,
            reason: 'a source-brokered processor must be the order source connection itself',
          };
        }
        return { compatible: true, reason: '' };

      default: {
        // Exhaustiveness guard: a new FulfillmentProcessorKind added without a
        // matching compatibility rule must fail loud, never pass unvalidated.
        const exhaustive: never = processorKind;
        return {
          compatible: false,
          reason: `unknown processor kind '${String(exhaustive)}' has no compatibility rule`,
        };
      }
    }
  }

  /**
   * Reject a replace batch that maps the same `sourceDeliveryMethodId` to more
   * than one processor — the persisted shape is one rule per `(source, method)`.
   */
  private assertValidParcelProfiles(items: FulfillmentRoutingRuleInput[]): void {
    for (const { sourceDeliveryMethodId, parcelProfile } of items) {
      if (normalizeParcelProfile(parcelProfile) === 'incomplete-dimensions') {
        throw new InvalidParcelProfileException(sourceDeliveryMethodId);
      }
    }
  }

  private assertNoDuplicateMethods(items: FulfillmentRoutingRuleInput[]): void {
    const seen = new Set<string>();
    for (const { sourceDeliveryMethodId } of items) {
      if (seen.has(sourceDeliveryMethodId)) {
        throw new DuplicateRoutingRuleException(sourceDeliveryMethodId);
      }
      seen.add(sourceDeliveryMethodId);
    }
  }
}
