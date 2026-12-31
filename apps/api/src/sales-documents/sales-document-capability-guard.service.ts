/**
 * Sales-Document Capability Guard Service (#2170)
 *
 * The ONE connection-capability check the mockup describes ("a rule pointing
 * `Invoice → eparagony.pl` is rejected before it can save, since eparagony.pl
 * carries no `Invoicing` capability") — deliberately placed HERE, at the API
 * layer, rather than inside `libs/core/src/sales-documents`. That core
 * concern is pinned as a zero-outbound-CORE-context-edge leaf
 * (`barrel-purity.spec.ts`); injecting `IIntegrationsService` there to
 * resolve a connection's capabilities would add exactly the cross-context
 * edge that property forbids. This service already has `IIntegrationsService`
 * in scope, so it does the check and the controller calls it BEFORE
 * delegating to the core `ISalesDocumentRulesService`.
 *
 * Reuses `resolveSalesDocumentRouting`'s own `REQUIRED_CAPABILITY_BY_CORE_KIND`
 * map (`@openlinker/core/sales-documents`) rather than a separately maintained
 * copy, so this save-time check and the routing resolver's own structural
 * check can never drift apart.
 *
 * @module apps/api/src/sales-documents
 */
import { SALES_SPACE_SCOPE_SERVICE_TOKEN, ISalesSpaceScopeService } from '@openlinker/core/sales-spaces';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { codedHttpError } from '../common/errors/coded-http.exception';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import {
  isCoreSalesDocumentKind,
  REQUIRED_CAPABILITY_BY_CORE_KIND,
  type SalesDocumentCondition,
  type SalesDocumentKind,
} from '@openlinker/core/sales-documents';
import {
  CONNECTION_SERVICE_TOKEN,
  IConnectionService,
} from '../integrations/application/interfaces/connection.service.interface';

@Injectable()
export class SalesDocumentCapabilityGuardService {
  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(CONNECTION_SERVICE_TOKEN)
    private readonly connections: IConnectionService,
    @Inject(SALES_SPACE_SCOPE_SERVICE_TOKEN)
    private readonly salesSpaceScope: ISalesSpaceScopeService,
  ) {}

  /**
   * Refuse a rule that names a sales channel and an issuer of different sales spaces
   * (ADR-093). `notIn` names channels the rule is NOT for, so it links nothing.
   */
  async assertSameSalesSpace(
    conditions: readonly SalesDocumentCondition[],
    issuerConnectionId: string,
  ): Promise<void> {
    for (const condition of conditions) {
      if (condition.field !== 'sourceConnection' || condition.op !== 'in') continue;
      for (const sourceId of condition.values) {
        await this.salesSpaceScope.assertMayWorkTogether(sourceId, issuerConnectionId);
      }
    }
  }

  /**
   * Throws a coded 400 when a `sourceConnection` condition names a connection
   * that does not exist (#4437). Without it a typo'd id in `notIn` matches
   * every order and in `in` matches none, silently. A disabled connection
   * still exists and passes: its orders keep their source id. One list read
   * for the whole rule, never one per id.
   */
  async assertSourceConnectionsExist(conditions: readonly SalesDocumentCondition[]): Promise<void> {
    const ids = conditions.flatMap((condition) =>
      condition.field === 'sourceConnection' ? condition.values : [],
    );
    if (ids.length === 0) return;

    const known = new Set((await this.connections.list()).map((connection) => connection.id));
    const unknownIds = [...new Set(ids.filter((id) => !known.has(id)))];
    if (unknownIds.length > 0) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'SALES_DOCUMENT_SOURCE_CONNECTION_UNKNOWN',
        `Condition "sourceConnection" names connection(s) that do not exist: ${unknownIds.join(', ')}.`,
        { connectionIds: unknownIds.join(', ') },
      );
    }
  }

  /**
   * Throws `BadRequestException` when `connectionId` lacks the capability
   * `documentKind` requires. An open-world (unrecognized) kind has no known
   * required capability and passes structurally — validity for those stays a
   * deeper, adapter-level concern (ADR-041 decision 10), never a check this
   * guard can perform.
   */
  async assertConnectionSupportsKind(
    connectionId: string,
    documentKind: SalesDocumentKind,
  ): Promise<void> {
    if (!isCoreSalesDocumentKind(documentKind)) return;

    const requiredCapability = REQUIRED_CAPABILITY_BY_CORE_KIND[documentKind];
    if (requiredCapability === undefined) return;

    // Checked against what the OPERATOR turned on, not what the adapter
    // package could theoretically support (review finding 5) — every other
    // gate in this epic (the actual `AutoIssueTriggerService` runtime path,
    // `SalesDocumentCapabilityGuardService`'s own sibling checks) keys off
    // `connection.enabledCapabilities`. Keying off `metadata.supportedCapabilities`
    // instead let an operator save a rule routing through a connection whose
    // adapter CAN support the capability but that was never enabled — the
    // save-time guard would pass, and the rejection would only surface later,
    // as a confusing `unsupported-document-kind-on-connection` block on a
    // real order.
    const { connection } = await this.integrations.getAdapter(connectionId);
    if (!connection.enabledCapabilities.includes(requiredCapability)) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'SALES_DOCUMENT_CONNECTION_CAPABILITY_DISABLED',
        `Connection '${connectionId}' does not have ${requiredCapability} enabled, which is required to issue '${documentKind}'.`,
        { connectionId, capability: requiredCapability, documentKind },
      );
    }
  }
}
