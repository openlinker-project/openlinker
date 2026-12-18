/**
 * Bench Packing Policy Resolver (#4394, ADR-045 amendment)
 *
 * Answers "what are this company's packing rules" for a parcel: the OMS
 * (holder) connection's `config.packPolicy`, plus whether labels are bought at
 * acceptance (`autoDispatch.enabled`). A packer cannot read a connection
 * (`GET /connections` is admin, operator and viewer), so the parcel projection
 * carries the answer instead.
 *
 * ## Booleans and names, never the config
 *
 * Only the three policy values and the single `labelAtAcceptance` boolean leave
 * this class: no connection id, and none of the autoDispatch size, weight or
 * box. Widening that is a decision made in `packer-exclusion.spec.ts`.
 *
 * ## It never fails the parcel read
 *
 * A policy is a presentation fact. A connection that cannot be read must not
 * blank a parcel a packer is holding, so it degrades to the defaults with
 * `labelAtAcceptance: false`, logged with the work id (the `configuredTemplate`
 * precedent in the label service).
 *
 * @module apps/api/src/bench/application/services
 */
import { Inject, Injectable } from '@nestjs/common';
import { readAutoDispatchConfig } from '@openlinker/core/identifier-mapping';
import { INTEGRATIONS_SERVICE_TOKEN, type IIntegrationsService } from '@openlinker/core/integrations';
import { DEFAULT_PACK_POLICY, readPackPolicy } from '@openlinker/oms';
import { Logger } from '@openlinker/shared/logging';

import type { BenchPackingPolicyView } from '../types/bench-parcel.types';

const FALLBACK: BenchPackingPolicyView = { ...DEFAULT_PACK_POLICY, labelAtAcceptance: false };

@Injectable()
export class BenchPackingPolicyResolver {
  private readonly logger = new Logger(BenchPackingPolicyResolver.name);

  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN) private readonly integrations: IIntegrationsService
  ) {}

  async resolve(workId: string, holderConnectionId: string | null): Promise<BenchPackingPolicyView> {
    if (holderConnectionId === null) return FALLBACK;
    try {
      const { connection } = await this.integrations.getAdapter(holderConnectionId);
      return {
        ...readPackPolicy(connection.config),
        labelAtAcceptance: readAutoDispatchConfig(connection.config).enabled,
      };
    } catch (error) {
      this.logger.warn(
        `Could not read the packing policy for work ${workId}; the bench uses the defaults: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      return FALLBACK;
    }
  }
}
