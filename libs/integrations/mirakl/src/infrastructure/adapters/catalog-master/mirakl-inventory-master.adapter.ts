/**
 * Mirakl Inventory Master Adapter
 *
 * `InventoryMasterPort` over the seller's Mirakl offers (#4284): an offer's
 * OF21 `quantity` is the stock of its product's single variant, reported
 * pooled (Mirakl offers carry no warehouse).
 *
 * ## Writing stock: queued, never sent on its own
 *
 * OpenLinker adjusts by a delta; STO01 only takes an absolute quantity, and
 * Mirakl takes one STO01 file per shop about every 30 seconds (a second one
 * inside the window answers 429, measured on Empik staging). Sending each
 * adjustment as its own file would refuse every second sale of a burst. So
 * `adjustInventory`:
 *
 * 1. takes a short per-sku lock, so two adjustments of one offer never
 *    interleave their read and write;
 * 2. answers a repeated idempotency key from the cache as `deduplicated`
 *    (seven days, the WooCommerce / PrestaShop #2368 shape);
 * 3. reads OF21 fresh and adds the delta still waiting to be sent for the
 *    offer (`mirakl-master-stock.policy.ts`); a write not yet SETTLED
 *    (pending, or sent with no confirmed outcome yet) still counts;
 * 4. queues the target and the accumulated delta in `mirakl_offer_writes`.
 *
 * ## Sending: frozen under the same lock, so nothing double-decrements
 *
 * `reconcilePendingQuantityAcks` (the scheduled offer-writes pass, #4277)
 * resolves each queued stock line through `resolveStockLine`, under the SAME
 * per-offer lock `adjustInventory` takes, held from the OF21 re-read through
 * the reconciler's `markSubmitted`/`failPending` for that line. Before the
 * line is sent it is FROZEN: its delta is resolved against a fresh OF21 read
 * and recorded back as a plain absolute quantity (no delta), so:
 *
 * - resending it (no `import_id`, or a timeout after the file crossed the
 *   wire) sends the SAME number again - idempotent, never a second decrement;
 * - a concurrent `adjustInventory` call for the same offer blocks on the lock
 *   until this line is settled, so it can never merge a new delta into a row
 *   that is already on its way to Mirakl, which is what let an
 *   already-dispatched delta be re-applied a second time once Mirakl caught
 *   up with it.
 *
 * A lock already held by a running change skips that line for this pass; it
 * is retried, unchanged, on the next one.
 *
 * A failure in steps 1-3 (no mapping, lock busy or down, OF21 unreadable) has
 * queued nothing and throws `MiraklStockChangeNotSupportedException`, the
 * shape core reads as a refusal or a safe retry rather than an unknown
 * outcome. A failure of the queue write itself stays unknown.
 *
 * The adjustment returns before Mirakl has the number, with `appliedAt: null`:
 * the same "accepted, confirmed later" contract Allegro's quantity writes
 * have (#2621).
 *
 * Known gaps, stated rather than hidden:
 * - a sale made on the marketplace between the OF21 read and Mirakl applying
 *   the file is written over;
 * - the adjustment answers `applied` once the target is queued, so a line the
 *   STO01 import later refuses leaves OpenLinker's mirror lower than Empik's
 *   number until the next master stock sync. The refusal is recorded on the
 *   queue row with Mirakl's reason and logged by the reconciler; no order is
 *   marked for it (the Allegro #2621 contract has the same shape).
 *
 * Reads overlay a write not yet settled too, so a master sync running before
 * the file is applied does not mirror the old number back.
 *
 * @module libs/integrations/mirakl/src/infrastructure/adapters/catalog-master
 * @implements {InventoryMasterPort}
 */
import type {
  Inventory,
  InventoryAdjustment,
  InventoryAdjustmentResult,
  InventoryIdempotencySupport,
  InventoryMasterPort,
} from '@openlinker/core/inventory';
import type {
  PendingQuantityAckReconciler,
  PendingQuantityAckReconcileResult,
} from '@openlinker/core/listings';
import { MasterProductNotFoundError } from '@openlinker/core/products';
import type { SyncLockPort } from '@openlinker/core/sync';
import type { CachePort } from '@openlinker/shared/cache';
import { markRequestNotSent } from '@openlinker/shared/http';
import { Logger } from '@openlinker/shared/logging';
import { MiraklConfigException } from '../../../domain/exceptions/mirakl-config.exception';
import { MiraklNotSupportedException } from '../../../domain/exceptions/mirakl-not-supported.exception';
import { MiraklStockChangeNotSupportedException } from '../../../domain/exceptions/mirakl-stock-change-not-supported.exception';
import {
  accumulateMiraklStockDelta,
  computeMiraklStockTarget,
  encodeMiraklStockQueueValue,
  readMiraklOfferQuantity,
  readMiraklStockQueueValue,
  resolveMiraklCurrentStock,
} from '../../../domain/policies/mirakl-master-stock.policy';
import { formatMiraklQuantity } from '../../../domain/policies/mirakl-offer-file.policy';
import type { MiraklOfferWriteRepositoryPort } from '../../../domain/ports/mirakl-offer-write-repository.port';
import type { IMiraklHttpClient } from '../../http/mirakl-http-client.interface';
import type { IMiraklImportTracker } from '../../imports/mirakl-import-tracker.interface';
import type { MiraklQueuedStock } from '../../../domain/policies/mirakl-master-stock.policy';
import type { MiraklOfferWrite } from '../../../domain/entities/mirakl-offer-write.entity';
import {
  MiraklOfferWriteReconciler,
  type MiraklResolvedStockWrite,
} from '../mirakl-offer-write-reconciler';
import type { MiraklMasterIdentity } from './mirakl-master-identity';
import type { MiraklOfferReader } from './mirakl-offer-reader';

/** Seven days, matching the job dedup TTL, so no retry outlives the window. */
const IDEMPOTENCY_TTL_SEC = 7 * 24 * 60 * 60;
/** The critical section is one OF21 read and one queue write. */
const LOCK_TTL_MS = 30_000;
const LOCK_WAIT_MS = 10_000;
const LOCK_POLL_MS = 250;
/**
 * The reconciler holds this lock from the OF21 re-read through the shared
 * file's `postFile` and `markSubmitted`/`failPending` for this one line, so it
 * needs more headroom than the adjustment's own short critical section.
 */
const RECONCILE_LOCK_TTL_MS = 120_000;

/** What the stock master is built from. */
export interface MiraklInventoryMasterSettings {
  readonly connectionId: string;
  readonly brand: string;
  readonly httpClient: IMiraklHttpClient;
  readonly importTracker: IMiraklImportTracker;
  readonly reader: MiraklOfferReader;
  readonly identity: MiraklMasterIdentity;
  /** The write queue; absent in a process without the database. */
  readonly writes?: MiraklOfferWriteRepositoryPort;
  /** Idempotency keys; without it keys are reported unsupported. */
  readonly cache?: CachePort;
  /** Serialises writes to one offer across processes; absent in a bare test. */
  readonly lock?: SyncLockPort;
  readonly now?: () => Date;
  readonly sleep?: (ms: number) => Promise<void>;
}

interface StockPosition {
  readonly sku: string;
  readonly productId: string;
  /** OF21's number overlaid with the delta still waiting to be sent. */
  readonly quantity: number;
  readonly observed: number;
  readonly queued: MiraklQueuedStock | null;
}

type AdjustmentPlan =
  | { readonly kind: 'deduplicated'; readonly result: InventoryAdjustmentResult }
  | {
      readonly kind: 'queue';
      readonly store: MiraklOfferWriteRepositoryPort;
      readonly idempotency: InventoryIdempotencySupport;
      readonly current: StockPosition;
      readonly target: number;
      readonly delta: number;
    };

export class MiraklInventoryMasterAdapter
  implements InventoryMasterPort, PendingQuantityAckReconciler
{
  private readonly logger = new Logger(MiraklInventoryMasterAdapter.name);
  private readonly connectionId: string;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly settings: MiraklInventoryMasterSettings) {
    this.connectionId = settings.connectionId;
    this.now = settings.now ?? ((): Date => new Date());
    this.sleep =
      settings.sleep ?? ((ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms)));
  }

  // ─── Reads ─────────────────────────────────────────────────────────────────

  async getInventory(productId: string, _locationId?: string): Promise<Inventory> {
    // One offer is one pooled position, so the list always has exactly one entry.
    const [inventory] = await this.listInventory(productId);
    if (!inventory) {
      throw new MasterProductNotFoundError(productId, this.connectionId);
    }
    return inventory;
  }

  async listInventory(productId: string): Promise<Inventory[]> {
    const position = await this.readPosition(productId, false);
    return [await this.toInventory(position)];
  }

  async getAvailableQuantity(productId: string, _locationId?: string): Promise<number> {
    return (await this.readPosition(productId, false)).quantity;
  }

  // ─── Write ─────────────────────────────────────────────────────────────────

  async adjustInventory(adjustment: InventoryAdjustment): Promise<InventoryAdjustmentResult> {
    const sku = await this.beforeQueue(adjustment.productId, () =>
      this.settings.identity.skuOf(adjustment.productId)
    );
    return this.withLock(sku, () => this.adjustLocked(sku, adjustment));
  }

  /** Sends the queue as one STO01 file and settles earlier files (#4277 pass). */
  reconcilePendingQuantityAcks(limit: number): Promise<PendingQuantityAckReconcileResult> {
    return new MiraklOfferWriteReconciler(
      this.connectionId,
      this.settings.httpClient,
      this.settings.importTracker,
      this.store(),
      this.now,
      (write) => this.resolveStockLine(write)
    ).reconcile(limit);
  }

  /**
   * Resolves one queued stock line under the offer's per-offer lock, held
   * until the caller (the reconciler) settles it. A line already busy with a
   * running `adjustInventory` call is skipped for this pass (`null`) rather
   * than waited for, and retried, unchanged, next time.
   */
  private async resolveStockLine(
    write: MiraklOfferWrite
  ): Promise<MiraklResolvedStockWrite | null> {
    const { lock } = this.settings;
    if (!lock) {
      const resolved = await this.freezeStockLine(write);
      return resolved && { ...resolved, release: (): Promise<void> => Promise.resolve() };
    }
    const key = this.stockLockKey(write.offerSku);
    const token = await lock.acquire(key, RECONCILE_LOCK_TTL_MS).catch((error: unknown) => {
      this.logger.warn(
        `Could not take the stock lock for offer ${write.offerSku}; its line stays pending: ` +
          `${error instanceof Error ? error.message : String(error)} [connectionId=${this.connectionId}]`
      );
      return null;
    });
    if (token === null) {
      return null;
    }
    let released = false;
    const release = async (): Promise<void> => {
      if (released) {
        return;
      }
      released = true;
      await lock.release(key, token).catch((error: unknown) => {
        this.logger.warn(
          `Could not release stock lock for offer ${write.offerSku}: ${error instanceof Error ? error.message : String(error)}`
        );
      });
    };
    const resolved = await this.freezeStockLine(write);
    if (!resolved) {
      await release();
      return null;
    }
    return { ...resolved, release };
  }

  /**
   * The value of one queued stock line, fresh off OF21 when it still carries
   * a delta. That value is FROZEN back into the queue as a plain absolute
   * quantity before it is returned, so a resend after a lost acknowledgement
   * sends the SAME number rather than re-adding its delta a second time once
   * Mirakl has caught up with the first send. `null` leaves the line pending
   * (offer or read unavailable).
   */
  private async freezeStockLine(
    write: MiraklOfferWrite
  ): Promise<{ write: MiraklOfferWrite; value: string } | null> {
    const queued = readMiraklStockQueueValue(write.value);
    if (!queued) {
      return null;
    }
    if (queued.delta === null) {
      return { write, value: write.value };
    }
    try {
      const offer = await this.settings.reader.readBySku(write.offerSku, { fresh: true });
      if (!offer) {
        return null;
      }
      const value = formatMiraklQuantity(readMiraklOfferQuantity(offer.quantity) + queued.delta);
      await this.store().recordPending(this.connectionId, 'stock', [
        { offerSku: write.offerSku, value },
      ]);
      const frozen = await this.store().findLatest(this.connectionId, 'stock', write.offerSku);
      return frozen ? { write: frozen, value } : null;
    } catch (error) {
      this.logger.warn(
        `Could not read OF21 for offer ${write.offerSku}; its stock line stays pending: ` +
          `${error instanceof Error ? error.message : String(error)} [connectionId=${this.connectionId}]`
      );
      return null;
    }
  }

  reserveInventory(_productId: string, _quantity: number, _orderId: string): Promise<void> {
    return Promise.reject(new MiraklNotSupportedException('holding stock', this.settings.brand));
  }

  releaseInventory(_productId: string, _quantity: number, _orderId: string): Promise<void> {
    return Promise.reject(
      new MiraklNotSupportedException('releasing held stock', this.settings.brand)
    );
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  private async adjustLocked(
    sku: string,
    adjustment: InventoryAdjustment
  ): Promise<InventoryAdjustmentResult> {
    const plan = await this.beforeQueue(`offer ${sku}`, () => this.planAdjustment(sku, adjustment));
    if (plan.kind === 'deduplicated') {
      return plan.result;
    }
    const { store, idempotency, current, target } = plan;

    await store.recordPending(this.connectionId, 'stock', [
      { offerSku: sku, value: encodeMiraklStockQueueValue(target, plan.delta) },
    ]);
    if (idempotency === 'honoured') {
      // The queue write already succeeded; a cache blip here must not turn a
      // real change into a falsely reported `in_doubt` outcome - a repeat
      // under the same key would just queue the (harmless, re-accumulated)
      // delta again rather than being recognised as a duplicate.
      await this.rememberAppliedKey(adjustment.idempotencyKey).catch((error: unknown) => {
        this.logger.warn(
          `Could not remember the applied key for offer ${sku}: ` +
            `${error instanceof Error ? error.message : String(error)} [connectionId=${this.connectionId}]`
        );
      });
    }
    this.logger.log(
      `Queued ${this.settings.brand} stock ${target} for offer ${sku} ` +
        `(${adjustment.reason ?? 'no reason'}, connection: ${this.connectionId})`
    );

    return {
      ...(await this.toInventory({ ...current, quantity: target })),
      adjustmentOutcome: { disposition: 'applied', idempotency, appliedAt: null },
    };
  }

  /** Everything before the queue write: it reads, and writes nothing. */
  private async planAdjustment(
    sku: string,
    adjustment: InventoryAdjustment
  ): Promise<AdjustmentPlan> {
    const store = this.store();
    const idempotency = this.idempotencySupport(adjustment);
    if (idempotency === 'honoured' && (await this.hasAppliedKey(adjustment.idempotencyKey))) {
      this.logger.log(
        `Skipping already-applied stock adjustment for offer ${sku} ` +
          `(connection: ${this.connectionId})`
      );
      const current = await this.readPosition(adjustment.productId, true);
      return {
        kind: 'deduplicated',
        result: {
          ...(await this.toInventory(current)),
          adjustmentOutcome: { disposition: 'deduplicated', idempotency, appliedAt: null },
        },
      };
    }

    const current = await this.readPosition(adjustment.productId, true);
    const delta = accumulateMiraklStockDelta(current.observed, current.queued, adjustment.quantity);
    const { target, clamped } = computeMiraklStockTarget(current.observed, delta);
    if (clamped) {
      this.logger.warn(
        `Stock adjustment ${adjustment.quantity} on offer ${sku} would go below zero ` +
          `(current ${current.quantity}); queueing 0 (connection: ${this.connectionId})`
      );
    }
    return { kind: 'queue', store, idempotency, current, target, delta };
  }

  /**
   * Runs a step that precedes the queue write, reporting its failure as a
   * change that queued nothing; a deleted offer stays a not-found refusal.
   */
  private async beforeQueue<T>(target: string, step: () => Promise<T>): Promise<T> {
    try {
      return await step();
    } catch (error) {
      if (error instanceof MasterProductNotFoundError) {
        throw error;
      }
      throw this.nothingQueued(
        target,
        error instanceof Error ? error.message : String(error),
        error
      );
    }
  }

  private nothingQueued(target: string, reason: string, cause?: unknown): Error {
    return markRequestNotSent(
      new MiraklStockChangeNotSupportedException(target, this.settings.brand, reason, cause)
    );
  }

  /** The offer's stock, overlaid with a queued, not yet settled target. */
  private async readPosition(productId: string, fresh: boolean): Promise<StockPosition> {
    const sku = await this.settings.identity.skuOf(productId);
    const offer = await this.settings.reader.readBySku(sku, { fresh });
    if (!offer) {
      throw new MasterProductNotFoundError(productId, this.connectionId);
    }
    const queued = this.settings.writes
      ? await this.settings.writes.findLatest(this.connectionId, 'stock', sku)
      : null;
    const observed = readMiraklOfferQuantity(offer.quantity);
    const quantity = resolveMiraklCurrentStock(observed, queued);
    return { sku, productId, quantity, observed, queued };
  }

  private async toInventory(position: StockPosition): Promise<Inventory> {
    const { identity } = this.settings;
    const [variantId, inventoryId] = await Promise.all([
      identity.variantId(position.sku, position.productId),
      identity.inventoryId(position.sku, position.productId),
    ]);
    return {
      id: inventoryId,
      productId: position.productId,
      variantId,
      quantity: position.quantity,
      reserved: 0,
      available: position.quantity,
    };
  }

  private store(): MiraklOfferWriteRepositoryPort {
    if (!this.settings.writes) {
      throw new MiraklConfigException(
        `${this.settings.brand} stock writes need the database; this process has none`,
        this.connectionId
      );
    }
    return this.settings.writes;
  }

  /** Shared with the reconciler's per-line lock, so the two serialise against each other. */
  private stockLockKey(sku: string): string {
    return `mirakl:master-stock:${this.connectionId}:${sku}`;
  }

  private async withLock<T>(sku: string, work: () => Promise<T>): Promise<T> {
    const { lock } = this.settings;
    if (!lock) {
      return work();
    }
    const key = this.stockLockKey(sku);
    const deadline = this.now().getTime() + LOCK_WAIT_MS;
    const token = await this.beforeQueue(`offer ${sku}`, async () => {
      let acquired = await lock.acquire(key, LOCK_TTL_MS);
      while (acquired === null && this.now().getTime() < deadline) {
        await this.sleep(LOCK_POLL_MS);
        acquired = await lock.acquire(key, LOCK_TTL_MS);
      }
      return acquired;
    });
    if (token === null) {
      throw this.nothingQueued(
        `offer ${sku}`,
        'another stock change of the offer is still running'
      );
    }
    try {
      return await work();
    } finally {
      await lock.release(key, token).catch((error: unknown) => {
        this.logger.warn(
          `Could not release stock lock for offer ${sku}: ${error instanceof Error ? error.message : String(error)}`
        );
      });
    }
  }

  private idempotencySupport(adjustment: InventoryAdjustment): InventoryIdempotencySupport {
    if (!adjustment.idempotencyKey) {
      return 'not_requested';
    }
    return this.settings.cache ? 'honoured' : 'unsupported';
  }

  private async hasAppliedKey(key: string | undefined): Promise<boolean> {
    if (!key || !this.settings.cache) {
      return false;
    }
    return (await this.settings.cache.get<true>(this.appliedKey(key))) === true;
  }

  private async rememberAppliedKey(key: string | undefined): Promise<void> {
    if (!key || !this.settings.cache) {
      return;
    }
    await this.settings.cache.set(this.appliedKey(key), true, IDEMPOTENCY_TTL_SEC);
  }

  private appliedKey(key: string): string {
    return `mirakl:inventory-adjust:${this.connectionId}:${key}`;
  }
}
