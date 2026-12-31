/**
 * Return Custody Service (#2370, `W2-33`, ADR-060)
 *
 * The two operator write paths on a return line — receive and dispose — plus the
 * attestation that resolves a refused restock. This is what finally drives the
 * counters and the custody column Wave 1c shipped defaulted and undriven, and it
 * is the first production caller of `InventoryMasterPort.adjustInventory`.
 *
 * ## Four rules this file exists to hold
 *
 * **1. A blocked restock is a recorded disposition whose counter does not move.**
 * The act is persisted and never rolled back — the goods really were disposed
 * of — but `quantityRestocked` stays put and the units remain counted in
 * `quantityReceived`, because the master's book did not take them (spec § 5.4).
 * That is why `applyReturnCustodyDisposition` runs AFTER the master answers and
 * never on the blocked branch, and it is why #2367 needed no amendment.
 *
 * **2. The counter check runs BEFORE the boundary crossing.** The pure
 * transition is called twice: once as validation (outcome discarded) so an
 * illegal disposition is refused without touching the master, and once at settle
 * time against the locked row for the authoritative counters. It is pure, so the
 * second call is free — and calling it only once, at the end, would mean an
 * over-disposition increments the master's book and is refused afterwards.
 *
 * **3. Disposal is serialized per line.** The validation above is a read, and a
 * read-then-act guard across a provider boundary is precisely the shape ADR-041
 * §3a serializes with `invoiceIssueLockKey` — see `return-custody-lock.ts`.
 *
 * **4. The book is the one that OWNS the line (#3486).** With one
 * `InventoryMaster` connection the restock goes there, exactly as before. With
 * several (v1 allows two product masters feeding one warehouse, #3457) the
 * owner is read per line from the position's provenance through
 * `IInventoryQueryService.resolveStockOwner` — the rule the routed-order sale
 * decrement (#3453) acts on — and an unknown or shared owner is a named block,
 * never a pick.
 *
 * **5. An orphan restocks nothing.** The restock path asserts attribution
 * through the ONE #2332 seam rather than spelling its own `internalOrderId`
 * check. Receiving and scrapping do not: neither moves goods, money or paperwork
 * outside OL's own building.
 *
 * @module libs/core/src/returns/application/services
 * @implements {IReturnCustodyService}
 */
import {
  SALES_SPACE_SCOPE_SERVICE_TOKEN,
  ISalesSpaceScopeService,
} from '@openlinker/core/sales-spaces';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  INTEGRATIONS_SERVICE_TOKEN,
  type IIntegrationsService,
} from '@openlinker/core/integrations';
import { isUnmatchedProductId, type Connection } from '@openlinker/core/identifier-mapping';
import {
  INVENTORY_QUERY_SERVICE_TOKEN,
  INVENTORY_SERVICE_TOKEN,
  InventoryItemEntity,
  saleDecrementPositionLockKey,
  SALE_DECREMENT_POSITION_LOCK_TTL_MS,
  type IInventoryQueryService,
  type IInventoryService,
  type InventoryAdjustmentResult,
  type InventoryMasterPort,
  type InventoryOwnerResolution,
} from '@openlinker/core/inventory';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import { SYNC_LOCK_TOKEN, type SyncLockPort } from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

import {
  applyReturnCustodyDisposition,
  applyReturnCustodyReceipt,
  markReturnCustodyNotReturned,
} from '../../domain/domain-services/return-custody-transitions.domain-service';
import {
  blockedBeforeMaster,
  classifyRestockFailure,
  classifyRestockSuccess,
  type RestockOutcome,
} from '../../domain/domain-services/restock-outcome.domain-service';
import type { ResolvableOrderLine } from '../../domain/domain-services/return-order-line-resolution.domain-service';
import type { ReturnLine } from '../../domain/entities/return-line.entity';
import type { ReturnRecord } from '../../domain/entities/return-record.entity';
import type { ReturnLineEvent } from '../../domain/entities/return-line-event.entity';
import { ReturnBundleRefusedError } from '../../domain/exceptions/return-bundle-refused.error';
import {
  keptAtStandaloneRefundHint,
  splitBundleAmount,
} from '../../domain/domain-services/bundle-return-split.domain-service';
import { ReturnCustodyContendedError } from '../../domain/exceptions/return-custody-contended.error';
import { ReturnRecordRefusedError } from '../../domain/exceptions/return-record-refused.error';
import { withOverReturnCap } from './return-over-return-guard';
import { ReturnRestockAlreadyBlockedError } from '../../domain/exceptions/return-restock-already-blocked.error';
import { ReturnLineNotFoundError } from '../../domain/exceptions/return-line-not-found.error';
import { ReturnRestockAttestationInvalidError } from '../../domain/exceptions/return-restock-attestation-invalid.error';
import { ReturnRepositoryPort } from '../../domain/ports/return-repository.port';
import type { ReturnDisposition } from '../../domain/types/return-line.types';
import { RETURN_REPOSITORY_TOKEN, RETURNS_SERVICE_TOKEN } from '../../returns.tokens';
import { IReturnsService } from './returns.service.interface';
import { ReturnCustodyTransitionError } from '../../domain/exceptions/return-custody-transition.error';
import { ReturnNotFoundError } from '../../domain/exceptions/return-not-found.error';
import { RETURN_CUSTODY_LOCK_TTL_MS, returnCustodyLockKey } from './return-custody-lock';
import type {
  AttestStockResult,
  BundleReturnInput,
  BundleReturnPreview,
  ReturnedBundleComponents,
  DisposeLineInput,
  DisposeLineResult,
  IReturnCustodyService,
  MarkNotReturnedInput,
  MarkNotReturnedResult,
  ReceiveLineInput,
  ReceiveLineResult,
  RestockAttestationDetail,
  RestockBlockedDetail,
  AddReturnLineInput,
  AdviseExtraInput,
  ReturnParcelLookupMatch,
  ReturnRestockTarget,
  SetAsideLineInput,
} from './return-custody.service.interface';
import {
  AUTOMATION_TRIGGER_EMISSION_SERVICE_TOKEN,
  IAutomationTriggerEmissionService,
} from '@openlinker/core/automation';

/** Most parcels a scan can name; a label that matches more is not a label. */
const PARCEL_LOOKUP_LIMIT = 20;
/** EAN-8, UPC-A, EAN-13 or GTIN-14. */
const BARCODE = /^\d{8}$|^\d{12,14}$/;

@Injectable()
export class ReturnCustodyService implements IReturnCustodyService {
  private readonly logger = new Logger(ReturnCustodyService.name);

  constructor(
    @Inject(RETURN_REPOSITORY_TOKEN)
    private readonly repository: ReturnRepositoryPort,
    @Inject(RETURNS_SERVICE_TOKEN)
    private readonly returns: IReturnsService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly products: IProductsService,
    @Inject(SYNC_LOCK_TOKEN)
    private readonly lock: SyncLockPort,
    @Inject(INVENTORY_QUERY_SERVICE_TOKEN)
    private readonly inventory: IInventoryQueryService,
    @Inject(INVENTORY_SERVICE_TOKEN)
    private readonly inventoryService: IInventoryService,
    @Inject(SALES_SPACE_SCOPE_SERVICE_TOKEN)
    private readonly salesSpaceScope: ISalesSpaceScopeService,
    // #3554: fires T6 `return.received`. Required by the container (no
    // `@Optional()`); optional in the type only so a hand-built spec needs none.
    @Inject(AUTOMATION_TRIGGER_EMISSION_SERVICE_TOKEN)
    private readonly automation?: IAutomationTriggerEmissionService
  ) {}

  async receiveLine(lineId: string, input: ReceiveLineInput): Promise<ReceiveLineResult> {
    const at = new Date();

    const { event } = await this.repository.runLineWrite(lineId, ({ line }) => {
      // Computed from the LOCKED row, so a concurrent receipt cannot be lost.
      const outcome = applyReturnCustodyReceipt(line, { quantity: input.quantity, at });

      return {
        event: {
          returnId: line.returnId,
          returnLineId: line.id,
          kind: 'receive' as const,
          quantity: input.quantity,
          disposition: null,
          // A receipt never had a book write to make.
          restockState: 'not_applicable' as const,
          restockBlockedReason: null,
          restockBlockedDetail: null,
          restockedBy: null,
          masterConnectionId: null,
          note: input.note ?? null,
          actorUserId: input.actorUserId ?? null,
          occurredAt: at,
          attestedByEventId: null,
          condition: input.condition ?? null,
        },
        outcome,
        disposition: null,
        ...(input.condition ? { linePatch: { condition: input.condition } } : {}),
        result: null,
      };
    });

    await this.emitReturnTrigger('return.received', event.returnId, at);
    return { line: await this.requireLine(lineId), event };
  }

  async lookupParcel(code: string): Promise<ReturnParcelLookupMatch[]> {
    const trimmed = code.trim();
    if (trimmed.length === 0) return [];
    const matches: ReturnParcelLookupMatch[] = await this.repository.findIdsByScanCode(
      trimmed,
      PARCEL_LOOKUP_LIMIT
    );
    if (BARCODE.test(trimmed)) {
      for (const returnId of await this.returnIdsByBarcode(trimmed)) {
        if (!matches.some((m) => m.returnId === returnId)) {
          matches.push({ returnId, matchedBy: 'ean' });
        }
      }
    }
    return matches.slice(0, PARCEL_LOOKUP_LIMIT);
  }

  /**
   * A barcode names a catalogue variant, not a return: resolve it in every
   * product master (variants are scoped per master), then keep the returns
   * still expecting that variant. A master that cannot answer is skipped.
   */
  private async returnIdsByBarcode(barcode: string): Promise<string[]> {
    let masters: Array<{ connectionId: string }>;
    try {
      masters = await this.integrations.listCapabilityAdapters<object>({
        capability: 'ProductMaster',
        lazy: true,
      });
    } catch (error) {
      this.logger.warn(
        `Barcode lookup could not list product masters: ${(error as Error).message}`
      );
      return [];
    }
    const variantIds = new Set<string>();
    for (const { connectionId } of masters) {
      for (const field of ['ean', 'gtin'] as const) {
        try {
          for (const variant of await this.products.getVariantsByBarcodes(
            connectionId,
            [barcode],
            field
          )) {
            variantIds.add(variant.id);
          }
        } catch (error) {
          this.logger.warn(`Barcode lookup failed in ${connectionId}: ${(error as Error).message}`);
        }
      }
    }
    return this.repository.findIdsAwaitingVariants([...variantIds], PARCEL_LOOKUP_LIMIT);
  }

  async adviseExtra(lineId: string, input: AdviseExtraInput): Promise<ReceiveLineResult> {
    // A line tied to an order line grows that line's advised total, so it goes
    // under the same cap and per-order lock as recording a return (#4624). A
    // non-positive quantity skips the cap: the write refuses it on its own.
    const { line, record } = await this.requireLineWithRecord(lineId);
    const orderLines = input.orderLines ?? [];
    if (
      line.resolvedOrderLineId === null ||
      record.internalOrderId === null ||
      orderLines.length === 0 ||
      !(input.quantity > 0)
    ) {
      return this.writeAdviseExtra(lineId, input);
    }
    return withOverReturnCap(
      { lock: this.lock, repository: this.repository },
      {
        internalOrderId: record.internalOrderId,
        adding: new Map([[line.resolvedOrderLineId, input.quantity]]),
        orderLines,
        acknowledgeOverReturn: input.acknowledgeOverReturn,
      },
      () => this.writeAdviseExtra(lineId, input)
    );
  }

  private async writeAdviseExtra(
    lineId: string,
    input: AdviseExtraInput
  ): Promise<ReceiveLineResult> {
    const at = new Date();
    const { event } = await this.repository.runLineWrite(lineId, ({ line }) => {
      if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
        throw new ReturnCustodyTransitionError(
          line.custodyState,
          line.custodyState,
          'non-positive-quantity'
        );
      }
      if (line.custodyState === 'not_returned') {
        throw new ReturnCustodyTransitionError(line.custodyState, 'received', 'illegal-transition');
      }
      return {
        event: {
          returnId: line.returnId,
          returnLineId: line.id,
          kind: 'advise_extra' as const,
          quantity: input.quantity,
          disposition: null,
          restockState: 'not_applicable' as const,
          restockBlockedReason: null,
          restockBlockedDetail: null,
          restockedBy: null,
          masterConnectionId: null,
          note: input.note ?? null,
          actorUserId: input.actorUserId ?? null,
          occurredAt: at,
          attestedByEventId: null,
        },
        outcome: null,
        disposition: null,
        linePatch: {
          quantityAdvised: line.quantityAdvised + input.quantity,
          quantityAdvisedExtra: line.quantityAdvisedExtra + input.quantity,
        },
        result: null,
      };
    });
    return { line: await this.requireLine(lineId), event };
  }

  async addLine(returnId: string, input: AddReturnLineInput): Promise<ReturnLine> {
    if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
      throw new ReturnCustodyTransitionError('advised', 'advised', 'non-positive-quantity');
    }
    const record = await this.returns.getReturn(returnId);
    if (record === null) {
      throw new ReturnNotFoundError(returnId);
    }
    const append = (
      orderLine: (ResolvableOrderLine & { name?: string }) | null
    ): Promise<ReturnLine> =>
      this.repository.appendOperatorLine(
        returnId,
        {
          externalLineId: null,
          // Set through the claim below, which also lands the catalogue identity.
          resolvedOrderLineId: null,
          offerId: null,
          sku: input.sku ?? orderLine?.sku ?? null,
          name: input.name ?? orderLine?.name ?? null,
          reason: 'other',
          quantityAdvised: input.quantity,
          note: input.note ?? null,
        },
        input.actorUserId ?? null
      );
    if (input.orderLineId === null || input.orderLineId === undefined) {
      return append(null);
    }

    // A caller's order line id is checked against the return's own order: it
    // drives the over-return sum, the correction proposal and channel refunds.
    const internalOrderId = record.internalOrderId;
    const orderLines = input.orderLines ?? [];
    const orderLine = orderLines.find((candidate) => candidate.id === input.orderLineId);
    if (internalOrderId === null || orderLine === undefined) {
      throw new ReturnRecordRefusedError('unknown-order-line', input.orderLineId);
    }
    return withOverReturnCap(
      { lock: this.lock, repository: this.repository },
      {
        internalOrderId,
        adding: new Map([[orderLine.id, input.quantity]]),
        orderLines,
        acknowledgeOverReturn: input.acknowledgeOverReturn,
      },
      async () => {
        const line = await append(orderLine);
        // The same fill-in-when-NULL claim `recordReturn` uses (#3171, #3450).
        await this.repository.claimOrderLineResolution(line.id, orderLine.id, {
          productId: isUnmatchedProductId(orderLine.productId) ? undefined : orderLine.productId,
          variantId: orderLine.variantId,
        });
        return this.requireLine(line.id);
      }
    );
  }

  async setAsideLine(lineId: string, input: SetAsideLineInput): Promise<ReceiveLineResult> {
    const at = new Date();
    const { event } = await this.repository.runLineWrite(lineId, ({ line }) => {
      if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
        throw new ReturnCustodyTransitionError(
          line.custodyState,
          'received',
          'non-positive-quantity'
        );
      }
      // The parked count is cumulative: units already parked are not free to
      // park again. A relabel moves parked units to a new reason, count unchanged.
      const undisposed = line.quantityReceived - line.quantityRestocked - line.quantityScrapped;
      const parked = Math.min(line.quantitySetAside, Math.max(0, undisposed));
      const limit = input.relabel === true ? parked : undisposed - parked;
      if (input.quantity > limit) {
        throw new ReturnCustodyTransitionError(line.custodyState, 'received', 'over-set-aside');
      }
      return {
        event: {
          returnId: line.returnId,
          returnLineId: line.id,
          kind: 'set_aside' as const,
          quantity: input.quantity,
          disposition: null,
          restockState: 'not_applicable' as const,
          restockBlockedReason: null,
          restockBlockedDetail: null,
          restockedBy: null,
          masterConnectionId: null,
          note: input.note ?? `set aside: ${input.reason}`,
          actorUserId: input.actorUserId ?? null,
          occurredAt: at,
          attestedByEventId: null,
        },
        // Nothing moves: parked units stay received and undisposed.
        outcome: null,
        disposition: null,
        linePatch: {
          setAsideReason: input.reason,
          quantitySetAside: input.relabel === true ? parked : parked + input.quantity,
        },
        result: null,
      };
    });
    return { line: await this.requireLine(lineId), event };
  }

  /**
   * Fire T6 `return.received` for one receipt act (#3554), best-effort like T5:
   * the receipt has committed, so a failed emission is logged and never fails
   * the operator's write. It fires per ARRIVAL by design (#2360), so a return
   * delivered in three parcels fires three times; a consumer that must act once
   * per return (the buyer email) dedupes on its own side. The facts carry only
   * what `returns` knows: no order country or total, so those conditions read
   * as unknown on a T6 rule.
   */
  private async emitReturnTrigger(
    trigger: 'return.received' | 'return.disposed',
    returnId: string,
    at: Date
  ): Promise<void> {
    if (!this.automation) return;
    try {
      const record = await this.returns.getReturn(returnId);
      await this.automation.emit({
        trigger,
        facts: {
          subjectKind: 'return',
          subjectId: returnId,
          occurredAt: at,
          ...(record ? { sourceConnectionId: record.sourceConnectionId } : {}),
        },
        now: at,
      });
    } catch (error) {
      this.logger.warn(
        `Automation emission failed for ${trigger} on ${returnId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  async markLineNotReturned(
    lineId: string,
    input: MarkNotReturnedInput
  ): Promise<MarkNotReturnedResult> {
    const at = new Date();

    const { event } = await this.repository.runLineWrite(lineId, ({ line }) => {
      // Computed from the LOCKED row: a receipt landing between an unlocked
      // read and this write is exactly the case the rule refuses, and reading
      // it here is what makes that refusal reliable rather than advisory.
      const outcome = markReturnCustodyNotReturned(line);

      return {
        event: {
          returnId: line.returnId,
          returnLineId: line.id,
          kind: 'not_returned' as const,
          // The shortfall — and with nothing received (the rule's own
          // precondition) that is the whole advised quantity. The rule refuses
          // a zero-advised line, which is what keeps this above the
          // `CHK_return_line_events_quantity_positive` floor.
          quantity: line.quantityAdvised - line.quantityReceived,
          disposition: null,
          // Writing a line off changes no stock: there is no book write to make.
          restockState: 'not_applicable' as const,
          restockBlockedReason: null,
          restockBlockedDetail: null,
          restockedBy: null,
          masterConnectionId: null,
          note: input.note ?? null,
          actorUserId: input.actorUserId ?? null,
          occurredAt: at,
          attestedByEventId: null,
        },
        outcome,
        disposition: null,
        result: null,
      };
    });

    return { line: await this.requireLine(lineId), event };
  }

  async disposeLine(lineId: string, input: DisposeLineInput): Promise<DisposeLineResult> {
    const at = new Date();
    const result = await this.performDisposal(lineId, input, at);
    // Per disposition ACT (#4414, decision 7): a blocked restock is still an act
    // that happened, exactly as `return.received` fires per arrival. Emitted only
    // after the write returned, and never able to fail it.
    await this.emitReturnTrigger('return.disposed', result.line.returnId, at);
    return result;
  }

  private async performDisposal(
    lineId: string,
    input: DisposeLineInput,
    at: Date
  ): Promise<DisposeLineResult> {
    const { line, record } = await this.requireLineWithRecord(lineId);

    if (input.disposition === 'scrap') {
      // Nothing leaves OL, so no lock, no master, one transaction.
      return this.disposeScrap(line.id, input, at);
    }

    // An orphan restocks nothing (#2332). Asserted through the ONE seam, before
    // anything is written — a restock against a phantom order moves real stock
    // and no later log line recovers it.
    await this.returns.assertAttributedForTrigger(record.id, 'restock');

    const token = await this.lock.acquire(returnCustodyLockKey(lineId), RETURN_CUSTODY_LOCK_TTL_MS);
    if (token === null) {
      // Refused before the adapter is reached, and retryable — see the error.
      throw new ReturnCustodyContendedError(lineId);
    }

    try {
      // #3466 — a blocked restock never bumps `quantityRestocked`, so
      // `outstandingToDispose` never shrinks after a refusal and nothing else
      // stopped a resubmission of the SAME still-undisposed units: each one
      // mints a fresh act under a fresh `seq` (#2368), and the restock-blocked
      // banner sums quantity across every outstanding act for the line, so the
      // remedy quantity grows without bound on every retry. Checked INSIDE the
      // lock, never before it, so a concurrent submission cannot race this read.
      const outstanding = await this.repository.findOutstandingRestockEvents(lineId);
      if (outstanding.length > 0) {
        // #4624: after fixing what the master refused (a Shopify location without
        // the variant), the operator may retry instead of attesting by hand. Only
        // a definite refusal: an `in_doubt` act's units may already be booked.
        // Never a bundle: its components settle one act each, so a retry of the
        // whole set would book again the components that already landed.
        const retryable =
          input.retryBlocked === true &&
          input.bundle === undefined &&
          outstanding.every((event) => event.restockState === 'blocked');
        if (!retryable) {
          throw new ReturnRestockAlreadyBlockedError(lineId);
        }
      }

      if (input.bundle !== undefined) {
        return await this.disposeBundleRestock(lineId, input, input.bundle, at);
      }
      // The blocks are superseded with the new act, never before it: a retry
      // refused by validation or planning must leave them outstanding (#4624).
      return await this.disposeRestock(lineId, input, at, outstanding.length > 0);
    } finally {
      await this.lock.release(returnCustodyLockKey(lineId), token);
    }
  }

  async markStockHandledManually(
    lineId: string,
    input: { actorUserId?: string | null; note?: string | null }
  ): Promise<AttestStockResult> {
    const at = new Date();
    const outstanding = await this.repository.findOutstandingRestockEvents(lineId);

    if (outstanding.length === 0) {
      // Refused rather than a silent no-op: the attestation MOVES UNITS, so
      // succeeding without changing anything teaches an operator to distrust it.
      throw new ReturnRestockAttestationInvalidError(lineId);
    }

    const events: ReturnLineEvent[] = [];

    // One write per resolved act, each against a freshly locked row — the
    // counters accumulate, so they must not be computed from one stale read.
    // The per-component acts of ONE bundle dispose share a group and moved no
    // counter between them (#3933): the counters move once for the group, on the
    // first of its acts attested here, never once per component.
    const movedGroups = new Set<string>();
    for (const blocked of outstanding) {
      const group = blocked.componentGroup;
      const movesCounters = group === null || !movedGroups.has(group);
      if (group !== null) {
        movedGroups.add(group);
      }
      const { event } = await this.repository.runLineWrite(lineId, ({ line }) => {
        const outcome = movesCounters
          ? applyReturnCustodyDisposition(line, {
              quantity: blocked.quantity,
              disposition: 'restock',
              at,
            })
          : null;

        return {
          event: {
            returnId: line.returnId,
            returnLineId: line.id,
            kind: 'stock_attestation' as const,
            quantity: blocked.quantity,
            disposition: 'restock' as ReturnDisposition,
            restockState: 'handled_manually' as const,
            restockBlockedReason: null,
            restockBlockedDetail: null,
            // The honesty device: a human did it, OL did not write the stock.
            restockedBy: 'operator_out_of_band' as const,
            // The operator's own act, made against no master by definition.
            masterConnectionId: null,
            note: input.note ?? null,
            actorUserId: input.actorUserId ?? null,
            occurredAt: at,
            attestedByEventId: blocked.id,
          },
          outcome,
          disposition: 'restock' as ReturnDisposition,
          result: null,
        };
      });

      // The blocked act keeps its own state and its reason forever — spec § 5.4:
      // the record is permanent, only the ATTENTION clears. Clearing the block
      // is what `attestedByEventId` above expresses; the outstanding read is
      // narrowed by it below.
      await this.repository.settleLineRestock(
        blocked.id,
        lineId,
        {
          restockState: 'handled_manually',
          restockBlockedReason: blocked.restockBlockedReason,
          restockBlockedDetail: blocked.restockBlockedDetail,
          restockedBy: 'operator_out_of_band',
        },
        // The counters already moved in the `runLineWrite` above; this settle
        // only retires the blocked act.
        () => null,
        null
      );

      events.push(event);
    }

    this.logger.log(
      `Return line ${lineId}: operator attested ${events.length} restock(s) handled out of band — ` +
        'OpenLinker did not write stock'
    );

    return { line: await this.requireLine(lineId), events };
  }

  /**
   * Where a restock of THIS line would land — resolved WITHOUT constructing an
   * adapter, since it never calls a method on the master.
   * `listCapabilityAdapters` constructs eagerly by default, and constructing a
   * capability adapter RESOLVES ITS CREDENTIALS (#2229), so reusing the write
   * path's eager `listCapabilityAdapters` call here would build every
   * `InventoryMaster` connection on every page load of a page that was
   * previously adapter-free. It lists `lazy` instead — the SAME `lineId`
   * question `planRestock` answers, over a listing mode that costs nothing
   * until an adapter is actually about to be written to.
   *
   * **Reported still equals enforced (#3498 review).** With zero or exactly
   * one `InventoryMaster` connection, `classifyInventoryMasterCandidates` is
   * still the one selection rule both callers share. With SEVERAL, this now
   * resolves the line's OWNER through the same `resolveRestockTarget` +
   * `resolveStockOwner` pair `planRestock` uses (#3486) — never stopping at
   * "several connections claim the capability", which would report
   * `ambiguous-inventory-master` on a line the write resolves cleanly. The two
   * questions "is this connection-set ambiguous" (the classifier) and "is this
   * LINE's owner ambiguous" (`resolveInventoryPositionOwner`) are genuinely
   * different — a two-master install where only one master holds this
   * product's position is `ambiguous` to the first and `owner` to the second,
   * which is exactly the case that must resolve here.
   *
   * `resolveStockOwner` reads positions only — no adapter — so this stays
   * adapter-free even on the several-masters path; only `adapter-unresolved`
   * (the owner is not among the ACTIVE candidates) can still occur.
   */
  async getRestockTarget(lineId: string): Promise<ReturnRestockTarget> {
    let candidates: Array<{
      connectionId: string;
      connection: Connection;
      metadata: { restocksOnSourceReturn?: boolean };
    }>;

    const { record } = await this.requireLineWithRecord(lineId);
    try {
      candidates = await this.keepWithinSalesSpace(
        record.sourceConnectionId,
        await this.integrations.listCapabilityAdapters<InventoryMasterPort>({
          capability: 'InventoryMaster',
          lazy: true,
        })
      );
    } catch (error) {
      this.logger.error(
        `Could not resolve an InventoryMaster connection for the restock-target read: ${
          (error as Error).message
        }`
      );
      return { status: 'adapter-unresolved' };
    }

    const classified = ReturnCustodyService.classifyInventoryMasterCandidates(candidates);

    if (classified.kind === 'none') {
      return { status: 'no-inventory-master' };
    }

    if (classified.kind === 'one') {
      return {
        status: 'resolved',
        connectionId: classified.chosen.connectionId,
        connectionName: classified.chosen.connection.name,
        sourceRestocksOnReturn: await this.sourceRestocksOnReturn(lineId, classified.chosen),
      };
    }

    // Several connections claim the capability — the question is now WHICH
    // ONE owns this line's stock, the same question `planRestock` answers.
    const line = await this.requireLine(lineId);
    const target = await this.resolveRestockTarget(line);
    if ('blocked' in target) {
      // The product itself could not be named, so there is no owner question
      // to ask yet — fall back to the connection-level answer, since that is
      // still true (several masters ARE connected) even though the real
      // reason this line cannot restock is `target.blocked`, surfaced
      // separately once the operator actually disposes.
      return { status: 'ambiguous-inventory-master', candidateCount: classified.candidateCount };
    }

    let owner: InventoryOwnerResolution;
    try {
      owner = await this.inventory.resolveStockOwner({
        productId: target.productId,
        productVariantId: target.variantId,
        // A return names no location; every live position of the product counts.
        locationId: null,
      });
    } catch (error) {
      this.logger.error(
        `Return line ${lineId}: could not read which product master owns the stock for the ` +
          `restock-target read: ${(error as Error).message}`
      );
      return { status: 'ambiguous-inventory-master', candidateCount: classified.candidateCount };
    }

    if (owner.kind === 'blocked') {
      // The same three reasons `ownerBlockOutcome` records on a blocked
      // restock (#3498 review), so the disclosure and the write agree on the
      // reason and not only on the verdict.
      if (owner.reason === 'ambiguous-owner') {
        return { status: 'ambiguous-owner', ownerCount: owner.ownerCount };
      }
      return { status: owner.reason };
    }

    const ownerCandidate = candidates.find(
      (candidate) => candidate.connectionId === owner.ownerConnectionId
    );
    if (ownerCandidate === undefined) {
      return { status: 'adapter-unresolved' };
    }

    return {
      status: 'resolved',
      connectionId: ownerCandidate.connectionId,
      connectionName: ownerCandidate.connection.name,
      sourceRestocksOnReturn: await this.sourceRestocksOnReturn(lineId, ownerCandidate),
    };
  }

  /**
   * #4624: whether the restock master declares it restocks returns handled in
   * its own admin AND is this return's own source. Read from the manifest, so no
   * adapter is built. Best effort: a failed read answers `false`, because the
   * answer only decides whether to show a warning.
   */
  private async sourceRestocksOnReturn(
    lineId: string,
    master: { connectionId: string; metadata: { restocksOnSourceReturn?: boolean } }
  ): Promise<boolean> {
    if (master.metadata.restocksOnSourceReturn !== true) {
      return false;
    }
    try {
      const { record } = await this.requireLineWithRecord(lineId);
      return record.sourceConnectionId === master.connectionId;
    } catch (error) {
      this.logger.warn(
        `Return line ${lineId}: could not read the return for the double-stock warning: ${
          (error as Error).message
        }`
      );
      return false;
    }
  }

  /**
   * The CONNECTION-COUNT selection rule: none / exactly one / several, and
   * which one when there is exactly one.
   *
   * Shared by the write path and the operator-facing disclosure so the name an
   * operator is shown and the book a restock writes to cannot disagree — for
   * the zero- and one-connection answers. It is generic over the entry shape
   * precisely so a lazy listing (no adapter constructed) and an eager one can
   * both use it.
   *
   * **`'ambiguous'` here answers a DIFFERENT question from an ambiguous LINE
   * owner (#3498 review).** This classifies the CONNECTION SET — "does more
   * than one connection claim `InventoryMaster`" — and says nothing about any
   * particular line. `resolveInventoryPositionOwner` classifies a LINE's
   * OWNER — "does more than one of those connections actually hold this
   * line's stock". A two-master install where only one master holds a given
   * product's position is `'ambiguous'` to THIS function and `'owner'` to
   * that one, and both callers below are written to ask the second question
   * whenever this one answers `'ambiguous'`, which is what makes #3486's
   * per-line restock reachable at all.
   */
  private static classifyInventoryMasterCandidates<
    T extends { connectionId: string; connection: Connection },
  >(
    candidates: readonly T[]
  ):
    | { kind: 'none' }
    | { kind: 'one'; chosen: T }
    | { kind: 'ambiguous'; chosen: T; candidateCount: number } {
    if (candidates.length === 0) return { kind: 'none' };
    if (candidates.length > 1) {
      return { kind: 'ambiguous', chosen: candidates[0], candidateCount: candidates.length };
    }
    return { kind: 'one', chosen: candidates[0] };
  }

  async listRestockAttestations(returnId: string): Promise<RestockAttestationDetail[]> {
    const events = await this.repository.findAttestationsForReturn(returnId);

    // No connection lookup, deliberately: an attestation is a statement about
    // what a HUMAN did, and OpenLinker explicitly did not write the master here.
    // Naming a connection would re-raise the block the attestation answered.
    return events.map((event) => ({
      eventId: event.id,
      returnLineId: event.returnLineId,
      quantity: event.quantity,
      actorUserId: event.actorUserId,
      occurredAt: event.occurredAt,
      note: event.note,
    }));
  }

  async listOutstandingRestockBlocks(returnId: string): Promise<RestockBlockedDetail[]> {
    const events = await this.repository.findOutstandingRestockEventsForReturn(returnId);
    if (events.length === 0) {
      return [];
    }

    const record = await this.returns.getReturn(returnId);
    const skuByLineId = new Map((record?.lines ?? []).map((line) => [line.id, line.sku] as const));

    // Spec § 5.4's remediation copy NAMES the system that refused, so a read
    // that reported `null` here would render "Add 2 x SKU-1 in null yourself".
    // The id is the act's own (persisted at block time, so a later
    // reconfiguration cannot relabel it); the display name is resolved now, so a
    // renamed connection reads correctly and a deleted one degrades to its id
    // rather than to nothing.
    const names = await this.resolveConnectionNames(
      events.map((event) => event.masterConnectionId)
    );

    return events.map((event) => ({
      eventId: event.id,
      returnLineId: event.returnLineId,
      quantity: event.quantity,
      sku: skuByLineId.get(event.returnLineId) ?? null,
      reason: event.restockBlockedReason ?? 'unknown',
      detail: event.restockBlockedDetail,
      connectionId: event.masterConnectionId,
      connectionName:
        event.masterConnectionId === null
          ? null
          : names.get(event.masterConnectionId) ?? event.masterConnectionId,
      state: event.restockState,
    }));
  }

  /**
   * Display names for the connections a set of blocks was made against.
   *
   * One lookup per DISTINCT connection, never one per block — a return with ten
   * blocked lines against one master is one read. A connection that no longer
   * resolves is simply absent from the map, and the caller falls back to its id:
   * an operator can still act on that, whereas an empty label tells them nothing.
   */
  private async resolveConnectionNames(
    connectionIds: readonly (string | null)[]
  ): Promise<Map<string, string>> {
    const distinct = [...new Set(connectionIds.filter((id): id is string => id !== null))];
    const names = new Map<string, string>();

    await Promise.all(
      distinct.map(async (connectionId) => {
        try {
          const { connection } = await this.integrations.getAdapter(connectionId);
          names.set(connectionId, connection.name);
        } catch {
          // Deleted or unresolvable — the caller falls back to the id.
        }
      })
    );

    return names;
  }

  /**
   * `scrap` — no master, no lock, one transaction. The units are written off and
   * stock is deliberately not changed (spec § 5.3).
   */
  private async disposeScrap(
    lineId: string,
    input: DisposeLineInput,
    at: Date
  ): Promise<DisposeLineResult> {
    const { event } = await this.repository.runLineWrite(lineId, ({ line }) => {
      const outcome = applyReturnCustodyDisposition(line, {
        quantity: input.quantity,
        disposition: 'scrap',
        at,
      });

      return {
        event: {
          returnId: line.returnId,
          returnLineId: line.id,
          kind: 'dispose' as const,
          quantity: input.quantity,
          disposition: 'scrap' as ReturnDisposition,
          restockState: 'not_applicable' as const,
          restockBlockedReason: null,
          restockBlockedDetail: null,
          restockedBy: null,
          masterConnectionId: null,
          note: input.note ?? null,
          actorUserId: input.actorUserId ?? null,
          occurredAt: at,
          attestedByEventId: null,
        },
        outcome,
        disposition: 'scrap' as ReturnDisposition,
        result: null,
      };
    });

    return { line: await this.requireLine(lineId), event, restockBlocked: null };
  }

  /**
   * `restock` — validate, append the attempt, cross the boundary, settle.
   *
   * The ordering is the ADR-056 attempted-predicate discipline: the act is
   * persisted BEFORE the adapter call, so a process that dies mid-call leaves an
   * `in_doubt` row rather than silence. `in_doubt` never auto-retries — OL does
   * not know whether the units landed, and guessing moves real stock.
   */
  private async disposeRestock(
    lineId: string,
    input: DisposeLineInput,
    at: Date,
    supersedeBlockedRestocks = false
  ): Promise<DisposeLineResult> {
    const { line } = await this.requireLineWithRecord(lineId);

    // VALIDATION PASS. Pure, so free — and it is what keeps an over-disposition
    // from incrementing the master's book before being refused.
    applyReturnCustodyDisposition(line, {
      quantity: input.quantity,
      disposition: 'restock',
      at,
    });

    const plan = await this.planRestock(line);

    const { event } = await this.repository.runLineWrite(lineId, ({ line: locked }) => {
      // Re-validated against the locked row: the unlocked pass above may have
      // read state a peer has since changed.
      applyReturnCustodyDisposition(locked, {
        quantity: input.quantity,
        disposition: 'restock',
        at,
      });

      return {
        event: {
          returnId: locked.returnId,
          returnLineId: locked.id,
          kind: 'dispose' as const,
          quantity: input.quantity,
          disposition: 'restock' as ReturnDisposition,
          restockState: 'in_doubt' as const,
          restockBlockedReason: null,
          restockBlockedDetail: null,
          restockedBy: null,
          masterConnectionId: plan.connectionId,
          note: input.note ?? null,
          actorUserId: input.actorUserId ?? null,
          occurredAt: at,
          attestedByEventId: null,
        },
        // No counters move yet — the book has not answered.
        outcome: null,
        disposition: null,
        supersedeBlockedRestocks,
        result: null,
      };
    });

    const { outcome, resultingQuantity } = await this.writeMasterStock(
      plan,
      line,
      input.quantity,
      event
    );

    // The counters move ONLY where the master's book took the units — and the
    // move is computed INSIDE the settle transaction, against the locked row.
    // Computing it here, from the read above, would write an absolute
    // `quantityReceived` captured before the master call and silently clobber a
    // `receiveLine` that landed during it (receiving takes no lock, because it
    // crosses no boundary, so the per-line lock does not cover that race).
    const settled = await this.repository.settleLineRestock(
      event.id,
      lineId,
      {
        restockState: outcome.restockState,
        restockBlockedReason: outcome.restockBlockedReason,
        restockBlockedDetail: outcome.restockBlockedDetail,
        restockedBy: outcome.restockedBy,
      },
      (locked) =>
        outcome.countsTowardRestocked
          ? applyReturnCustodyDisposition(locked, {
              quantity: input.quantity,
              disposition: 'restock',
              at,
            })
          : null,
      outcome.countsTowardRestocked ? 'restock' : null
    );

    if (outcome.countsTowardRestocked && plan.kind === 'ready' && resultingQuantity !== null) {
      await this.mirrorRestock(plan, line, resultingQuantity);
    }

    if (outcome.idempotencyUnsupported) {
      // Not a failure — the write landed. But a retry against this master WILL
      // double-apply, and only the adapter's own admission reveals that.
      this.logger.warn(
        `Return line ${lineId}: the inventory master does not support idempotency keys — ` +
          'a retried restock would double-apply'
      );
    }

    if (!outcome.countsTowardRestocked) {
      this.logger.error(
        `Return line ${lineId}: restock of ${input.quantity} unit(s) did not reach the ` +
          `inventory master (${outcome.restockState}: ${outcome.restockBlockedReason ?? 'unknown'}) — ` +
          'the units remain counted as received and are NOT reported as restocked'
      );
    }

    return {
      line: await this.requireLine(lineId),
      event: settled,
      restockBlocked: outcome.countsTowardRestocked
        ? null
        : {
            eventId: settled.id,
            returnLineId: line.id,
            quantity: input.quantity,
            sku: line.sku,
            reason: outcome.restockBlockedReason ?? 'unknown',
            detail: outcome.restockBlockedDetail,
            connectionId: plan.connectionId,
            connectionName: plan.connectionName,
            state: outcome.restockState,
          },
    };
  }

  /**
   * Restock a returned BUNDLE line (#3933): one act, one adjustment and one
   * idempotency key per returned component, so each component can succeed or
   * block on its own and a retry of one cannot double-apply another.
   *
   * The act quantity stays in LINE units (the counters' unit); the master is
   * adjusted by `quantity * perUnit`. The line counters move ONCE per dispose
   * call, and only when every selected component's book took its units: a set
   * whose second component was refused is not "restocked" (spec 5.4), and the
   * attestation moves the counters once for the whole group.
   */
  private async disposeBundleRestock(
    lineId: string,
    input: DisposeLineInput,
    bundle: BundleReturnInput,
    at: Date
  ): Promise<DisposeLineResult> {
    const { line } = await this.requireLineWithRecord(lineId);
    const all = bundle.components;
    const selected =
      bundle.returnedVariantIds === undefined
        ? all
        : all.filter((component) => bundle.returnedVariantIds?.includes(component.variantId));
    const knownIds = new Set(all.map((component) => component.variantId));
    const unknown = (bundle.returnedVariantIds ?? []).filter((id) => !knownIds.has(id));
    if (all.length === 0 || selected.length === 0 || unknown.length > 0) {
      throw new ReturnBundleRefusedError('bad-selection', unknown);
    }

    // Validation pass, free and pure - keeps an over-disposition from touching a book.
    applyReturnCustodyDisposition(line, { quantity: input.quantity, disposition: 'restock', at });

    const partial = selected.length < all.length;
    const shares = partial ? await this.computeComponentShares(bundle) : null;
    const group = randomUUID();
    const blocks: RestockBlockedDetail[] = [];
    let allApplied = true;
    let lastEvent: ReturnLineEvent | null = null;

    // Pass 1: EVERY component's act is persisted as in_doubt before the first
    // master call (ADR-056's attempted-predicate ordering, for the group). A
    // crash after component 1's book took its units then leaves the others
    // visible as in_doubt, instead of leaving no trace of them so that a
    // re-dispose restocks component 1 a second time.
    const prepared: {
      component: (typeof selected)[number];
      plan: Awaited<ReturnType<ReturnCustodyService['planRestock']>>;
      event: ReturnLineEvent;
    }[] = [];
    for (const component of selected) {
      const plan = await this.planRestock(line, {
        productId: component.productId,
        variantId: component.variantId,
      });
      const share = shares?.get(component.variantId) ?? null;
      const { event } = await this.repository.runLineWrite(lineId, ({ line: locked }) => {
        applyReturnCustodyDisposition(locked, {
          quantity: input.quantity,
          disposition: 'restock',
          at,
        });
        return {
          event: {
            returnId: locked.returnId,
            returnLineId: locked.id,
            kind: 'dispose' as const,
            quantity: input.quantity,
            disposition: 'restock' as ReturnDisposition,
            restockState: 'in_doubt' as const,
            restockBlockedReason: null,
            restockBlockedDetail: null,
            restockedBy: null,
            masterConnectionId: plan.connectionId,
            note: input.note ?? null,
            actorUserId: input.actorUserId ?? null,
            occurredAt: at,
            attestedByEventId: null,
            componentVariantId: component.variantId,
            componentGroup: group,
            componentShareGross: share === null ? null : share * input.quantity,
          },
          outcome: null,
          disposition: null,
          result: null,
        };
      });
      prepared.push({ component, plan, event });
    }

    // Pass 2: cross the boundary and settle, one component at a time.
    for (let index = 0; index < prepared.length; index += 1) {
      const { component, plan, event } = prepared[index];
      const isLast = index === prepared.length - 1;

      const { outcome, resultingQuantity } = await this.writeMasterStock(
        plan,
        line,
        input.quantity * component.perUnit,
        event,
        component.variantId
      );
      allApplied = allApplied && outcome.countsTowardRestocked;

      lastEvent = await this.repository.settleLineRestock(
        event.id,
        lineId,
        {
          restockState: outcome.restockState,
          restockBlockedReason: outcome.restockBlockedReason,
          restockBlockedDetail: outcome.restockBlockedDetail,
          restockedBy: outcome.restockedBy,
        },
        // Computed against the LOCKED row, on the last act only and only when
        // every component so far was taken by its book.
        (locked) =>
          isLast && allApplied
            ? applyReturnCustodyDisposition(locked, {
                quantity: input.quantity,
                disposition: 'restock',
                at,
              })
            : null,
        isLast && allApplied ? 'restock' : null
      );

      if (outcome.countsTowardRestocked && plan.kind === 'ready' && resultingQuantity !== null) {
        await this.mirrorRestock(plan, line, resultingQuantity);
      }
      if (!outcome.countsTowardRestocked) {
        this.logger.error(
          `Return line ${lineId}: restock of component ${component.variantId} did not reach the ` +
            `inventory master (${outcome.restockState}: ${outcome.restockBlockedReason ?? 'unknown'})`
        );
        blocks.push({
          eventId: lastEvent.id,
          returnLineId: line.id,
          quantity: input.quantity * component.perUnit,
          sku: component.sku ?? line.sku,
          reason: outcome.restockBlockedReason ?? 'unknown',
          detail: outcome.restockBlockedDetail,
          connectionId: plan.connectionId,
          connectionName: plan.connectionName,
          state: outcome.restockState,
        });
      }
    }

    if (lastEvent === null) {
      throw new ReturnBundleRefusedError('bad-selection');
    }

    return {
      line: await this.requireLine(lineId),
      event: lastEvent,
      restockBlocked: blocks[0] ?? null,
      restockBlockedComponents: blocks,
    };
  }

  async previewBundleReturn(
    bundle: BundleReturnInput,
    quantity: number
  ): Promise<BundleReturnPreview> {
    const variants = await this.products.getVariantsByIds(
      bundle.components.map((component) => component.variantId)
    );
    const byId = new Map(variants.map((variant) => [variant.id, variant]));
    const standalone = (variantId: string): number | null => {
      const price = byId.get(variantId)?.price;
      return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null;
    };

    let shares = new Map<string, { shareGross: number; basis: 'price' | 'cost' }>();
    let splitRefusal: BundleReturnPreview['splitRefusal'] = null;
    let splitRefusalVariantIds: string[] = [];
    if (bundle.paidPerUnitGross === null) {
      splitRefusal = 'bad-total';
    } else {
      const split = splitBundleAmount(
        bundle.paidPerUnitGross,
        bundle.components.map((component) => {
          const variant = byId.get(component.variantId);
          return {
            variantId: component.variantId,
            quantity: component.perUnit,
            unitPrice: variant?.price ?? null,
            unitCost:
              variant?.netUnitCost === undefined || variant.netUnitCost === null
                ? null
                : Number(variant.netUnitCost),
          };
        })
      );
      if (split.status === 'refused') {
        splitRefusal = split.reason === 'no-price-no-cost' ? 'no-split-basis' : 'bad-total';
        splitRefusalVariantIds = split.variantIds;
      } else {
        shares = new Map(split.shares.map((share) => [share.variantId, share]));
      }
    }

    const returned = new Set(
      bundle.returnedVariantIds ?? bundle.components.map((c) => c.variantId)
    );
    const kept = bundle.components.filter((component) => !returned.has(component.variantId));
    const keptPrices = kept.map((component) => standalone(component.variantId));
    const hintInputs =
      bundle.paidPerUnitGross === null || keptPrices.some((price) => price === null)
        ? null
        : {
            paidForSetGross: bundle.paidPerUnitGross * quantity,
            keptStandaloneGross:
              Math.round(
                kept.reduce(
                  (sum, component, index) =>
                    sum + (keptPrices[index] ?? 0) * component.perUnit * quantity,
                  0
                ) * 100
              ) / 100,
          };
    const hint =
      hintInputs === null
        ? null
        : keptAtStandaloneRefundHint(hintInputs.paidForSetGross, hintInputs.keptStandaloneGross);

    const returnedShare =
      splitRefusal === null
        ? Math.round(
            bundle.components
              .filter((component) => returned.has(component.variantId))
              .reduce(
                (sum, component) => sum + (shares.get(component.variantId)?.shareGross ?? 0),
                0
              ) *
              quantity *
              100
          ) / 100
        : null;

    return {
      components: bundle.components.map((component) => ({
        variantId: component.variantId,
        sku: component.sku ?? null,
        perUnit: component.perUnit,
        standaloneUnitPriceGross: standalone(component.variantId),
        shareGross: shares.get(component.variantId)?.shareGross ?? null,
        shareBasis: shares.get(component.variantId)?.basis ?? null,
      })),
      splitRefusal,
      splitRefusalVariantIds,
      returnedShareGross: returnedShare,
      keptAtStandaloneRefundHintGross: hint,
      hintInputs,
    };
  }

  async listReturnedBundleComponents(returnId: string): Promise<ReturnedBundleComponents[]> {
    const acts = await this.repository.findComponentActsForReturn(returnId);
    const groups = new Map<string, ReturnLineEvent[]>();
    for (const act of acts) {
      if (act.componentGroup === null) continue;
      const key = `${act.returnLineId}|${act.componentGroup}`;
      groups.set(key, [...(groups.get(key) ?? []), act]);
    }
    const byLine = new Map<string, ReturnedBundleComponents>();
    for (const group of groups.values()) {
      const confirmed = group.every((act) =>
        ['applied', 'deduplicated', 'handled_manually'].includes(act.restockState)
      );
      const partial = group.every((act) => act.componentShareGross !== null);
      if (!confirmed || !partial) continue;
      const lineId = group[0].returnLineId;
      const entry = byLine.get(lineId) ?? {
        returnLineId: lineId,
        units: 0,
        returnedVariantIds: [],
      };
      entry.units += group[0].quantity;
      for (const act of group) {
        if (
          act.componentVariantId !== null &&
          !entry.returnedVariantIds.includes(act.componentVariantId)
        ) {
          entry.returnedVariantIds.push(act.componentVariantId);
        }
      }
      byLine.set(lineId, entry);
    }
    return [...byLine.values()];
  }

  /**
   * Gross share of ONE bundle unit's price per component, computed NOW from
   * standalone prices (cost as the fallback). Refuses rather than guesses.
   */
  private async computeComponentShares(bundle: BundleReturnInput): Promise<Map<string, number>> {
    if (bundle.paidPerUnitGross === null) {
      throw new ReturnBundleRefusedError('bad-total');
    }
    const variants = await this.products.getVariantsByIds(
      bundle.components.map((component) => component.variantId)
    );
    const byId = new Map(variants.map((variant) => [variant.id, variant]));
    const split = splitBundleAmount(
      bundle.paidPerUnitGross,
      bundle.components.map((component) => {
        const variant = byId.get(component.variantId);
        return {
          variantId: component.variantId,
          quantity: component.perUnit,
          unitPrice: variant?.price ?? null,
          unitCost:
            variant?.netUnitCost === undefined || variant.netUnitCost === null
              ? null
              : Number(variant.netUnitCost),
        };
      })
    );
    if (split.status === 'refused') {
      throw new ReturnBundleRefusedError(
        split.reason === 'no-price-no-cost' ? 'no-split-basis' : 'bad-total',
        split.variantIds
      );
    }
    return new Map(split.shares.map((share) => [share.variantId, share.shareGross]));
  }

  /**
   * Cross the boundary, and classify whatever comes back through the ONE seam.
   *
   * The key is `return:{returnId}:{lineId}:{seq}` — deterministic, built from
   * the act's own sequence, never wall-clock (#2368). A retry of the same
   * logical adjustment recomputes the identical key, which is what lets a
   * deduping master recognise it.
   */
  private async writeMasterStock(
    plan: RestockPlan,
    line: ReturnLine,
    quantity: number,
    event: ReturnLineEvent,
    componentVariantId?: string
  ): Promise<{ outcome: RestockOutcome; resultingQuantity: number | null }> {
    if (plan.kind === 'blocked') {
      // Never a silent pick, and never a write to a book OpenLinker cannot name.
      return { outcome: plan.outcome, resultingQuantity: null };
    }

    try {
      const result: InventoryAdjustmentResult = await plan.adapter.adjustInventory({
        productId: plan.productId,
        variantId: plan.variantId,
        quantity,
        reason: 'return_restock',
        // Deterministic, never wall-clock (#2368): built from the act's own
        // per-line sequence, so a retry of the same logical adjustment
        // recomputes the identical key and a deduping master recognises it.
        idempotencyKey:
          componentVariantId === undefined
            ? `return:${line.returnId}:${line.id}:${event.seq}`
            : // A component act is its own idempotent adjustment (#3933): the
              // component id keeps two components of one dispose apart.
              `return:${line.returnId}:${line.id}~c:${componentVariantId}:${event.seq}`,
      });
      return {
        outcome: classifyRestockSuccess(result),
        resultingQuantity: Number.isFinite(result.available) ? result.available : null,
      };
    } catch (error) {
      // Catches `unknown`, deliberately — core cannot name a platform exception
      // type, and #2369's cache-outage fail-closed arrives through this door.
      return { outcome: classifyRestockFailure(error), resultingQuantity: null };
    }
  }

  /**
   * Mirror an APPLIED restock into `inventory_items` (#3565).
   *
   * The restock goes to the product master through `adjustInventory` and, until
   * now, never touched the mirror: the change only appeared at the next master
   * sync, where it would have been recorded as an unattributed `master_sync`
   * movement and reached the marketplaces late. Mirroring the adapter's own
   * resulting quantity - the `InventorySaleDecrementService` shape - gives the
   * ledger its `return_restock` row and propagates the stock at once.
   *
   * Best-effort and silent about its own failure: the master already holds the
   * units and the disposition is settled, so nothing here may change the restock
   * outcome. A position OpenLinker cannot attribute to the connection it wrote to
   * (legacy provenance on a single-master install) is left to the next sync.
   */
  private async mirrorRestock(
    plan: Extract<RestockPlan, { kind: 'ready' }>,
    line: ReturnLine,
    resultingQuantity: number
  ): Promise<void> {
    try {
      const owner = await this.inventory.resolveStockOwner({
        productId: plan.productId,
        productVariantId: plan.variantId,
        locationId: null,
      });
      if (owner.kind !== 'owner' || owner.ownerConnectionId !== plan.connectionId) {
        this.logger.debug(
          `Return line ${line.id}: restock applied but no position owned by the writing master ` +
            'could be named; the next stock sync will record it'
        );
        return;
      }
      const { position } = owner;
      // The SAME per-position lock the sale decrement mirrors under, so a
      // return mirror and a sale mirror on one position cannot land out of
      // order and leave a stale quantity. Contention skips the mirror - never
      // waits, never fails the restock; the next master sync records it.
      const lockKey = saleDecrementPositionLockKey(
        owner.ownerConnectionId,
        position.productId,
        position.productVariantId
      );
      const lockToken = await this.lock.acquire(lockKey, SALE_DECREMENT_POSITION_LOCK_TTL_MS);
      if (lockToken === null) {
        this.logger.debug(
          `Return line ${line.id}: restock applied but the stock position is being written ` +
            'by another operation; the next stock sync will record it'
        );
        return;
      }
      try {
        await this.inventoryService.setInventory(
          new InventoryItemEntity(
            position.inventoryItemId,
            position.productId,
            position.productVariantId,
            resultingQuantity,
            position.reservedQuantity,
            position.locationId,
            new Date(),
            false,
            owner.ownerConnectionId
          ),
          owner.ownerConnectionId,
          { reason: 'return_restock', sourceKind: 'return', sourceRef: line.returnId }
        );
      } finally {
        await this.lock.release(lockKey, lockToken);
      }
    } catch (error) {
      this.logger.warn(
        `Return line ${line.id}: restock landed in the product master, but the stock mirror ` +
          `could not be updated: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Which product/variant do these units go back into?
   *
   * Two coordinates, tried in order, never merged. **Primary:**
   * `ReturnLine.resolvedProductId` / `resolvedVariantId` (#3450) — the
   * already-resolved catalogue identity `ReturnOrderLineResolverService`
   * denormalized onto the line via `resolveOrderLinesForReturn` at
   * `resolvedOrderLineId`-claim time, i.e. the moment the source's order line
   * was matched. When both are present this costs NO catalogue lookup at
   * all: the identity was settled once, upstream, and is read back verbatim.
   * That is a DIFFERENT guarantee from the fallback, not a faster version of
   * it: the stored identity is a SNAPSHOT of a resolution, while the sku path
   * is a LIVE one — `IProductsService` is what establishes the variant still
   * exists and the sku is not ambiguous, and the primary path establishes
   * neither. A variant deleted, re-keyed or re-mapped between ingestion and
   * disposal is therefore handed to `adjustInventory` as an id the master may
   * no longer know, and surfaces as a `master-product-not-found` block AFTER
   * the boundary crossing rather than as a pre-boundary refusal. Still a
   * block, never a wrong-stock write — but do not "optimise" by skipping the
   * sku lookup on the fallback too, and do not read this path as validated.
   * **Fallback:** the sku, resolved through `IProductsService`, for a line
   * whose order-line resolution never ran (an orphan, ingestion predating
   * #3171, or a resolution the domain service could not settle) or that
   * resolved to an order line with no `variantId` at all (`OrderItem.variantId`
   * is itself optional) — a source is never obligated to supply a sku either,
   * which is exactly why this is a fallback and not the only path.
   * A product-only resolution (`resolvedProductId` set, `resolvedVariantId`
   * null) is reachable and correct, and always takes this fallback because
   * the primary path requires BOTH ids.
   *
   * `resolveRestockTarget` deliberately does NOT read the order snapshot
   * itself: `libs/core/src/returns` must not take the orders-module edge one
   * live `getOrderRecord` call would cost (`ReturnOrderLineResolverService`'s
   * own docblock), so the catalogue identity has to already be sitting on the
   * row by the time this runs — which is what the denormalization buys.
   *
   * Every failure mode BLOCKS rather than guesses. A sku OL has never
   * catalogued is a real state — a marketplace can report one, and the parcel
   * still arrived — and a sku matching several variants must not be resolved
   * by picking the first, for the same reason an ambiguous inventory master
   * must not: the wrong variant is real stock in the wrong place, and no
   * later log line recovers it.
   */
  private async resolveRestockTarget(
    line: ReturnLine
  ): Promise<{ productId: string; variantId: string } | { blocked: RestockOutcome }> {
    if (line.resolvedProductId !== null && line.resolvedVariantId !== null) {
      return { productId: line.resolvedProductId, variantId: line.resolvedVariantId };
    }

    const sku = line.sku?.trim() ?? '';
    if (sku === '') {
      return {
        blocked: blockedBeforeMaster(
          'unresolved-product',
          'this return line carries no sku and no resolved order-line identity, so OpenLinker cannot tell which product to restock'
        ),
      };
    }

    const variants = await this.products.getVariantsBySkus([sku]);
    const matches = variants.filter((variant) => variant.sku === sku);

    if (matches.length === 0) {
      return {
        blocked: blockedBeforeMaster(
          'unresolved-product',
          `no product variant in OpenLinker carries the sku "${sku}"`
        ),
      };
    }
    if (matches.length > 1) {
      return {
        blocked: blockedBeforeMaster(
          'ambiguous-product',
          `${matches.length} product variants carry the sku "${sku}"; ` +
            'OpenLinker will not guess which one the units belong to'
        ),
      };
    }

    return { productId: matches[0].productId, variantId: matches[0].id };
  }

  /**
   * Which book these units go back into, and which product — or why neither.
   *
   * - **No `InventoryMaster` connection**: `no-inventory-master`.
   * - **Exactly one**: that one, as before #3486 — provenance is NOT consulted,
   *   so a single-master install whose positions predate provenance (`NULL` /
   *   `'legacy'`) keeps restocking exactly as it did.
   * - **Several**: the owner of THIS line's stock, read from position
   *   provenance (#3486). No position, an unknown owner, or several owners each
   *   block with their own reason; an owner that is not among the active
   *   `InventoryMaster` connections blocks as `adapter-unresolved`.
   *
   * `lazy: false` because an adapter is about to be used. A listing failure
   * degrades to `adapter-unresolved` rather than throwing: the disposition has
   * already been decided by an operator, and losing it because a credential
   * expired would be the wrong direction of failure. Never throws for a
   * modelled condition.
   */
  private async planRestock(
    line: ReturnLine,
    targetOverride?: { productId: string; variantId: string }
  ): Promise<RestockPlan> {
    let entries: ReadonlyArray<{
      connectionId: string;
      connection: Connection;
      adapter: InventoryMasterPort;
    }>;
    try {
      const { record } = await this.requireLineWithRecord(line.id);
      const reachable = await this.keepWithinSalesSpace(
        record.sourceConnectionId,
        await this.integrations.listCapabilityAdapters<InventoryMasterPort>({
          capability: 'InventoryMaster',
          lazy: true,
        })
      );
      // Reading `adapter` builds it, so a broken shop of another sales space is never touched.
      entries = await Promise.all(
        reachable.map(async ({ connectionId, connection, adapter }) => ({
          connectionId,
          connection,
          adapter: await Promise.resolve(adapter),
        }))
      );
    } catch (error) {
      this.logger.error(
        `Could not resolve an InventoryMaster connection for a return restock: ${
          (error as Error).message
        }`
      );
      // Reported as `adapter-unresolved`, NEVER as `no-inventory-master`: the
      // operator has configured a master, and telling them they have not sends
      // them to fix something that is not broken.
      return blockedPlan(
        blockedBeforeMaster(
          'adapter-unresolved',
          'the InventoryMaster connection could not be built — check its credentials and status'
        )
      );
    }

    // The SAME classifier the operator-facing disclosure uses, so the zero- and
    // one-master answers cannot drift from what that read names.
    const classified = ReturnCustodyService.classifyInventoryMasterCandidates(entries);

    if (classified.kind === 'none') {
      return blockedPlan(
        blockedBeforeMaster(
          'no-inventory-master',
          'no active connection with the InventoryMaster capability could be resolved'
        )
      );
    }

    const target = targetOverride ?? (await this.resolveRestockTarget(line));

    if (classified.kind === 'one') {
      const { chosen } = classified;
      return 'blocked' in target
        ? blockedPlan(target.blocked, chosen.connectionId, chosen.connection.name)
        : {
            kind: 'ready',
            connectionId: chosen.connectionId,
            connectionName: chosen.connection.name,
            adapter: chosen.adapter,
            productId: target.productId,
            variantId: target.variantId,
          };
    }

    // Several masters: the product must be known before its owner can be.
    if ('blocked' in target) {
      return blockedPlan(target.blocked);
    }

    let owner: InventoryOwnerResolution;
    try {
      owner = await this.inventory.resolveStockOwner({
        productId: target.productId,
        productVariantId: target.variantId,
        // A return names no location; every live position of the product counts.
        locationId: null,
      });
    } catch (error) {
      this.logger.error(
        `Return line ${line.id}: could not read which product master owns the stock: ${
          (error as Error).message
        }`
      );
      return blockedPlan(
        blockedBeforeMaster(
          'unknown',
          'OpenLinker could not read which product master owns this product’s stock'
        )
      );
    }

    if (owner.kind === 'blocked') {
      return blockedPlan(ownerBlockOutcome(owner, classified.candidateCount));
    }

    const ownerEntry = entries.find((entry) => entry.connectionId === owner.ownerConnectionId);
    if (ownerEntry === undefined) {
      return blockedPlan(
        blockedBeforeMaster(
          'adapter-unresolved',
          `the product master that owns this stock (connection ${owner.ownerConnectionId}) is not ` +
            'an active InventoryMaster connection — enable it, or restock by hand'
        ),
        owner.ownerConnectionId
      );
    }

    return {
      kind: 'ready',
      connectionId: ownerEntry.connectionId,
      connectionName: ownerEntry.connection.name,
      adapter: ownerEntry.adapter,
      productId: target.productId,
      variantId: target.variantId,
    };
  }

  private async requireLine(lineId: string): Promise<ReturnLine> {
    const found = await this.repository.findLine(lineId);
    if (found === null) {
      throw new ReturnLineNotFoundError(lineId);
    }
    return found.line;
  }

  /** Stock of a return goes back to a shop of the sales space that sold it (ADR-093). */
  private async keepWithinSalesSpace<T extends { connection: Connection }>(
    sourceConnectionId: string,
    entries: readonly T[]
  ): Promise<T[]> {
    const scope = await this.salesSpaceScope.forConnection(sourceConnectionId);
    return entries.filter(({ connection }) => scope.allows(connection));
  }

  private async requireLineWithRecord(
    lineId: string
  ): Promise<{ line: ReturnLine; record: ReturnRecord }> {
    const found = await this.repository.findLine(lineId);
    if (found === null) {
      throw new ReturnLineNotFoundError(lineId);
    }
    return found;
  }
}

/**
 * What a restock will do: write to one book, or stop with a recorded reason.
 *
 * `connectionId` / `connectionName` name the book wherever one is known, so a
 * blocked act still says which master refused or which one OpenLinker would
 * have written to; `null` when no single master could be named.
 */
type RestockPlan =
  | {
      kind: 'ready';
      connectionId: string;
      connectionName: string;
      adapter: InventoryMasterPort;
      productId: string;
      variantId: string;
    }
  | {
      kind: 'blocked';
      outcome: RestockOutcome;
      connectionId: string | null;
      connectionName: string | null;
    };

function blockedPlan(
  outcome: RestockOutcome,
  connectionId: string | null = null,
  connectionName: string | null = null
): RestockPlan {
  return { kind: 'blocked', outcome, connectionId, connectionName };
}

/** The operator-facing sentence for an owner that could not be named (#3486). */
function ownerBlockOutcome(
  owner: Extract<InventoryOwnerResolution, { kind: 'blocked' }>,
  masterCount: number
): RestockOutcome {
  switch (owner.reason) {
    case 'no-position':
      return blockedBeforeMaster(
        'no-position',
        `${String(masterCount)} product masters are connected and OpenLinker holds no stock ` +
          'for this product in any of them, so it cannot tell which one to put the units back into'
      );
    case 'unattributed-owner':
      return blockedBeforeMaster(
        'unattributed-owner',
        `${String(masterCount)} product masters are connected and the stock for this product ` +
          'has no known owner yet; run a stock sync from the product master first'
      );
    case 'ambiguous-owner':
      return blockedBeforeMaster(
        'ambiguous-owner',
        `${String(owner.ownerCount)} product masters hold stock for this product; ` +
          'OpenLinker will not guess which one to put the units back into'
      );
  }
}
