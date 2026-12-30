/**
 * InPost Von Halsky Claim Payer
 *
 * Accepts a claim with an amount: `POST /claims/{id}/accept`. **InPost pays the
 * buyer in the same call.** It is used only on a connection with
 * `refundsThroughInpost: true`, and only for an operator's decision.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import { ComplaintRefusedByChannelError } from '@openlinker/core/returns';
import { Logger } from '@openlinker/shared/logging';

import { readJsonObject, readJsonText } from '../../domain/policies/vonhalsky-json.policy';
import type { IVonHalskyHttpClient } from '../http/vonhalsky-http-client.interface';
import { sendVonHalskyClaimDecision, type PayVonHalskyClaim } from './vonhalsky-claim-decider';
import { findVonHalskyOverpayment } from './vonhalsky-refund-limit';
import type { VonHalskyRefundReader } from './vonhalsky-refund-reader';

export function createVonHalskyClaimPayer(
  connectionId: string,
  organizationId: string,
  client: IVonHalskyHttpClient,
  refunds: VonHalskyRefundReader,
): PayVonHalskyClaim {
  const logger = new Logger('VonHalskyClaimPayer');
  return async (claim, amount) => {
    let problem: string | null;
    try {
      problem = await findVonHalskyOverpayment(
        organizationId,
        client,
        refunds,
        claim.orderId,
        amount,
      );
    } catch (error) {
      problem =
        'InPost could not be asked about this order, so nothing was sent. ' +
        (error instanceof Error ? error.message : String(error));
    }
    if (problem !== null) {
      throw new ComplaintRefusedByChannelError(problem);
    }
    const answer = await sendVonHalskyClaimDecision(organizationId, client, claim, 'accept', {
      refundAmount: amount,
    });
    // The decision is made, and the hourly read shows the refund. The id is only for the log.
    const refundId = readJsonText(readJsonObject(answer)?.refundId);
    logger.log(
      `Accepted the InPost Von Halsky claim ${claim.claimId} with ${amount.amount.toFixed(2)} ` +
        `${amount.currency} [connectionId=${connectionId}, refundId=${refundId ?? 'not stated'}]`,
    );
  };
}
