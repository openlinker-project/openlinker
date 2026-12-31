/**
 * InPost Von Halsky Offer Field Writer
 *
 * Changes the title, the description, the price and the tax rate of an offer
 * with one `PATCH /offers/{offerId}`. Its answer is the changed offer, so the
 * 200 is the confirmation.
 *
 * InPost recommends to close a published offer, change it and reopen it. This
 * writer changes the open offer. A close and a reopen are two background
 * commands, and a failure between them would take the offer off sale.
 *
 * InPost refuses a price without the tax rate, so the parts of the price that
 * do not change go back as the offer has them.
 *
 * Nothing is written to a closed or rejected offer. A price alone is reported as
 * frozen: the offer stays linked, and a throw would stop core before the other
 * offers of the same product. Any other change throws, because no caller shows
 * the operator a frozen title, description or tax rate.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type {
  CreateOfferValidationError,
  OfferFieldUpdate,
  UpdateOfferFieldsCommand,
  UpdateOfferFieldsReport,
} from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

import { VonHalskyOfferWriteRefusedException } from '../../domain/exceptions/vonhalsky-offer-write-refused.exception';
import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  checkVonHalskyDescription,
  checkVonHalskyName,
  toVonHalskyTaxRate,
} from '../../domain/policies/vonhalsky-listing-rules.policy';
import {
  readVonHalskyPriceAmount,
  requireWritableVonHalskyOffer,
  VONHALSKY_CURRENCY,
} from '../../domain/policies/vonhalsky-offer-write.policy';
import type { VonHalskyOffer } from '../../domain/types/vonhalsky-offer.types';
import type { IVonHalskyHttpClient } from '../http/vonhalsky-http-client.interface';
import { isLinkableVonHalskyOffer } from '../mappers/vonhalsky-offer.mapper';
import type { VonHalskyOfferReader } from './vonhalsky-offer-reader';

export class VonHalskyOfferFieldWriter {
  private readonly logger = new Logger(VonHalskyOfferFieldWriter.name);

  constructor(
    private readonly connectionId: string,
    private readonly client: IVonHalskyHttpClient,
    private readonly offers: VonHalskyOfferReader,
  ) {}

  async write({ externalOfferId, fields }: UpdateOfferFieldsCommand): Promise<UpdateOfferFieldsReport> {
    const product = readContent(fields);
    const amount = fields.price === undefined ? null : readVonHalskyPriceAmount(fields.price);
    const taxRateInfo = fields.taxRate === undefined ? null : requireTaxRate(fields.taxRate);
    if (product === null && amount === null && taxRateInfo === null) {
      return {};
    }
    const found = await this.offers.read(externalOfferId);
    if (found !== null && !isLinkableVonHalskyOffer(found) && product === null && taxRateInfo === null) {
      return this.reportFrozenPrice(found);
    }
    const offer = requireWritableVonHalskyOffer(externalOfferId, found);
    await this.client.patch(
      this.offers.offerPath(offer.id),
      {
        ...(product === null ? {} : { product }),
        ...(amount === null && taxRateInfo === null
          ? {}
          : { price: toPrice(offer, amount, taxRateInfo) }),
      },
      { mergePatch: true, idempotent: true },
    );
    return {};
  }

  private reportFrozenPrice(offer: VonHalskyOffer): UpdateOfferFieldsReport {
    this.logger.warn(
      `No price written to the ${offer.status} InPost Von Halsky offer ${offer.id} ` +
        `[connectionId=${this.connectionId}]`,
    );
    const currentValue = offer.price?.grossAmount.toFixed(2);
    return {
      frozenFields: [{ field: 'price', ...(currentValue === undefined ? {} : { currentValue }) }],
    };
  }
}

function readContent({ title, description }: OfferFieldUpdate): Record<string, string> | null {
  const content: Record<string, string> = {};
  if (title !== undefined) {
    refuse(checkVonHalskyName(title));
    content.name = title.trim();
  }
  if (description !== undefined) {
    const text = description.sections
      .flatMap(({ items }) => items.map((item) => item.content.trim()))
      .filter((part) => part.length > 0)
      .join('\n\n');
    refuse(checkVonHalskyDescription(text));
    content.description = text;
  }
  return Object.keys(content).length > 0 ? content : null;
}

function refuse(problem: CreateOfferValidationError | null): void {
  if (problem !== null) {
    throw new VonHalskyOfferWriteRefusedException('content_not_valid', `${problem.message}. Nothing was written`);
  }
}

function requireTaxRate(rate: string): string {
  const taxRateInfo = toVonHalskyTaxRate(rate);
  if (taxRateInfo === null) {
    throw new VonHalskyOfferWriteRefusedException(
      'tax_rate_not_supported',
      `InPost documents no value for the tax rate "${rate}". Nothing was written`,
    );
  }
  return taxRateInfo;
}

function toPrice(
  offer: VonHalskyOffer,
  amount: number | null,
  newTaxRate: string | null,
): Record<string, unknown> {
  const taxRateInfo = newTaxRate ?? offer.taxRateInfo;
  const grossAmount = amount ?? offer.price?.grossAmount;
  if (taxRateInfo === null || grossAmount === undefined) {
    throw new VonHalskyUnreadableAnswerException(
      `the offer ${offer.id} has no ${taxRateInfo === null ? 'tax rate' : 'price'}`,
    );
  }
  return {
    grossPrice: { amount: grossAmount, currency: VONHALSKY_CURRENCY },
    taxRateInfo,
    ...(offer.deposits === null ? {} : { deposits: offer.deposits }),
  };
}
