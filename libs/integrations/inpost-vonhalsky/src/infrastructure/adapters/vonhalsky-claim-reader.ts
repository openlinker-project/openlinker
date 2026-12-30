/**
 * InPost Von Halsky Claim Reader
 *
 * Every read of claims, for the order source. Claims send no events, so each
 * poll reads every page of the claims that wait for a decision (`NEW`). Core
 * lets each id through once, so a repeat costs nothing.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { IncomingReturn, ReturnFeedItem } from '@openlinker/core/returns';
import { Logger } from '@openlinker/shared/logging';

import { formatVonHalskyClaimId } from '../../domain/policies/vonhalsky-claim-id.policy';
import { mapVonHalskyRecords, readVonHalskyPageTotal } from '../../domain/policies/vonhalsky-page.policy';
import type { VonHalskyClaim, VonHalskyClaimKey } from '../../domain/types/vonhalsky-claim.types';
import { vonHalskyOrganizationPath, type IVonHalskyHttpClient } from '../http/vonhalsky-http-client.interface';
import {
  readVonHalskyClaim,
  readVonHalskyClaimHead,
  toVonHalskyIncomingClaim,
} from '../mappers/vonhalsky-claim.mapper';
import type { VonHalskyRefundReader } from './vonhalsky-refund-reader';

const PAGE_SIZE = 30;

/** 3 000 claims that wait for a decision. The rest comes in after these are decided. */
const MAX_PAGES = 100;

export class VonHalskyClaimReader {
  private readonly logger = new Logger(VonHalskyClaimReader.name);

  constructor(
    private readonly connectionId: string,
    private readonly organizationId: string,
    private readonly client: IVonHalskyHttpClient,
    private readonly refunds: VonHalskyRefundReader,
  ) {}

  async listWaiting(): Promise<ReturnFeedItem[]> {
    const items = new Map<string, ReturnFeedItem>();
    for (let request = 0; request < MAX_PAGES; request += 1) {
      const offset = request * PAGE_SIZE;
      const page = await this.client.get(
        vonHalskyOrganizationPath(this.organizationId, '/claims', 'v2'),
        { states: 'NEW', limit: PAGE_SIZE, offset },
      );
      const { records, skipped } = mapVonHalskyRecords(page, readVonHalskyClaimHead);
      for (const row of skipped) {
        this.logger.error(
          `An InPost Von Halsky claim cannot be read and is not imported ` +
            `[connectionId=${this.connectionId}]: ${row.reason}`,
        );
      }
      for (const claim of records) {
        const id = formatVonHalskyClaimId(claim);
        items.set(id, {
          externalReturnId: id,
          externalOrderId: claim.orderId,
          occurredAt: claim.createdAt ?? '',
          eventKey: id,
        });
      }
      const rows = records.length + skipped.length;
      const total = readVonHalskyPageTotal(page);
      if (rows === 0 || (total === null ? rows < PAGE_SIZE : offset + rows >= total)) {
        return [...items.values()];
      }
    }
    this.logger.warn(
      `InPost Von Halsky lists more than ${MAX_PAGES * PAGE_SIZE} claims, so the rest is read ` +
        `later [connectionId=${this.connectionId}]`,
    );
    return [...items.values()];
  }

  async readClaim({ orderId, claimId }: VonHalskyClaimKey): Promise<VonHalskyClaim> {
    return readVonHalskyClaim(
      await this.client.get(
        vonHalskyOrganizationPath(
          this.organizationId,
          `/orders/${encodeURIComponent(orderId)}/claims/${encodeURIComponent(claimId)}`,
          'v2',
        ),
      ),
    );
  }

  async readIncomingReturn(key: VonHalskyClaimKey): Promise<IncomingReturn> {
    const claim = await this.readClaim(key);
    const refund = claim.refundId === null ? null : await this.refunds.readRefund(claim.refundId);
    return toVonHalskyIncomingClaim(claim, refund);
  }
}
