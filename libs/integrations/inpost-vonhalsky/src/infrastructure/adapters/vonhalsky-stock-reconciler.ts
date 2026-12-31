/**
 * InPost Von Halsky Stock Reconciler
 *
 * Reads back the offers whose stock write is still `pending` and settles each
 * one with `judgeVonHalskyStock`. A read of the offer is the only proof of a
 * batch write. A command is read only when the quantity differs, and only to
 * learn about a refusal earlier.
 *
 * A write that a newer one replaced during the pass is not settled, because
 * `settle` names the version that was read.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { PendingQuantityAckReconcileResult } from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

import type { VonHalskyStockWrite } from '../../domain/entities/vonhalsky-stock-write.entity';
import {
  isVonHalskyStockConfirmed,
  isVonHalskyStockReadTooEarly,
  judgeVonHalskyStock,
} from '../../domain/policies/vonhalsky-stock-readback.policy';
import type { VonHalskyStockWriteRepositoryPort } from '../../domain/ports/vonhalsky-stock-write-repository.port';
import type { VonHalskyCommandState } from '../../domain/types/vonhalsky-command.types';
import type { VonHalskyOffer } from '../../domain/types/vonhalsky-offer.types';
import type { VonHalskyStockOutcome } from '../../domain/types/vonhalsky-stock-write.types';
import type { VonHalskyOfferCommandReader } from '../http/vonhalsky-offer-command.reader';
import type { VonHalskyOfferReader } from './vonhalsky-offer-reader';

export class VonHalskyStockReconciler {
  private readonly logger = new Logger(VonHalskyStockReconciler.name);

  constructor(
    private readonly connectionId: string,
    private readonly offers: VonHalskyOfferReader,
    private readonly commands: VonHalskyOfferCommandReader,
    private readonly writes: VonHalskyStockWriteRepositoryPort,
  ) {}

  async reconcile(limit: number): Promise<PendingQuantityAckReconcileResult> {
    const pending = await this.writes.findPending(this.connectionId, limit);
    if (pending.length === 0) {
      return { reconciled: 0, stillPending: 0 };
    }
    const { found, unreadable } = await this.offers.readMany(pending.map(({ offerId }) => offerId));
    const outcomes: Array<{ write: VonHalskyStockWrite; outcome: VonHalskyStockOutcome }> = [];
    for (const write of pending) {
      const error = unreadable.get(write.offerId);
      if (error !== undefined) {
        this.logger.warn(
          `Could not read back an InPost Von Halsky offer ` +
            `[connectionId=${this.connectionId}, offerId=${write.offerId}]: ${error.message}`,
        );
        continue;
      }
      const judgement = await this.judge(write, found.get(write.offerId) ?? null);
      if (judgement !== null) {
        outcomes.push({ write, outcome: judgement });
      }
    }
    const settled = new Set(await this.writes.settle(outcomes.map(({ outcome }) => outcome)));
    for (const { write, outcome } of outcomes) {
      if (settled.has(outcome.id) && outcome.status !== 'confirmed') {
        this.logger.warn(
          `InPost Von Halsky stock write ${outcome.status} ` +
            `[connectionId=${this.connectionId}, offerId=${write.offerId}, before=${write.quantityBefore ?? 'unknown'}]: ` +
            `${outcome.reason ?? ''}`,
        );
      }
    }
    return { reconciled: settled.size, stillPending: pending.length - settled.size };
  }

  private async judge(
    write: VonHalskyStockWrite,
    offer: VonHalskyOffer | null,
  ): Promise<VonHalskyStockOutcome | null> {
    const now = new Date();
    const needsNoCommand =
      isVonHalskyStockConfirmed(write, offer) || isVonHalskyStockReadTooEarly(write, now);
    const command = needsNoCommand ? null : await this.readCommand(write);
    const judgement = judgeVonHalskyStock(write, offer, command, now);
    return judgement === 'wait' ? null : { id: write.id, version: write.version, ...judgement };
  }

  /** Null when there is no command, or when it cannot be read. The quantity then decides alone. */
  private async readCommand(write: VonHalskyStockWrite): Promise<VonHalskyCommandState | null> {
    if (write.commandId === null) {
      return null;
    }
    try {
      return await this.commands.read(write.commandId);
    } catch (error) {
      this.logger.warn(
        `Could not read the InPost Von Halsky command ${write.commandId} ` +
          `[connectionId=${this.connectionId}]: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }
}
