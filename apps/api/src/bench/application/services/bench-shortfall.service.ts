/**
 * Bench Shortfall Service (#4364, #4365)
 *
 * What a packer can do when a product is not on the shelf: stop the parcel with a
 * stock-shortfall hold, or tell the office and keep packing.
 *
 * ## The reason and the sentence are fixed server-side
 *
 * A packer cannot choose another hold reason, cannot release a hold and cannot
 * type free text: the hold's reason is always `stock-shortfall` and the note's
 * sentence is written here from the product name. Both go through the same
 * eligibility reads a scan uses (the ADR-074 lock, an open box, a parcel that is
 * not already held or cancelled) so the bench never promises a stop it cannot
 * record.
 *
 * ## The company's shelf rule is enforced here, not only in the browser
 *
 * Where `packPolicy.shelf` is `report`, the company wants a missing product reported
 * and the parcel kept moving, so a hold is refused (`policy-report-only`) even when a
 * packer calls the route directly. Only that direction is refused: a report under a
 * `hold` policy stops nothing, and the resolver degrades to the `hold` default when
 * the connection cannot be read, so refusing reports would turn a transient read
 * failure into a refusal the policy never asked for.
 *
 * ## A double tap writes one office note
 *
 * A note does not move the work's version, so the hold route's version check
 * cannot dedupe it. Instead the first report of a line takes a short Redis lock
 * ({@link BENCH_OFFICE_NOTE_DEDUPE_TTL_MS}) and keeps it; a repeat inside that
 * window is answered with the parcel and writes nothing. `SET NX` decides, so two
 * concurrent taps cannot both write (docs/lessons.md, double click). A failed
 * write gives the lock back so a retry is not swallowed.
 *
 * ## Refusals are named, never silent
 *
 * {@link BenchShortfallRefusedError} carries a closed reason; the controller maps
 * it to one coded 409 so the surface can say why nothing happened.
 *
 * @module apps/api/src/bench/application/services
 */
import { Inject, Injectable } from '@nestjs/common';
import type { FulfillmentWorkView } from '@openlinker/core/fulfillment';
import {
  ORDER_HOLD_SERVICE_TOKEN,
  ORDER_NOTE_SERVICE_TOKEN,
  OrderAlreadyOnHoldError,
  type IOrderHoldService,
  type IOrderNoteService,
} from '@openlinker/core/orders';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import { SYNC_LOCK_TOKEN, type SyncLockPort } from '@openlinker/core/sync';

import { deriveBenchWorkState, isClaimableByViewer } from '../bench-work-eligibility';
import {
  BENCH_PARCEL_SERVICE_TOKEN,
  type IBenchParcelService,
} from '../interfaces/bench-parcel.service.interface';
import type { BenchParcelView } from '../types/bench-parcel.types';
import { BenchPackingPolicyResolver } from './bench-packing-policy.resolver';

export const BenchShortfallRefusalValues = [
  'not-claimable-by-viewer',
  'parcel-closed',
  'not-packable',
  'already-held',
  'no-such-line',
  'version-conflict',
  'policy-report-only',
] as const;
export type BenchShortfallRefusal = (typeof BenchShortfallRefusalValues)[number];

/** How long a repeat report of the same line is treated as the same tap. */
export const BENCH_OFFICE_NOTE_DEDUPE_TTL_MS = 10_000;

export class BenchShortfallRefusedError extends Error {
  constructor(public readonly reason: BenchShortfallRefusal) {
    super(`Bench shortfall refused: ${reason}`);
    this.name = 'BenchShortfallRefusedError';
  }
}

@Injectable()
export class BenchShortfallService {
  constructor(
    @Inject(BENCH_PARCEL_SERVICE_TOKEN)
    private readonly parcels: IBenchParcelService,
    @Inject(ORDER_HOLD_SERVICE_TOKEN)
    private readonly holds: IOrderHoldService,
    @Inject(ORDER_NOTE_SERVICE_TOKEN)
    private readonly notes: IOrderNoteService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly products: IProductsService,
    private readonly policies: BenchPackingPolicyResolver,
    @Inject(SYNC_LOCK_TOKEN) private readonly lock: SyncLockPort
  ) {}

  /** Stops the parcel: an order hold with reason `stock-shortfall`, placed by the packer. */
  async placeHold(input: {
    readonly workId: string;
    readonly workLineId: string;
    readonly version: number;
    readonly viewerId: string;
  }): Promise<BenchParcelView> {
    const work = await this.loadEligible(input.workId, input.viewerId);
    if (work.version !== input.version) throw new BenchShortfallRefusedError('version-conflict');
    const policy = await this.policies.resolve(work.id, work.assignedConnectionId);
    if (policy.shelf === 'report') throw new BenchShortfallRefusedError('policy-report-only');
    const productName = await this.nameOf(work, input.workLineId);

    try {
      await this.holds.place({
        internalOrderId: work.orderId,
        reason: 'stock-shortfall',
        note: `Packer reports the product is missing: ${productName}`,
        placedBy: { kind: 'user', userId: input.viewerId },
      });
    } catch (error) {
      if (error instanceof OrderAlreadyOnHoldError) {
        throw new BenchShortfallRefusedError('already-held');
      }
      throw error;
    }
    return await this.parcels.getParcel(input.workId);
  }

  /** Tells the office and leaves the parcel open: a packer-visible order note. */
  async reportNotFound(input: {
    readonly workId: string;
    readonly workLineId: string;
    readonly viewerId: string;
    readonly viewerUsername: string;
  }): Promise<BenchParcelView> {
    const work = await this.loadEligible(input.workId, input.viewerId);
    const productName = await this.nameOf(work, input.workLineId);

    const key = `bench:office-note:${input.workId}:${input.workLineId}`;
    const token = await this.lock.acquire(key, BENCH_OFFICE_NOTE_DEDUPE_TTL_MS);
    if (token !== null) {
      try {
        await this.notes.create(
          work.orderId,
          input.viewerId,
          input.viewerUsername,
          `Packer cannot find: ${productName}`,
          true
        );
      } catch (error) {
        await this.lock.release(key, token).catch(() => false);
        throw error;
      }
    }
    return await this.parcels.getParcel(input.workId);
  }

  private async loadEligible(workId: string, viewerId: string): Promise<FulfillmentWorkView> {
    const work = await this.parcels.getWorkForDocuments(workId);
    if (!isClaimableByViewer(work, viewerId)) {
      throw new BenchShortfallRefusedError('not-claimable-by-viewer');
    }
    if (work.parcelClosedAt !== null) throw new BenchShortfallRefusedError('parcel-closed');
    const state = deriveBenchWorkState({
      status: work.status,
      requestStatus: work.requestStatus,
      activeHoldCount: work.activeHolds.length,
    });
    if (state === 'held') throw new BenchShortfallRefusedError('already-held');
    if (state !== 'packable') throw new BenchShortfallRefusedError('not-packable');
    return work;
  }

  private async nameOf(work: FulfillmentWorkView, workLineId: string): Promise<string> {
    const line = work.lines.find((candidate) => candidate.id === workLineId);
    if (line === undefined) throw new BenchShortfallRefusedError('no-such-line');
    const [variant] = await this.products.getVariantsByIds([line.productVariantId]);
    const [product] =
      variant === undefined ? [] : await this.products.getProductsByIds([variant.productId]);
    return product?.name ?? variant?.sku ?? 'unnamed product';
  }
}
