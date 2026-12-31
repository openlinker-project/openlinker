/**
 * InPost Von Halsky Offer Lister
 *
 * Puts a variant on sale. InPost has no idempotency key, so a create follows
 * these steps:
 *
 *   1. Look for an offer that already has the variant id as its `externalId`.
 *   2. An open offer is used as it is. A closed one is changed and reopened. A
 *      rejected one is ignored, because InPost answers 404 to every write on it.
 *   3. Record the attempt, then send the create. The record stays when the
 *      answer is lost, and the next attempt then starts with the look-up.
 *   4. When a lost attempt is recent and InPost shows no offer yet, refuse. The
 *      offer can still appear.
 *
 * InPost needs up to some minutes to show a new offer, and answers 404 until
 * then. `readProgress` turns that into a status.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type {
  CreateOfferCommand,
  CreateOfferResult,
  OfferStatusReadResult,
} from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

import type { VonHalskyListingAttempt } from '../../domain/entities/vonhalsky-listing-attempt.entity';
import { VonHalskyAmbiguousWriteException } from '../../domain/exceptions/vonhalsky-ambiguous-write.exception';
import { VonHalskyApiException } from '../../domain/exceptions/vonhalsky-api.exception';
import { isSameVonHalskyEan } from '../../domain/policies/vonhalsky-ean.policy';
import { maskVonHalskyText } from '../../domain/policies/vonhalsky-error-body.policy';
import { readJsonObject, readJsonText } from '../../domain/policies/vonhalsky-json.policy';
import { mapVonHalskyOfferStatus } from '../../domain/policies/vonhalsky-offer-status.policy';
import type { VonHalskyListingAttemptRepositoryPort } from '../../domain/ports/vonhalsky-listing-attempt-repository.port';
import type {
  VonHalskyListingAttemptKind,
  VonHalskyListingAttemptRef,
} from '../../domain/types/vonhalsky-listing-attempt.types';
import type { VonHalskyOfferProposal } from '../../domain/types/vonhalsky-offer-proposal.types';
import type { VonHalskyOffer } from '../../domain/types/vonhalsky-offer.types';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
} from '../http/vonhalsky-http-client.interface';
import type { VonHalskyOfferCommandReader } from '../http/vonhalsky-offer-command.reader';
import { isLinkableVonHalskyOffer } from '../mappers/vonhalsky-offer.mapper';
import { rejectVonHalskyListing, toVonHalskyOfferProposal } from '../mappers/vonhalsky-offer-proposal.mapper';
import type { VonHalskyListingLookup } from './vonhalsky-listing-lookup';
import type { VonHalskyOfferReader } from './vonhalsky-offer-reader';

/** Seen on Stage: 20 seconds. Seen by InPost's own plugins: 2 minutes. */
export const VONHALSKY_HIDDEN_OFFER_MS = 15 * 60_000;
/** InPost keeps a command for 24 hours. */
const COMMAND_LIFE_MS = 24 * 60 * 60_000;
/** A refusal with one of these says nothing about the offer itself. */
const NOT_ABOUT_THE_OFFER: ReadonlySet<number> = new Set([404, 408, 429]);

export class VonHalskyOfferLister {
  private readonly logger = new Logger(VonHalskyOfferLister.name);

  constructor(
    private readonly connectionId: string,
    private readonly organizationId: string,
    private readonly client: IVonHalskyHttpClient,
    private readonly offers: VonHalskyOfferReader,
    private readonly lookup: VonHalskyListingLookup,
    private readonly commands: VonHalskyOfferCommandReader,
    private readonly attempts: VonHalskyListingAttemptRepositoryPort,
  ) {}

  async create(cmd: CreateOfferCommand): Promise<CreateOfferResult> {
    const proposal = toVonHalskyOfferProposal(cmd);
    const attempt = await this.attempts.find(this.connectionId, proposal.externalId);
    const { offers, hiddenOfferIds } = await this.lookup.find(proposal.externalId, attempt);

    const open = offers.find(isLinkableVonHalskyOffer);
    if (open !== undefined) {
      return this.useOpenOffer(open, proposal);
    }
    const closed = offers.find((offer) => offer.status === 'CLOSED' && canCarry(offer, proposal));
    if (closed !== undefined) {
      return this.reopen(closed, proposal, attempt);
    }
    const hidden = await this.findHiddenOffer(hiddenOfferIds, attempt);
    if (hidden !== null) {
      return { externalOfferId: hidden, status: 'validating' };
    }
    if (attempt !== null && attempt.offerId === null && isRecent(attempt)) {
      return refuseUnfinishedAttempt();
    }
    return this.createNew(proposal, attempt);
  }

  /**
   * The status of an offer that a listing is still working on. Null when no
   * listing explains what InPost shows, so the caller reads the offer as it is.
   */
  async readProgress(
    offerId: string,
    offer: VonHalskyOffer | null,
  ): Promise<Pick<OfferStatusReadResult, 'publicationStatus' | 'validationErrors'> | null> {
    if (offer !== null && offer.status !== 'CLOSED') {
      return null;
    }
    const attempt = await this.attempts.findByOffer(this.connectionId, offerId);
    if (attempt === null || (offer !== null && attempt.kind !== 'reopen')) {
      return null;
    }
    const failure = await this.readFailure(attempt);
    if (failure !== null) {
      return { publicationStatus: 'inactive', validationErrors: failure };
    }
    return isRecent(attempt) ? { publicationStatus: 'activating', validationErrors: [] } : null;
  }

  private async useOpenOffer(
    offer: VonHalskyOffer,
    proposal: VonHalskyOfferProposal,
  ): Promise<CreateOfferResult> {
    if (offer.status !== 'PENDING') {
      const { publicationStatus } = mapVonHalskyOfferStatus(offer);
      return { externalOfferId: offer.id, status: 'active', alreadyExisted: true, publicationStatus };
    }
    if (offer.validationErrors.length > 0) {
      // The seller corrected the product, and InPost waits for the correction.
      await this.change(offer, proposal);
    }
    return { externalOfferId: offer.id, status: 'validating' };
  }

  private async reopen(
    offer: VonHalskyOffer,
    proposal: VonHalskyOfferProposal,
    attempt: VonHalskyListingAttempt | null,
  ): Promise<CreateOfferResult> {
    const ref = await this.claim('reopen', proposal.externalId, attempt);
    const answer = await this.sendOrRelease(ref, async () => {
      await this.change(offer, proposal);
      // A second reopen changes nothing, so a lost answer may be repeated.
      return this.client.post(`${this.offers.offerPath(offer.id)}/reopen`, undefined, { idempotent: true });
    });
    await this.recordAnswer(ref, offer.id, readCommandId(answer));
    return { externalOfferId: offer.id, status: 'validating' };
  }

  private async createNew(
    proposal: VonHalskyOfferProposal,
    attempt: VonHalskyListingAttempt | null,
  ): Promise<CreateOfferResult> {
    const ref = await this.claim('create', proposal.externalId, attempt);
    const answer = await this.sendOrRelease(ref, () =>
      this.client.post(vonHalskyOrganizationPath(this.organizationId, '/offers'), proposal),
    );
    const offerId = readJsonText(readJsonObject(answer)?.offerId);
    if (offerId === null) {
      throw new VonHalskyAmbiguousWriteException('InPost accepted a new offer, but did not return its id', null);
    }
    await this.recordAnswer(ref, offerId, readCommandId(answer));
    return { externalOfferId: offerId, status: 'validating' };
  }

  /** InPost refuses a change of the EAN and of the `externalId`. The offer keeps its own unit. */
  private async change(offer: VonHalskyOffer, proposal: VonHalskyOfferProposal): Promise<void> {
    const { product, stock, price, images, gpsr } = proposal;
    const { ean, ...content } = product;
    await this.client.patch(
      this.offers.offerPath(offer.id),
      {
        price,
        images,
        ...(gpsr === undefined ? {} : { gpsr }),
        product: offer.ean === null && ean !== undefined ? product : content,
        stock: { ...stock, unit: offer.stockUnit ?? stock.unit },
      },
      { mergePatch: true, idempotent: true },
    );
  }

  /** An offer id that InPost gave out, unless the create behind it failed or is too old. */
  private async findHiddenOffer(
    offerIds: readonly string[],
    attempt: VonHalskyListingAttempt | null,
  ): Promise<string | null> {
    if (offerIds.length === 0 || attempt === null) {
      return offerIds[0] ?? null;
    }
    if (attempt.offerId === null) {
      // The events named the offer of a lost answer. The status read needs its id.
      await this.recordAnswer(attempt, offerIds[0], null);
      return offerIds[0];
    }
    if ((await this.readFailure(attempt)) !== null || !isRecent(attempt)) {
      return null;
    }
    return attempt.offerId;
  }

  private async claim(
    kind: VonHalskyListingAttemptKind,
    externalId: string,
    attempt: VonHalskyListingAttempt | null,
  ): Promise<VonHalskyListingAttemptRef> {
    const ref = await this.attempts.claim({
      connectionId: this.connectionId,
      externalId,
      kind,
      replaces: attempt,
    });
    return ref ?? refuseUnfinishedAttempt();
  }

  /**
   * Keeps the attempt only when InPost may have applied the write. A refusal of
   * the content becomes a rejection that the operator can read.
   */
  private async sendOrRelease<T>(ref: VonHalskyListingAttemptRef, send: () => Promise<T>): Promise<T> {
    try {
      return await send();
    } catch (error) {
      if (error instanceof VonHalskyAmbiguousWriteException) {
        throw error;
      }
      await this.attempts.release(ref).catch((releaseError: unknown) => {
        this.logger.warn(`A failed listing attempt was not released: ${(releaseError as Error).message}`);
      });
      if (
        error instanceof VonHalskyApiException &&
        error.statusCode < 500 &&
        !NOT_ABOUT_THE_OFFER.has(error.statusCode)
      ) {
        return rejectVonHalskyListing(toRejection(error), error.statusCode);
      }
      throw error;
    }
  }

  /** The offer exists by now, so a database problem must not fail the job and repeat the create. */
  private async recordAnswer(
    ref: VonHalskyListingAttemptRef,
    offerId: string,
    commandId: string | null,
  ): Promise<void> {
    try {
      await this.attempts.recordAnswer(ref, { offerId, commandId });
    } catch (error) {
      this.logger.warn(
        `The id of the InPost offer ${offerId} was not saved ` +
          `[connectionId=${this.connectionId}]: ${(error as Error).message}`,
      );
    }
  }

  private async readFailure(
    attempt: VonHalskyListingAttempt,
  ): Promise<OfferStatusReadResult['validationErrors'] | null> {
    if (attempt.commandId === null || ageOf(attempt) > COMMAND_LIFE_MS) {
      return null;
    }
    const command = await this.commands.read(attempt.commandId);
    if (command.state !== 'failed') {
      return null;
    }
    return command.reasons.length > 0
      ? command.reasons.map(({ field, message }) => ({
          code: 'LISTING_FAILED',
          message,
          ...(field === null ? {} : { field }),
        }))
      : [{ code: 'LISTING_FAILED', message: 'InPost did not create this offer and gave no reason' }];
  }
}

function ageOf(attempt: VonHalskyListingAttempt): number {
  return Date.now() - attempt.attemptedAt.getTime();
}

function isRecent(attempt: VonHalskyListingAttempt): boolean {
  return ageOf(attempt) <= VONHALSKY_HIDDEN_OFFER_MS;
}

/** InPost never changes the EAN of an offer, so a closed offer with another EAN sells another product. */
function canCarry(offer: VonHalskyOffer, { product }: VonHalskyOfferProposal): boolean {
  return offer.ean === null || product.ean === undefined || isSameVonHalskyEan(offer.ean, product.ean);
}

function readCommandId(answer: unknown): string | null {
  return readJsonText(readJsonObject(answer)?.commandId);
}

function refuseUnfinishedAttempt(): never {
  return rejectVonHalskyListing([
    {
      code: 'PREVIOUS_ATTEMPT_UNFINISHED',
      message:
        'InPost has not confirmed the previous attempt to list this product, so a new one could make a ' +
        'second offer. Try again in 15 minutes',
    },
  ]);
}

function toRejection(error: VonHalskyApiException): Parameters<typeof rejectVonHalskyListing>[0] {
  const code = error.errorCode ?? `HTTP_${error.statusCode}`;
  return error.details.length > 0
    ? error.details.map(({ field, detail }) => ({
        code,
        message: maskVonHalskyText(detail),
        ...(field === null ? {} : { field }),
      }))
    : [{ code, message: maskVonHalskyText(error.message) }];
}
