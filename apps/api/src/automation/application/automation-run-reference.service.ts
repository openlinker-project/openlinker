/**
 * Automation Run Reference Service (#4416)
 *
 * Turns a run's internal subject id into the number an operator reads (an
 * order number, a return number) and an exact number back into subject ids.
 *
 * Lives in `apps/api` for the reason the dry run does: `automation` cannot
 * depend on `orders` or `returns` (`OrdersModule` already imports
 * `AutomationModule`, so the reverse edge would close a DI cycle), and an API
 * module is a leaf. Resolved at READ time (epic decision 8): no frozen column,
 * no migration, and a renumbered order reads current.
 *
 * Both directions are batched/indexed single reads - the page's references cost
 * one order read and one return read, never one per row.
 *
 * @module apps/api/src/automation/application
 */
import { Inject, Injectable } from '@nestjs/common';
import { ORDER_RECORD_SERVICE_TOKEN, type IOrderRecordService } from '@openlinker/core/orders';
import { RETURNS_SERVICE_TOKEN, type IReturnsService } from '@openlinker/core/returns';

export interface RunSubjectRef {
  readonly subjectKind: string;
  readonly subjectId: string;
}

/** The key a reference is stored under in the resolved map. */
export function runSubjectKey(subjectKind: string, subjectId: string): string {
  return `${subjectKind}:${subjectId}`;
}

/** Cap on how many subjects one typed number may resolve to. */
const REFERENCE_MATCH_LIMIT = 50;

@Injectable()
export class AutomationRunReferenceService {
  constructor(
    @Inject(ORDER_RECORD_SERVICE_TOKEN) private readonly orders: IOrderRecordService,
    @Inject(RETURNS_SERVICE_TOKEN) private readonly returns: IReturnsService,
  ) {}

  /**
   * The human reference of each subject, keyed by {@link runSubjectKey}.
   * A subject that is gone, or has no number, is absent from the map.
   */
  async resolveReferences(runs: readonly RunSubjectRef[]): Promise<Map<string, string>> {
    const orderIds = unique(runs.filter((r) => r.subjectKind === 'order').map((r) => r.subjectId));
    const returnIds = unique(runs.filter((r) => r.subjectKind === 'return').map((r) => r.subjectId));
    const [orderRecords, externalReturnIds] = await Promise.all([
      orderIds.length === 0 ? Promise.resolve([]) : this.orders.findByIds(orderIds),
      returnIds.length === 0
        ? Promise.resolve(new Map<string, string | null>())
        : this.returns.getExternalReturnIds(returnIds),
    ]);

    const references = new Map<string, string>();
    for (const record of orderRecords) {
      const number = record.orderNumber;
      if (number !== undefined && number.length > 0) {
        references.set(runSubjectKey('order', record.internalOrderId), number);
      }
    }
    for (const [id, externalId] of externalReturnIds) {
      if (externalId !== null && externalId.length > 0) {
        references.set(runSubjectKey('return', id), externalId);
      }
    }
    return references;
  }

  /**
   * Subject ids an exact number names, across orders and returns. Empty when
   * nothing matches - the caller must then return an empty page, never an
   * unfiltered one.
   */
  async findSubjectIdsByReference(reference: string): Promise<string[]> {
    const [orderIds, returnIds] = await Promise.all([
      this.orders.findInternalIdsByOrderNumber(reference, REFERENCE_MATCH_LIMIT),
      this.returns.findReturnIdsByExternalReturnId(reference, REFERENCE_MATCH_LIMIT),
    ]);
    return [...orderIds, ...returnIds];
  }
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}
