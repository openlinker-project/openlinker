/**
 * Bundle Stock Write-Back Service
 *
 * A bundle sold in a shop under its own SKU, whose composition only OpenLinker
 * knows, keeps its own stock row in the shop - and nothing moved it: OpenLinker
 * promises the bundle from its components (min over them) and never wrote that
 * number back, because stock write-back skips the product master. The shop
 * then sold bundles against a stale number (measured: OpenLinker 93, shop 40),
 * and a wizard-created bundle product in PrestaShop started at 0 and stayed
 * there. This sets that row to the computed number whenever the bundle's
 * propagation runs (each component write enqueues one).
 *
 * ## Rules
 *
 * - **Only the bundle product's own master.** The owner of the bundle variant's
 *   stock position, resolved exactly as the sale decrement resolves one. No
 *   owner, or an ambiguous one, writes nothing.
 * - **Never a native bundle.** A shop that composes the bundle itself (a Shoper
 *   zestaw, a PrestaShop pack, a Subiekt komplet) keeps its own number; writing
 *   over it would fight the shop's own stock logic.
 * - **The master is read before the write.** The delta is the computed number
 *   minus what the master holds now, not minus the mirror, which may lag a sale
 *   the shop made a moment ago. The read and the write run under a lock on the
 *   bundle's own position, so two write-backs of the same bundle never
 *   interleave. (The key has the sale decrement's shape, but the sale decrement
 *   locks COMPONENT positions, so in practice it only serialises write-backs.)
 * - **No idempotency key on the write.** The delta is recomputed from a fresh
 *   read on every run, so a lost answer is healed by the next read, not by a
 *   key. A key built from the numbers would recur when the shop drifts back to
 *   the same value, and a master that remembers keys (PrestaShop for 7 days,
 *   the Subiekt bridge) would skip the repeat correction.
 * - **The mirror is cheap to compare first.** An unchanged number costs one
 *   local read, never a call to the shop.
 *
 * Never throws. A `contended` or `failed` outcome is returned to the propagation
 * job, which retries itself: this path is event-driven with no cron backstop,
 * so a dropped write would leave the shop on a wrong number until an unrelated
 * component write. `rejected` is not retried: the owner has no usable inventory
 * adapter, the master says the product is gone, or it refused the write for good.
 *
 * @module libs/core/src/inventory/application/services
 * @implements {IBundleStockWriteBackService}
 */
import { Inject, Injectable } from '@nestjs/common';

import {
  ConnectionDisabledException,
  ConnectionNotFoundException,
} from '@openlinker/core/identifier-mapping';
import {
  CapabilityNotSupportedException,
  INTEGRATIONS_SERVICE_TOKEN,
  type IIntegrationsService,
} from '@openlinker/core/integrations';
import {
  BUNDLE_DEFINITION_SERVICE_TOKEN,
  BUNDLE_MASTER_SYNC_SERVICE_TOKEN,
  MasterProductNotFoundError,
  type IBundleDefinitionService,
  type IBundleMasterSyncService,
} from '@openlinker/core/products';
import {
  RETRY_CLASSIFIER_REGISTRY_TOKEN,
  SYNC_JOB_QUEUE_TOKEN,
  SYNC_LOCK_TOKEN,
  type IRetryClassifierRegistry,
  type SyncJobQueuePort,
  type SyncLockPort,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

import { InventoryItem } from '../../domain/entities/inventory-item.entity';
import type { InventoryMasterPort } from '../../domain/ports/inventory-master.port';
import { InventoryRepositoryPort } from '../../domain/ports/inventory-repository.port';
import { resolveInventoryPositionOwner } from '../../domain/types/inventory-owner.types';
import {
  saleDecrementPositionLockKey,
  SALE_DECREMENT_POSITION_LOCK_TTL_MS,
} from '../../domain/types/inventory-sale-decrement.types';
import { INVENTORY_REPOSITORY_TOKEN, INVENTORY_SERVICE_TOKEN } from '../../inventory.tokens';
import { IInventoryService } from './inventory.service.interface';
import { SYSTEM_CONNECTION_ID } from './inventory.service';
import type {
  BundleStockWriteBackInput,
  BundleStockWriteBackOutcome,
  IBundleStockWriteBackService,
} from './bundle-stock-write-back.service.interface';

@Injectable()
export class BundleStockWriteBackService implements IBundleStockWriteBackService {
  private readonly logger = new Logger(BundleStockWriteBackService.name);

  constructor(
    @Inject(INVENTORY_REPOSITORY_TOKEN)
    private readonly inventoryRepository: InventoryRepositoryPort,
    @Inject(INVENTORY_SERVICE_TOKEN)
    private readonly inventoryService: IInventoryService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(SYNC_LOCK_TOKEN)
    private readonly syncLock: SyncLockPort,
    @Inject(BUNDLE_DEFINITION_SERVICE_TOKEN)
    private readonly bundles: IBundleDefinitionService,
    @Inject(BUNDLE_MASTER_SYNC_SERVICE_TOKEN)
    private readonly bundleMasters: IBundleMasterSyncService,
    @Inject(SYNC_JOB_QUEUE_TOKEN)
    private readonly jobQueue: SyncJobQueuePort,
    @Inject(RETRY_CLASSIFIER_REGISTRY_TOKEN)
    private readonly retryClassifiers: IRetryClassifierRegistry
  ) {}

  async requestRepublish(input: {
    productId: string;
    variantId: string;
    changeRef: string;
  }): Promise<void> {
    try {
      await this.jobQueue.enqueue({
        type: 'inventory.propagateToMarketplaces',
        connectionId: SYSTEM_CONNECTION_ID,
        payload: { productId: input.productId, variantId: input.variantId },
        options: { dedupeKey: `bundle:republish:${input.variantId}:${input.changeRef}` },
      });
    } catch (error) {
      this.logger.warn(
        `bundle_republish_enqueue_failed variant=${input.variantId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  async writeBack(input: BundleStockWriteBackInput): Promise<BundleStockWriteBackOutcome> {
    try {
      return await this.run(input);
    } catch (error) {
      const outcome = isStructuralRefusal(error) ? 'rejected' : 'failed';
      this.logWriteBackError(outcome, input.variantId, error);
      return outcome;
    }
  }

  private logWriteBackError(outcome: 'rejected' | 'failed', variantId: string, error: unknown): void {
    this.logger.warn(
      `bundle_stock_write_back_${outcome} variant=${variantId}: ` +
        `${error instanceof Error ? error.message : String(error)}`
    );
  }

  /** What the master holds for the bundle now, or `undefined` when it has no such row. */
  private async readAvailable(
    adapter: InventoryMasterPort,
    input: BundleStockWriteBackInput
  ): Promise<number | undefined> {
    const rows = await adapter.listInventory(input.productId);
    return rows.find((row) => row.variantId === input.variantId)?.available;
  }

  private async run(input: BundleStockWriteBackInput): Promise<BundleStockWriteBackOutcome> {
    if ((await this.bundles.get(input.variantId)) === null) {
      return 'not-a-bundle';
    }
    const target = Math.max(0, Math.floor(input.quantity));
    const resolved = resolveInventoryPositionOwner(
      await this.inventoryRepository.findLiveOwnerPositions([input.productId]),
      { productId: input.productId, productVariantId: input.variantId, locationId: null }
    );
    if (resolved.kind !== 'owner') {
      return 'no-owner';
    }
    if (resolved.availableQuantity === target) {
      return 'unchanged';
    }
    const owner = resolved.ownerConnectionId;
    if (await this.bundleMasters.isNativeBundleInMaster(input.productId, owner)) {
      return 'native-bundle';
    }

    const lockKey = saleDecrementPositionLockKey(owner, input.productId, input.variantId);
    const token = await this.syncLock.acquire(lockKey, SALE_DECREMENT_POSITION_LOCK_TTL_MS);
    if (token === null) {
      return 'contended';
    }
    try {
      const adapter = await this.integrations.getCapabilityAdapter<InventoryMasterPort>(
        owner,
        'InventoryMaster'
      );
      const current = await this.readAvailable(adapter, input);
      if (current === undefined) {
        return 'no-owner';
      }
      const delta = target - current;
      let available = current;
      if (delta !== 0) {
        try {
          const adjusted = await adapter.adjustInventory({
            productId: input.productId,
            variantId: input.variantId,
            quantity: delta,
            reason: 'bundle_stock',
          });
          available = adjusted.available;
        } catch (error) {
          if (!this.retryClassifiers.isNonRetryable(error)) throw error;
          // Classifiers also call an UNKNOWN outcome (a write that timed out)
          // non-retryable, so the master is asked again. If it cannot be read,
          // that read's error keeps the job retrying.
          const now = await this.readAvailable(adapter, input);
          if (now !== target) {
            this.logWriteBackError('rejected', input.variantId, error);
            return 'rejected';
          }
          available = now;
        }
      }
      const position = resolved.position;
      await this.inventoryService.setInventory(
        new InventoryItem(
          position.inventoryItemId,
          position.productId,
          position.productVariantId,
          available,
          position.reservedQuantity,
          position.locationId,
          new Date(),
          false,
          owner
        ),
        owner,
        delta === 0 ? undefined : { reason: 'bundle_stock', sourceKind: 'master_sync' }
      );
      return delta === 0 ? 'unchanged' : 'written';
    } finally {
      await this.syncLock.release(lockKey, token);
    }
  }
}

/** Nothing a retry can change: the owner cannot be written to, or the product is gone there. */
function isStructuralRefusal(error: unknown): boolean {
  return (
    error instanceof CapabilityNotSupportedException ||
    error instanceof ConnectionDisabledException ||
    error instanceof ConnectionNotFoundException ||
    error instanceof MasterProductNotFoundError
  );
}
