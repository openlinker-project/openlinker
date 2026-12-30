/**
 * InPost Von Halsky Stock Writer
 *
 * Writes the stock of one offer or of many. Each write follows the same steps:
 * read the offer, refuse a closed or rejected one, store the expected quantity,
 * then send it with the unit that the offer already has.
 *
 * One offer: `PATCH /offers/{offerId}` answers with the changed offer, so its
 * answer confirms the write.
 *
 * Many offers: `PATCH /offers/stocks` answers only with command ids, which
 * prove nothing. The writes stay `pending` until `VonHalskyStockReconciler`
 * reads the offers back. One invalid item makes InPost refuse the whole call,
 * so a refused call is sent again one offer at a time.
 *
 * The quantity is absolute, so every write here is safe to repeat.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type {
  UpdateOfferQuantitiesBatchCommand,
  UpdateOfferQuantitiesBatchFailure,
  UpdateOfferQuantitiesBatchResult,
} from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

import type { VonHalskyStockWrite } from '../../domain/entities/vonhalsky-stock-write.entity';
import { VonHalskyApiException } from '../../domain/exceptions/vonhalsky-api.exception';
import { VonHalskyNetworkException } from '../../domain/exceptions/vonhalsky-network.exception';
import { VonHalskyOfferWriteRefusedException } from '../../domain/exceptions/vonhalsky-offer-write-refused.exception';
import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  requireVonHalskyStockUnit,
  requireWritableVonHalskyOffer,
} from '../../domain/policies/vonhalsky-offer-write.policy';
import type { VonHalskyStockWriteRepositoryPort } from '../../domain/ports/vonhalsky-stock-write-repository.port';
import type { VonHalskyOffer } from '../../domain/types/vonhalsky-offer.types';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
} from '../http/vonhalsky-http-client.interface';
import { readVonHalskyOffer } from '../mappers/vonhalsky-offer.mapper';
import type { VonHalskyOfferLookup, VonHalskyOfferReader } from './vonhalsky-offer-reader';

/** InPost publishes no limit. Stage accepted 101 items in one call. */
export const VONHALSKY_MAX_STOCK_BATCH = 100;

/** The largest quantity in the InPost specification. A higher one is written as this. */
export const VONHALSKY_MAX_STOCK_QUANTITY = 999_999;

/** InPost refuses the whole call with these when one item is invalid. */
const REFUSED_DATA_STATUSES: ReadonlySet<number> = new Set([400, 404, 409, 422]);

interface PreparedWrite {
  readonly offerId: string;
  readonly quantity: number;
  readonly unit: string;
  readonly expected: VonHalskyStockWrite;
}

export class VonHalskyStockWriter {
  private readonly logger = new Logger(VonHalskyStockWriter.name);

  constructor(
    private readonly client: IVonHalskyHttpClient,
    private readonly organizationId: string,
    private readonly connectionId: string,
    private readonly offers: VonHalskyOfferReader,
    private readonly writes: VonHalskyStockWriteRepositoryPort,
  ) {}

  async writeOne(offerId: string, quantity: number): Promise<void> {
    // Core holds its write lock for one short call, so this read is not repeated.
    const found = await this.offers.read(offerId, { retry: false });
    const offer = requireWritableVonHalskyOffer(offerId, found);
    const [prepared] = await this.prepare([
      { offer, quantity: capQuantity(quantity), unit: requireVonHalskyStockUnit(offer) },
    ]);
    await this.send(prepared);
  }

  /**
   * Never throws: every offer ends in `succeeded` or `failed`. A database error
   * fails only the offers of its own call, and their writes are safe to repeat.
   */
  async writeMany(cmd: UpdateOfferQuantitiesBatchCommand): Promise<UpdateOfferQuantitiesBatchResult> {
    // The last quantity of an offer wins, as it would in separate writes.
    const quantities = new Map(
      cmd.items.map(({ offerId, quantity }) => [offerId, capQuantity(quantity)]),
    );
    const succeeded: string[] = [];
    const failed: UpdateOfferQuantitiesBatchFailure[] = [];

    let lookup: VonHalskyOfferLookup;
    try {
      lookup = await this.offers.readMany([...quantities.keys()]);
    } catch (error) {
      return { succeeded, failed: [...quantities.keys()].map((offerId) => toFailure(offerId, error)) };
    }

    const writable: Array<{ offer: VonHalskyOffer; quantity: number; unit: string }> = [];
    for (const [offerId, quantity] of quantities) {
      const unreadable = lookup.unreadable.get(offerId);
      if (unreadable !== undefined) {
        failed.push(toFailure(offerId, unreadable));
        continue;
      }
      try {
        const offer = requireWritableVonHalskyOffer(offerId, lookup.found.get(offerId) ?? null);
        writable.push({ offer, quantity, unit: requireVonHalskyStockUnit(offer) });
      } catch (error) {
        failed.push(toFailure(offerId, error));
      }
    }

    for (let start = 0; start < writable.length; start += VONHALSKY_MAX_STOCK_BATCH) {
      const chunk = writable.slice(start, start + VONHALSKY_MAX_STOCK_BATCH);
      try {
        const result = await this.sendBatch(await this.prepare(chunk));
        succeeded.push(...result.succeeded);
        failed.push(...result.failed);
      } catch (error) {
        failed.push(...chunk.map(({ offer }) => toFailure(offer.id, error)));
      }
    }
    return { succeeded, failed };
  }

  private async prepare(
    items: ReadonlyArray<{ offer: VonHalskyOffer; quantity: number; unit: string }>,
  ): Promise<PreparedWrite[]> {
    const rows = await this.writes.expect(
      this.connectionId,
      items.map(({ offer, quantity }) => ({
        offerId: offer.id,
        quantity,
        quantityBefore: offer.stockQuantity,
      })),
    );
    const byOffer = new Map(rows.map((row) => [row.offerId, row]));
    return items.map(({ offer, quantity, unit }) => {
      const expected = byOffer.get(offer.id);
      if (expected === undefined) {
        throw new Error(`The expected stock of the offer ${offer.id} was not stored`);
      }
      return { offerId: offer.id, quantity, unit, expected };
    });
  }

  private async sendBatch(items: readonly PreparedWrite[]): Promise<UpdateOfferQuantitiesBatchResult> {
    let answer: unknown;
    try {
      answer = await this.client.patch(
        vonHalskyOrganizationPath(this.organizationId, '/offers/stocks'),
        items.map(({ offerId, quantity, unit }) => ({ offerId, stock: { quantity, unit } })),
        { idempotent: true },
      );
    } catch (error) {
      if (error instanceof VonHalskyApiException && REFUSED_DATA_STATUSES.has(error.statusCode)) {
        this.logger.warn(
          `InPost Von Halsky refused a stock call, so its offers are sent one by one ` +
            `[connectionId=${this.connectionId}, status=${error.statusCode}, offers=${items.length}]`,
        );
        return this.sendOneByOne(items);
      }
      await this.settleIfRefused(items, error);
      return { succeeded: [], failed: items.map(({ offerId }) => toFailure(offerId, error)) };
    }
    const commands = readCommandIds(answer);
    await this.writes.markSent(
      items.map(({ offerId, expected }) => ({
        id: expected.id,
        version: expected.version,
        commandId: commands.get(offerId) ?? null,
      })),
    );
    return { succeeded: items.map(({ offerId }) => offerId), failed: [] };
  }

  private async sendOneByOne(
    items: readonly PreparedWrite[],
  ): Promise<UpdateOfferQuantitiesBatchResult> {
    const succeeded: string[] = [];
    const failed: UpdateOfferQuantitiesBatchFailure[] = [];
    for (const item of items) {
      try {
        await this.send(item);
        succeeded.push(item.offerId);
      } catch (error) {
        failed.push(toFailure(item.offerId, error));
      }
    }
    return { succeeded, failed };
  }

  private async send(item: PreparedWrite): Promise<void> {
    const { id, version } = item.expected;
    let answer: unknown;
    try {
      answer = await this.client.patch(
        this.offers.offerPath(item.offerId),
        { stock: { quantity: item.quantity, unit: item.unit } },
        { mergePatch: true, idempotent: true },
      );
    } catch (error) {
      await this.settleIfRefused([item], error);
      throw error;
    }
    if (readQuantity(answer) === item.quantity) {
      await this.writes.settle([
        { id, version, status: 'confirmed', quantityRead: item.quantity, reason: null },
      ]);
      return;
    }
    await this.writes.markSent([{ id, version, commandId: null }]);
  }

  /** A write without a clear answer stays pending, so that a later read decides. */
  private async settleIfRefused(items: readonly PreparedWrite[], error: unknown): Promise<void> {
    if (mayHaveBeenApplied(error)) {
      return;
    }
    const reason = error instanceof Error ? error.message : String(error);
    await this.writes.settle(
      items.map(({ expected: { id, version } }) => ({
        id,
        version,
        status: 'failed' as const,
        quantityRead: null,
        reason,
      })),
    );
  }
}

function capQuantity(quantity: number): number {
  return Math.min(quantity, VONHALSKY_MAX_STOCK_QUANTITY);
}

function mayHaveBeenApplied(error: unknown): boolean {
  return (
    error instanceof VonHalskyNetworkException ||
    error instanceof VonHalskyUnreadableAnswerException ||
    (error instanceof VonHalskyApiException && error.statusCode >= 500)
  );
}

function readQuantity(answer: unknown): number | null {
  try {
    return readVonHalskyOffer(answer).stockQuantity;
  } catch {
    return null;
  }
}

/** `[{ commandId, offerId, status }]`. An unreadable row costs only its early signal. */
function readCommandIds(answer: unknown): Map<string, string> {
  const commands = new Map<string, string>();
  for (const row of Array.isArray(answer) ? (answer as unknown[]) : []) {
    const { commandId, offerId } = (typeof row === 'object' && row !== null ? row : {}) as {
      commandId?: unknown;
      offerId?: unknown;
    };
    if (typeof commandId === 'string' && typeof offerId === 'string') {
      commands.set(offerId, commandId);
    }
  }
  return commands;
}

function toFailure(offerId: string, error: unknown): UpdateOfferQuantitiesBatchFailure {
  const cause = error instanceof Error ? error : new Error(String(error));
  return { offerId, errorCode: readErrorCode(cause), message: cause.message, cause };
}

function readErrorCode(error: Error): string {
  if (error instanceof VonHalskyOfferWriteRefusedException) {
    return error.refusal;
  }
  return error instanceof VonHalskyApiException && REFUSED_DATA_STATUSES.has(error.statusCode)
    ? 'refused_by_inpost'
    : 'write_failed';
}
