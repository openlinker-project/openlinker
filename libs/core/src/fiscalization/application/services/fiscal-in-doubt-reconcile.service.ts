/**
 * Fiscal In-Doubt Reconcile Service
 *
 * Walks one connection's recent `failed` fiscal registration records, newest
 * first, and re-runs {@link IFiscalRegistrationService.reconcileInDoubt} on the
 * in-doubt ones. The walk is an intra-run keyset over the existing list read,
 * bounded by an age window: an unanswered record does not change, so it stays
 * in the set until it ages out, and a keyset (not a fixed head page) is what
 * reaches every record in the window each run.
 *
 * Never resends: the only write is the one `reconcileInDoubt` makes on a
 * confirmed registration (ADR-042 decision 7).
 *
 * @module libs/core/src/fiscalization/application/services
 * @implements {IFiscalInDoubtReconcileService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';

import type {
  FiscalInDoubtReconcileOptions,
  FiscalInDoubtReconcileResult,
  IFiscalInDoubtReconcileService,
} from './fiscal-in-doubt-reconcile.service.interface';
import { IFiscalRegistrationService } from './fiscal-registration.service.interface';
import { FiscalRegistrationRecordRepositoryPort } from '../../domain/ports/fiscal-registration-record-repository.port';
import type { FiscalRegistrationKeysetCursor } from '../../domain/types/fiscalization.types';
import { FiscalRegistrationNotInDoubtException } from '../../domain/exceptions/fiscal-registration-not-in-doubt.exception';
import {
  FISCAL_REGISTRATION_RECORD_REPOSITORY_TOKEN,
  FISCAL_REGISTRATION_SERVICE_TOKEN,
} from '../../fiscalization.tokens';

/** Runaway guard on the keyset walk; the age window keeps the real set small. */
const MAX_PAGES_PER_RUN = 20;

@Injectable()
export class FiscalInDoubtReconcileService implements IFiscalInDoubtReconcileService {
  private readonly logger = new Logger(FiscalInDoubtReconcileService.name);

  constructor(
    @Inject(FISCAL_REGISTRATION_RECORD_REPOSITORY_TOKEN)
    private readonly repo: FiscalRegistrationRecordRepositoryPort,
    @Inject(FISCAL_REGISTRATION_SERVICE_TOKEN)
    private readonly registrations: IFiscalRegistrationService
  ) {}

  async reconcileConnection(
    connectionId: string,
    opts: FiscalInDoubtReconcileOptions
  ): Promise<FiscalInDoubtReconcileResult> {
    const result: FiscalInDoubtReconcileResult = {
      checked: 0,
      resolved: 0,
      notFound: 0,
      stillUnknown: 0,
      unsupported: false,
      checkFailed: 0,
    };
    const now = opts.now ?? new Date();
    // shortcut: the window keys on createdAt (the attempt start), which the list
    // read already filters on; an attempt fails within its poll budget, so this
    // is the failure time to within minutes. Key on the failure write if a path
    // ever marks a record in doubt long after it was created.
    const createdFrom = new Date(now.getTime() - opts.maxAgeMs);

    let cursor: FiscalRegistrationKeysetCursor | undefined;
    for (let page = 0; page < MAX_PAGES_PER_RUN; page += 1) {
      const { items, nextCursor } = await this.repo.findManyKeyset(
        { status: 'failed', connectionId, createdFrom },
        { limit: opts.limit, cursor }
      );

      for (const record of items) {
        // `failed` also holds terminal rejections; only an in-doubt record has
        // anything left to ask the provider.
        if (!record.isInDoubt) {
          continue;
        }
        result.checked += 1;
        try {
          const { outcome } = await this.registrations.reconcileInDoubt(record.id);
          switch (outcome) {
            case 'resolved':
              result.resolved += 1;
              break;
            case 'not-found':
              result.notFound += 1;
              break;
            case 'still-unknown':
              result.stillUnknown += 1;
              break;
            case 'unsupported':
              // A structural fact about the adapter: every other record on this
              // connection would answer the same, so stop asking.
              result.unsupported = true;
              return result;
          }
        } catch (error) {
          // Someone (an operator click) settled it between the read and now.
          if (error instanceof FiscalRegistrationNotInDoubtException) {
            continue;
          }
          result.checkFailed += 1;
          const err = error instanceof Error ? error : new Error(String(error));
          this.logger.warn(
            `Automatic check of in-doubt fiscal record ${record.id} (connection=${connectionId}) failed; ` +
              `it stays in doubt: ${err.name}: ${err.message}`
          );
        }
      }

      if (!nextCursor) {
        return result;
      }
      cursor = nextCursor;
    }

    this.logger.warn(
      `In-doubt fiscal reconcile hit the per-run page cap (${MAX_PAGES_PER_RUN}) for connection ${connectionId}; the rest is checked next run.`
    );
    return result;
  }
}
