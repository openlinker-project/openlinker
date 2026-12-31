/**
 * InPost Von Halsky Claim Mapper
 *
 * Reads a claim, and turns it into core's `IncomingReturn` with a complaint.
 *
 * Status: like for a return, the stored status says how far the money is, for
 * example `APPROVED/DECLINED`. A claim without money is `APPROVED/REPAIR` or
 * `APPROVED/REPLACEMENT`, and InPost changes nothing on it after that.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/mappers
 */
import type { ComplaintRemedy, IncomingReturn } from '@openlinker/core/returns';

import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import { formatVonHalskyClaimId } from '../../domain/policies/vonhalsky-claim-id.policy';
import {
  readJsonInstant,
  readJsonMoney,
  readJsonObject,
  readJsonText,
} from '../../domain/policies/vonhalsky-json.policy';
import {
  VonHalskyResolutionValues,
  type VonHalskyClaim,
  type VonHalskyClaimHead,
  type VonHalskyResolution,
} from '../../domain/types/vonhalsky-claim.types';
import type { VonHalskyRefundDetail } from '../../domain/types/vonhalsky-order.types';
import { readVonHalskyReturnedProduct, toVonHalskyReturnLines } from './vonhalsky-return.mapper';

/** The stored statuses after which InPost changes nothing more. `REJECTED` is shared with a return. */
export const VONHALSKY_FINISHED_CLAIM_STATUSES = [
  'REJECTED',
  'APPROVED/REFUNDED',
  'APPROVED/REPAIR',
  'APPROVED/REPLACEMENT',
] as const;

const REMEDIES: Readonly<Record<VonHalskyResolution, ComplaintRemedy>> = {
  REFUND: 'refund',
  PARTIAL_REFUND: 'partial_refund',
  REPAIR: 'repair',
  REPLACEMENT: 'exchange',
};

export function isVonHalskyMoneyClaim({ resolution }: Pick<VonHalskyClaim, 'resolution'>): boolean {
  return resolution === 'REFUND' || resolution === 'PARTIAL_REFUND';
}

export function vonHalskyClaimRemedy(resolution: VonHalskyResolution): ComplaintRemedy {
  return REMEDIES[resolution];
}

export function readVonHalskyClaimHead(answer: unknown): VonHalskyClaimHead {
  const source = readJsonObject(answer);
  const claimId = readJsonText(source?.claimId);
  const orderId = readJsonText(readJsonObject(source?.relatedOrder)?.orderId);
  if (claimId === null || orderId === null) {
    throw new VonHalskyUnreadableAnswerException(`the claim ${claimId ?? ''} has no id or no order`);
  }
  return { claimId, orderId, createdAt: readJsonInstant(source?.createdAt) };
}

export function readVonHalskyClaim(answer: unknown): VonHalskyClaim {
  const head = readVonHalskyClaimHead(answer);
  const source = readJsonObject(answer);
  const state = readJsonText(source?.state);
  if (state === null) {
    throw new VonHalskyUnreadableAnswerException(`the claim ${head.claimId} has no state`);
  }
  const specification = readJsonObject(source?.specification);
  const money = readJsonObject(source?.financialClaim);
  const lines = Array.isArray(source?.orderLines) ? (source.orderLines as unknown[]) : [];
  return {
    ...head,
    displayId: readJsonText(source?.displayId),
    state,
    resolution:
      VonHalskyResolutionValues.find((value) => value === specification?.requestedResolution) ??
      null,
    decisionDueAt: readJsonInstant(source?.decisionDueDate) ?? readJsonInstant(source?.expiresAt),
    typeText: readJsonText(readJsonObject(specification?.claimType)?.description),
    description:
      readJsonText(specification?.issueDescription) ?? readJsonText(source?.claimDescription),
    products: lines.map(readVonHalskyReturnedProduct),
    value: readJsonMoney(source?.claimValue) ?? readJsonMoney(money?.claimValue),
    refundId: readJsonText(money?.refundId),
  };
}

function toRawStatus(claim: VonHalskyClaim, refund: VonHalskyRefundDetail | null): string {
  if (claim.state !== 'APPROVED') {
    return claim.state;
  }
  if (claim.resolution !== null && !isVonHalskyMoneyClaim(claim)) {
    return `${claim.state}/${claim.resolution}`;
  }
  return refund?.paymentStatus ? `${claim.state}/${refund.paymentStatus}` : claim.state;
}

/** @param refund the refund that InPost created for the claim, or null. */
export function toVonHalskyIncomingClaim(
  claim: VonHalskyClaim,
  refund: VonHalskyRefundDetail | null,
): IncomingReturn {
  const rawStatus = toRawStatus(claim, refund);
  const paidAt = refund?.paymentStatus === 'REFUNDED' ? refund.updatedAt : null;
  return {
    externalReturnId: formatVonHalskyClaimId(claim),
    externalOrderId: claim.orderId,
    ...(claim.displayId === null ? {} : { referenceNumber: claim.displayId }),
    rawStatus,
    createdAt: claim.createdAt ?? '',
    isTerminalAtSource: (VONHALSKY_FINISHED_CLAIM_STATUSES as readonly string[]).includes(rawStatus),
    ...(claim.state === 'REJECTED' ? { isDeclinedAtSource: true } : {}),
    ...(paidAt === null ? {} : { settledAtSource: { state: 'refunded', at: paidAt } }),
    complaint: {
      deadlineAt: claim.decisionDueAt,
      customerWants: claim.resolution === null ? null : REMEDIES[claim.resolution],
    },
    lines: toVonHalskyReturnLines(claim.products, {
      reasonId: null,
      reasonText: claim.typeText,
      comment: claim.description,
    }),
    raw: {
      displayId: claim.displayId,
      state: claim.state,
      requestedResolution: claim.resolution,
      claimValue: claim.value,
      refundId: claim.refundId,
      refundPaymentStatus: refund?.paymentStatus ?? null,
    },
  };
}
