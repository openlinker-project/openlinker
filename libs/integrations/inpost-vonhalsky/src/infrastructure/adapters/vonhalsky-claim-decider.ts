/**
 * InPost Von Halsky Claim Decider
 *
 * The seller's one decision about a claim:
 *
 *   - `POST /claims/{id}/accept` with an amount. **This pays the buyer in the
 *     same call.** Only the refunding order source passes the function that sends
 *     it, so an ordinary connection cannot;
 *   - `POST /claims/{id}/accept-non-financial` for a repair or a replacement;
 *   - `POST /claims/{id}/reject` with the id of a reason. The message goes with
 *     it, and the buyer sees it.
 *
 * InPost ties the way to accept to what the buyer asked for, so another remedy
 * is refused here. It takes no message with an acceptance: the seller writes to
 * the buyer in another way.
 *
 * InPost has no idempotency key. Core claims the decision before the call and
 * keeps the claim after any error that is not a refusal, so each call is sent
 * once and every unclear answer throws.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { ComplaintDecisionCommand } from '@openlinker/core/orders';
import { ComplaintRefusedByChannelError } from '@openlinker/core/returns';

import { parseVonHalskyClaimId } from '../../domain/policies/vonhalsky-claim-id.policy';
import {
  describeVonHalskyReasons,
  findVonHalskyClaimRejectReason,
  readVonHalskyDictionary,
  type VonHalskyDictionaryEntry,
} from '../../domain/policies/vonhalsky-reject-reason.policy';
import { describeVonHalskyWriteRefusal } from '../../domain/policies/vonhalsky-write-refusal.policy';
import type { VonHalskyClaim } from '../../domain/types/vonhalsky-claim.types';
import type { VonHalskyMoney } from '../../domain/types/vonhalsky-order.types';
import { vonHalskyOrganizationPath, type IVonHalskyHttpClient } from '../http/vonhalsky-http-client.interface';
import { isVonHalskyMoneyClaim, vonHalskyClaimRemedy } from '../mappers/vonhalsky-claim.mapper';
import type { VonHalskyClaimReader } from './vonhalsky-claim-reader';
import { readVonHalskyRefundAmount } from './vonhalsky-refund-limit';

/** Sends the acceptance that pays the buyer. */
export type PayVonHalskyClaim = (claim: VonHalskyClaim, amount: VonHalskyMoney) => Promise<void>;

const REMEDY_NAMES = {
  refund: 'a refund',
  partial_refund: 'a partial refund',
  repair: 'a repair',
  exchange: 'a replacement',
} as const;

export class VonHalskyClaimDecider {
  constructor(
    private readonly organizationId: string,
    private readonly client: IVonHalskyHttpClient,
    private readonly claims: VonHalskyClaimReader,
    /** Null on a connection that must not send refunds. */
    private readonly pay: PayVonHalskyClaim | null,
  ) {}

  async listRejectReasons(): Promise<VonHalskyDictionaryEntry[]> {
    return readVonHalskyDictionary(await this.client.get('/v2/dictionaries/claim-reject-reasons'));
  }

  async decide(command: ComplaintDecisionCommand): Promise<void> {
    const key = parseVonHalskyClaimId(command.externalReturnId);
    if (key === null) {
      throw new ComplaintRefusedByChannelError('This is a return in InPost, not a claim');
    }
    const claim = await this.readBeforeWrite(() => this.claims.readClaim(key));
    if (claim.state !== 'NEW') {
      throw new ComplaintRefusedByChannelError(
        `InPost already has a decision about this claim (${claim.state}). It allows only one`,
      );
    }
    if (command.decision === 'reject') {
      return this.reject(claim, command);
    }
    if (command.decision === 'repair' || command.decision === 'exchange') {
      return this.acceptWithoutMoney(claim, command.decision);
    }
    return this.acceptWithMoney(claim, command);
  }

  private async reject(claim: VonHalskyClaim, command: ComplaintDecisionCommand): Promise<void> {
    const entries = await this.readBeforeWrite(() => this.listRejectReasons());
    const reason = findVonHalskyClaimRejectReason(entries, command.rejectReason);
    if (reason === null) {
      throw new ComplaintRefusedByChannelError(
        `Choose one of the reasons of InPost: ${describeVonHalskyReasons(entries)}`,
      );
    }
    await this.send(claim, 'reject', {
      rejectReasonId: reason.id,
      rejectReasonDescription: command.message,
    });
  }

  private async acceptWithoutMoney(
    claim: VonHalskyClaim,
    decision: 'repair' | 'exchange',
  ): Promise<void> {
    if (claim.resolution === null || vonHalskyClaimRemedy(claim.resolution) !== decision) {
      throw this.otherRemedy(claim);
    }
    await this.send(claim, 'accept-non-financial', undefined);
  }

  private async acceptWithMoney(
    claim: VonHalskyClaim,
    command: ComplaintDecisionCommand,
  ): Promise<void> {
    if (!isVonHalskyMoneyClaim(claim)) {
      throw this.otherRemedy(claim);
    }
    if (this.pay === null) {
      throw new ComplaintRefusedByChannelError(
        'Accepting this claim pays the buyer, and this connection does not send refunds to InPost. ' +
          'Accept the claim in the Merchant Portal, or turn on "Send refunds to InPost"',
      );
    }
    await this.pay(claim, readClaimAmount(claim, command));
  }

  private otherRemedy({ resolution }: VonHalskyClaim): ComplaintRefusedByChannelError {
    return new ComplaintRefusedByChannelError(
      resolution === null
        ? 'OpenLinker does not know what the buyer asks for. Decide this claim in the Merchant Portal'
        : `The buyer asks for ${REMEDY_NAMES[vonHalskyClaimRemedy(resolution)]}. InPost can only ` +
          'accept that, or reject the claim',
    );
  }

  /** Nothing was sent yet, so a failed read ends the decision without a doubt. */
  private async readBeforeWrite<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      throw new ComplaintRefusedByChannelError(
        `InPost could not be asked about this claim, so nothing was sent. ` +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  private async send(claim: VonHalskyClaim, action: string, body: unknown): Promise<void> {
    await sendVonHalskyClaimDecision(this.organizationId, this.client, claim, action, body);
  }
}

/** One call. A certain refusal becomes core's error, and everything else goes on as it is. */
export async function sendVonHalskyClaimDecision(
  organizationId: string,
  client: IVonHalskyHttpClient,
  { claimId }: VonHalskyClaim,
  action: string,
  body: unknown,
): Promise<unknown> {
  try {
    return await client.post(
      vonHalskyOrganizationPath(
        organizationId,
        `/claims/${encodeURIComponent(claimId)}/${action}`,
        'v2',
      ),
      body,
      { idempotent: false },
    );
  } catch (error) {
    const refusal = describeVonHalskyWriteRefusal(error);
    throw refusal === null ? error : new ComplaintRefusedByChannelError(refusal);
  }
}

/**
 * A full refund pays the value that InPost states for the claim. When the buyer
 * asked for a part, that value can be the part, so the seller must type the sum.
 */
function readClaimAmount(claim: VonHalskyClaim, command: ComplaintDecisionCommand): VonHalskyMoney {
  if (command.decision === 'partial_refund') {
    const amount =
      command.partialRefund === undefined ? null : readVonHalskyRefundAmount(command.partialRefund);
    if (amount === null) {
      throw new ComplaintRefusedByChannelError('Enter an amount that InPost can refund');
    }
    return amount;
  }
  if (claim.resolution !== 'REFUND') {
    throw new ComplaintRefusedByChannelError(
      'The buyer asks for a part of the price. Choose a price reduction and enter the amount',
    );
  }
  if (claim.value === null || claim.value.amount <= 0) {
    throw new ComplaintRefusedByChannelError(
      'InPost does not state how much this claim is worth. Choose a price reduction and enter the amount',
    );
  }
  return claim.value;
}
