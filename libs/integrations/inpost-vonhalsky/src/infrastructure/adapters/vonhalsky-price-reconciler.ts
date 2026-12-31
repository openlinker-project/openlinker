/**
 * InPost Von Halsky Price Reconciler (#4764)
 *
 * Reads back the offers whose price write is still `pending` and settles each
 * one with `judgeVonHalskyPrice`, the same way `VonHalskyStockReconciler`
 * settles the stock. A read of the offer is the only proof of a batch write. A
 * command is read only when the price differs, and only to learn about a
 * refusal earlier.
 *
 * A write that a newer one replaced during the pass is not settled, because
 * `settle` names the version that was read.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { PendingQuantityAckReconcileResult } from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

import type { VonHalskyPriceWrite } from '../../domain/entities/vonhalsky-price-write.entity';
import {
  isVonHalskyPriceConfirmed,
  isVonHalskyPriceReadTooEarly,
  judgeVonHalskyPrice,
} from '../../domain/policies/vonhalsky-price-readback.policy';
import type { VonHalskyPriceWriteRepositoryPort } from '../../domain/ports/vonhalsky-price-write-repository.port';
import type { VonHalskyCommandState } from '../../domain/types/vonhalsky-command.types';
import type { VonHalskyOffer } from '../../domain/types/vonhalsky-offer.types';
import type { VonHalskyPriceOutcome } from '../../domain/types/vonhalsky-price-write.types';
import type { VonHalskyOfferCommandReader } from '../http/vonhalsky-offer-command.reader';
import type { VonHalskyOfferReader } from './vonhalsky-offer-reader';

export class VonHalskyPriceReconciler {
  private readonly logger = new Logger(VonHalskyPriceReconciler.name);

  constructor(
    private readonly connectionId: string,
    private readonly offers: VonHalskyOfferReader,
    private readonly commands: VonHalskyOfferCommandReader,
    private readonly writes: VonHalskyPriceWriteRepositoryPort,
  ) {}

  async reconcile(limit: number): Promise<PendingQuantityAckReconcileResult> {
    const pending = await this.writes.findPending(this.connectionId, limit);
    if (pending.length === 0) {
      return { reconciled: 0, stillPending: 0 };
    }
    const { found, unreadable } = await this.offers.readMany(pending.map(({ offerId }) => offerId));
    const outcomes: Array<{ write: VonHalskyPriceWrite; outcome: VonHalskyPriceOutcome }> = [];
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
          `InPost Von Halsky price write ${outcome.status} ` +
            `[connectionId=${this.connectionId}, offerId=${write.offerId}]: ${outcome.reason ?? ''}`,
        );
      }
    }
    return { reconciled: settled.size, stillPending: pending.length - settled.size };
  }

  private async judge(
    write: VonHalskyPriceWrite,
    offer: VonHalskyOffer | null,
  ): Promise<VonHalskyPriceOutcome | null> {
    const now = new Date();
    const needsNoCommand =
      isVonHalskyPriceConfirmed(write, offer) || isVonHalskyPriceReadTooEarly(write, now);
    const command = needsNoCommand ? null : await this.readCommand(write);
    const judgement = judgeVonHalskyPrice(write, offer, command, now);
    return judgement === 'wait' ? null : { id: write.id, version: write.version, ...judgement };
  }

  /** Null when there is no command, or when it cannot be read. The price then decides alone. */
  private async readCommand(write: VonHalskyPriceWrite): Promise<VonHalskyCommandState | null> {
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
