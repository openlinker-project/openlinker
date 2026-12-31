/**
 * InPost Von Halsky Return Decliner
 *
 * Rejects a return: `POST /returns/{id}/reject` with the id of a reason. InPost
 * tells the buyer. No money moves.
 *
 * InPost states no time of the rejection, so `declinedAt` stays null. The call
 * takes no comment. The operator's comment stays in OpenLinker.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import {
  ReturnDeclineInvalidRequestError,
  ReturnDeclineRejectedBySourceError,
  type ReturnDeclineCommand,
  type ReturnDeclineResult,
} from '@openlinker/core/returns';

import {
  describeVonHalskyReasons,
  findVonHalskyRejectReason,
  readVonHalskyDictionary,
} from '../../domain/policies/vonhalsky-reject-reason.policy';
import { describeVonHalskyWriteRefusal } from '../../domain/policies/vonhalsky-write-refusal.policy';
import { vonHalskyOrganizationPath, type IVonHalskyHttpClient } from '../http/vonhalsky-http-client.interface';
import type { VonHalskyReturnReader } from './vonhalsky-return-reader';

const REJECTED: ReturnDeclineResult = { declinedAt: null, rawStatus: 'REJECTED' };

export class VonHalskyReturnDecliner {
  constructor(
    private readonly organizationId: string,
    private readonly client: IVonHalskyHttpClient,
    private readonly returns: VonHalskyReturnReader,
  ) {}

  async declineReturn(command: ReturnDeclineCommand): Promise<ReturnDeclineResult> {
    const { externalReturnId } = command;
    const entries = readVonHalskyDictionary(
      await this.client.get('/v2/dictionaries/return-reject-reasons'),
    );
    const reason = findVonHalskyRejectReason(entries, command);
    if (reason === null) {
      throw new ReturnDeclineInvalidRequestError(
        externalReturnId,
        'reasonCode',
        `InPost has no reason "${command.reasonCode.trim() || (command.reason ?? '')}". ` +
          `Its reasons are: ${describeVonHalskyReasons(entries)}`,
      );
    }
    try {
      await this.client.post(
        vonHalskyOrganizationPath(
          this.organizationId,
          `/returns/${encodeURIComponent(externalReturnId)}/reject`,
          'v2',
        ),
        { rejectReasonId: reason.id },
      );
      return REJECTED;
    } catch (error) {
      const refusal = describeVonHalskyWriteRefusal(error);
      if (refusal === null) {
        throw error;
      }
      // The return can be rejected already, and then the operator has what they asked for.
      const current = await this.returns.readReturn(externalReturnId).catch(() => null);
      if (current?.status === 'REJECTED') {
        return REJECTED;
      }
      throw new ReturnDeclineRejectedBySourceError(externalReturnId, refusal);
    }
  }
}
