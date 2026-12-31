/**
 * InPost Von Halsky Price Writer (#4764)
 *
 * Writes the regular gross price of one offer or of many. Each write follows
 * the steps of the stock writer: read the offer, skip a closed or rejected one,
 * store the expected price, then send it.
 *
 * One offer: `PATCH /offers/{offerId}` with the offer's own tax rate and
 * deposits, because InPost refuses a price without the tax rate. Its answer is
 * the changed offer, so it confirms the write.
 *
 * Many offers: `PATCH /offers/prices` takes only the amount and answers with
 * command ids, which prove nothing. The writes stay `pending` until
 * `VonHalskyPriceReconciler` reads the offers back. When InPost refuses the
 * batch call, its offers are sent one by one, and the first refusal of a
 * connection is logged.
 *
 * A closed, rejected or otherwise unlinkable offer is reported as frozen and
 * nothing is written: the offer stays linked, and core does not fail the price
 * change of the other offers.
 *
 * The price is absolute, so every write here is safe to repeat.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type {
  UpdateOfferFieldsReport,
  UpdateOfferPricesBatchCommand,
  UpdateOfferPricesBatchFailure,
  UpdateOfferPricesBatchFrozen,
  UpdateOfferPricesBatchResult,
} from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

import type { VonHalskyPriceWrite } from '../../domain/entities/vonhalsky-price-write.entity';
import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import { toVonHalskyMinorUnits } from '../../domain/policies/vonhalsky-json.policy';
import {
  readVonHalskyPriceAmount,
  requireWritableVonHalskyOffer,
  VONHALSKY_CURRENCY,
} from '../../domain/policies/vonhalsky-offer-write.policy';
import { readVonHalskyOfferPriceMinor } from '../../domain/policies/vonhalsky-price-readback.policy';
import type { VonHalskyPriceWriteRepositoryPort } from '../../domain/ports/vonhalsky-price-write-repository.port';
import type { VonHalskyOffer } from '../../domain/types/vonhalsky-offer.types';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
} from '../http/vonhalsky-http-client.interface';
import { isLinkableVonHalskyOffer, readVonHalskyOffer } from '../mappers/vonhalsky-offer.mapper';
import {
  isVonHalskyRefusedBatch,
  mayVonHalskyWriteHaveBeenApplied,
  readVonHalskyCommandIds,
  readVonHalskyWriteErrorCode,
  toError,
} from './vonhalsky-offer-write-answer';
import type { VonHalskyOfferReader } from './vonhalsky-offer-reader';

/** The stock batch limit. InPost publishes none for prices. */
export const VONHALSKY_MAX_PRICE_BATCH = 100;

/**
 * Connections whose batch price call InPost refused, logged once per process.
 * An adapter is built for every job, so the set lives outside it.
 */
const refusedBatchLogged = new Set<string>();

interface PreparedPrice {
  readonly offer: VonHalskyOffer;
  readonly amount: number;
  readonly expected: VonHalskyPriceWrite;
}

export class VonHalskyPriceWriter {
  private readonly logger = new Logger(VonHalskyPriceWriter.name);

  constructor(
    private readonly client: IVonHalskyHttpClient,
    private readonly organizationId: string,
    private readonly connectionId: string,
    private readonly offers: VonHalskyOfferReader,
    private readonly writes: VonHalskyPriceWriteRepositoryPort,
  ) {}

  async writeOne(
    offerId: string,
    price: { amount: string; currency: string },
  ): Promise<UpdateOfferFieldsReport> {
    const amount = readVonHalskyPriceAmount(price);
    const found = await this.offers.read(offerId);
    if (found !== null && !isLinkableVonHalskyOffer(found)) {
      this.warnFrozen(found);
      const currentValue = found.price?.grossAmount.toFixed(2);
      return {
        frozenFields: [{ field: 'price', ...(currentValue === undefined ? {} : { currentValue }) }],
      };
    }
    const offer = requireWritableVonHalskyOffer(offerId, found);
    const [prepared] = await this.prepare([{ offer, amount }]);
    await this.send(prepared);
    return {};
  }

  /**
   * Never throws: every offer ends in `succeeded`, `frozen` or `failed`. A
   * database error fails only the offers of its own call, and their writes are
   * safe to repeat.
   */
  async writeMany(cmd: UpdateOfferPricesBatchCommand): Promise<UpdateOfferPricesBatchResult> {
    const succeeded: string[] = [];
    const frozen: UpdateOfferPricesBatchFrozen[] = [];
    const failed: UpdateOfferPricesBatchFailure[] = [];

    // The last price of an offer wins, as it would in separate writes.
    const amounts = new Map<string, number>();
    for (const { externalOfferId, price } of cmd.items) {
      try {
        amounts.set(externalOfferId, readVonHalskyPriceAmount(price));
      } catch (error) {
        amounts.delete(externalOfferId);
        failed.push(toFailure(externalOfferId, error));
      }
    }

    let lookup;
    try {
      lookup = await this.offers.readMany([...amounts.keys()]);
    } catch (error) {
      return {
        succeeded,
        frozen,
        failed: [...failed, ...[...amounts.keys()].map((offerId) => toFailure(offerId, error))],
      };
    }

    const writable: Array<{ offer: VonHalskyOffer; amount: number }> = [];
    for (const [offerId, amount] of amounts) {
      const unreadable = lookup.unreadable.get(offerId);
      if (unreadable !== undefined) {
        failed.push(toFailure(offerId, unreadable));
        continue;
      }
      const found = lookup.found.get(offerId) ?? null;
      if (found !== null && !isLinkableVonHalskyOffer(found)) {
        this.warnFrozen(found);
        const currentValue = found.price?.grossAmount.toFixed(2);
        frozen.push({ externalOfferId: offerId, ...(currentValue === undefined ? {} : { currentValue }) });
        continue;
      }
      try {
        writable.push({ offer: requireWritableVonHalskyOffer(offerId, found), amount });
      } catch (error) {
        failed.push(toFailure(offerId, error));
      }
    }

    for (let start = 0; start < writable.length; start += VONHALSKY_MAX_PRICE_BATCH) {
      const chunk = writable.slice(start, start + VONHALSKY_MAX_PRICE_BATCH);
      try {
        const result = await this.sendBatch(await this.prepare(chunk));
        succeeded.push(...result.succeeded);
        failed.push(...result.failed);
      } catch (error) {
        failed.push(...chunk.map(({ offer }) => toFailure(offer.id, error)));
      }
    }
    return { succeeded, frozen, failed };
  }

  private async prepare(
    items: ReadonlyArray<{ offer: VonHalskyOffer; amount: number }>,
  ): Promise<PreparedPrice[]> {
    const rows = await this.writes.expect(
      this.connectionId,
      items.map(({ offer, amount }) => ({
        offerId: offer.id,
        amountMinor: toVonHalskyMinorUnits(amount),
        amountBeforeMinor: readVonHalskyOfferPriceMinor(offer),
      })),
    );
    const byOffer = new Map(rows.map((row) => [row.offerId, row]));
    return items.map(({ offer, amount }) => {
      const expected = byOffer.get(offer.id);
      if (expected === undefined) {
        throw new Error(`The expected price of the offer ${offer.id} was not stored`);
      }
      return { offer, amount, expected };
    });
  }

  private async sendBatch(
    items: readonly PreparedPrice[],
  ): Promise<Pick<UpdateOfferPricesBatchResult, 'succeeded' | 'failed'>> {
    let answer: unknown;
    try {
      answer = await this.client.patch(
        vonHalskyOrganizationPath(this.organizationId, '/offers/prices'),
        items.map(({ offer, amount }) => ({
          offerId: offer.id,
          price: { amount, currency: VONHALSKY_CURRENCY },
        })),
        { idempotent: true },
      );
    } catch (error) {
      if (isVonHalskyRefusedBatch(error)) {
        this.logRefusedBatch(error.statusCode, items.length);
        return this.sendOneByOne(items);
      }
      await this.settleIfRefused(items, error);
      return { succeeded: [], failed: items.map(({ offer }) => toFailure(offer.id, error)) };
    }
    const commands = readVonHalskyCommandIds(answer);
    await this.writes.markSent(
      items.map(({ offer, expected }) => ({
        id: expected.id,
        version: expected.version,
        commandId: commands.get(offer.id) ?? null,
      })),
    );
    return { succeeded: items.map(({ offer }) => offer.id), failed: [] };
  }

  private async sendOneByOne(
    items: readonly PreparedPrice[],
  ): Promise<Pick<UpdateOfferPricesBatchResult, 'succeeded' | 'failed'>> {
    const succeeded: string[] = [];
    const failed: UpdateOfferPricesBatchFailure[] = [];
    for (const item of items) {
      try {
        await this.send(item);
        succeeded.push(item.offer.id);
      } catch (error) {
        failed.push(toFailure(item.offer.id, error));
      }
    }
    return { succeeded, failed };
  }

  /** The single write needs the offer's own tax rate, so an offer without one is not written. */
  private async send({ offer, amount, expected }: PreparedPrice): Promise<void> {
    const { id, version } = expected;
    if (offer.taxRateInfo === null) {
      const error = new VonHalskyUnreadableAnswerException(`the offer ${offer.id} has no tax rate`);
      await this.writes.settle([
        { id, version, status: 'failed', amountReadMinor: null, reason: error.message },
      ]);
      throw error;
    }
    let answer: unknown;
    try {
      answer = await this.client.patch(
        this.offers.offerPath(offer.id),
        {
          price: {
            grossPrice: { amount, currency: VONHALSKY_CURRENCY },
            taxRateInfo: offer.taxRateInfo,
            ...(offer.deposits === null ? {} : { deposits: offer.deposits }),
          },
        },
        { mergePatch: true, idempotent: true },
      );
    } catch (error) {
      await this.settleIfRefused([{ offer, amount, expected }], error);
      throw error;
    }
    if (readAnswerPriceMinor(answer) === expected.amountMinor) {
      await this.writes.settle([
        { id, version, status: 'confirmed', amountReadMinor: expected.amountMinor, reason: null },
      ]);
      return;
    }
    await this.writes.markSent([{ id, version, commandId: null }]);
  }

  /** A write without a clear answer stays pending, so that a later read decides. */
  private async settleIfRefused(items: readonly PreparedPrice[], error: unknown): Promise<void> {
    if (mayVonHalskyWriteHaveBeenApplied(error)) {
      return;
    }
    const reason = toError(error).message;
    await this.writes.settle(
      items.map(({ expected: { id, version } }) => ({
        id,
        version,
        status: 'failed' as const,
        amountReadMinor: null,
        reason,
      })),
    );
  }

  private logRefusedBatch(status: number, offers: number): void {
    const message =
      `InPost Von Halsky refused a batch price call, so its offers are sent one by one ` +
      `[connectionId=${this.connectionId}, status=${status}, offers=${offers}]`;
    if (refusedBatchLogged.has(this.connectionId)) {
      this.logger.debug(message);
      return;
    }
    refusedBatchLogged.add(this.connectionId);
    this.logger.warn(message);
  }

  private warnFrozen(offer: VonHalskyOffer): void {
    this.logger.warn(
      `No price written to the ${offer.status} InPost Von Halsky offer ${offer.id} ` +
        `[connectionId=${this.connectionId}]`,
    );
  }
}

function readAnswerPriceMinor(answer: unknown): number | null {
  try {
    return readVonHalskyOfferPriceMinor(readVonHalskyOffer(answer));
  } catch {
    return null;
  }
}

function toFailure(externalOfferId: string, error: unknown): UpdateOfferPricesBatchFailure {
  const cause = toError(error);
  return { externalOfferId, errorCode: readVonHalskyWriteErrorCode(cause), message: cause.message, cause };
}
