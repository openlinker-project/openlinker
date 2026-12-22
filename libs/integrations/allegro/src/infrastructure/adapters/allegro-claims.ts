/**
 * Allegro claims as complaints (#4624 E4): `/sale/issues` of type CLAIM.
 * Discussions (type DISPUTE) come in through the same feed as returns in
 * dispute: no complaint term, the status (DISPUTE_ONGOING, ...) is what puts
 * them on the "W sporze" tab, and the reply goes through the issue chat.
 *
 * A claim is OpenLinker's complaint keyed `issue:{id}`, so it never collides
 * with a customer return's UUID. Read and write go through the beta media type.
 *
 * - Feed: every claim the issue list reports, keyed `issue:{id}:{status}`, so
 *   job dedup lets the same claim through once per status it reaches.
 * - Answer "does the item come back": `POST /sale/issues/{id}/message` with
 *   the RETURN_* message type (developer.allegro.pl, "Dyskusje i reklamacje").
 * - Decide: `POST /sale/issues/{id}/status` with ACCEPTED_* / REJECTED_*.
 *
 * Deadline effect: `decisionDueDate` is the statutory term to accept or reject
 * (PL: an unanswered complaint counts as accepted), so `deemed-accepted`.
 *
 * @module libs/integrations/allegro/src/infrastructure/adapters
 */
import type {
  ComplaintDecisionCommand,
  ComplaintItemReturnCommand,
} from '@openlinker/core/orders';
import {
  ComplaintRefusedByChannelError,
  type ComplaintItemReturn,
  type ComplaintRemedy,
  type IncomingReturn,
  type ReturnFeedItem,
} from '@openlinker/core/returns';

import { AllegroApiException } from '../../domain/exceptions/allegro-api.exception';
import type { IAllegroHttpClient } from '../http/allegro-http-client.interface';

export const ALLEGRO_CLAIM_ID_PREFIX = 'issue:';
const BETA_V1 = 'application/vnd.allegro.beta.v1+json';
const HEADERS = { Accept: BETA_V1, 'Content-Type': BETA_V1 };

/** Allegro's reject statuses, opaque to core; the operator picks one. */
export const ALLEGRO_CLAIM_REJECT_REASONS = [
  'REJECTED_PRODUCT_CONFORMS_TO_CONTRACT',
  'REJECTED_PRODUCT_DAMAGED_BY_USER',
  'REJECTED_MINOR_DEFECT',
  'REJECTED_PRODUCT_NOT_RETURNED',
  'REJECTED_ADDITIONAL_REQUIREMENTS_NOT_COMPLETED',
  'REJECTED_OTHER',
] as const;

const CLOSED_CLAIM_STATUSES = ['CLAIM_ACCEPTED', 'CLAIM_REJECTED', 'CLAIM_CLOSED', 'DISPUTE_CLOSED'];
const ISSUE_TYPES = ['CLAIM', 'DISPUTE'] as const;

interface AllegroClaimWire {
  id?: string;
  type?: string;
  referenceNumber?: string;
  decisionDueDate?: string | null;
  openedDate?: string;
  checkoutForm?: { id?: string };
  currentState?: { status?: string; statusDueDate?: string | null };
  expectations?: Array<{ name?: string }>;
  offer?: { id?: string; quantity?: number };
  reason?: { type?: string; description?: string | null };
}

const REMEDY: Record<string, ComplaintRemedy> = {
  REPAIR: 'repair',
  EXCHANGE: 'exchange',
  REFUND: 'refund',
  PARTIAL_REFUND: 'partial_refund',
};

const ITEM_RETURN_TYPE: Record<ComplaintItemReturn, string> = {
  // Allegro's own free return is the buyer's to start; the seller only says "send it back".
  free_label: 'RETURN_REQUIRED_CUSTOM',
  seller_label: 'RETURN_REQUIRED_SELLER_LABEL',
  custom: 'RETURN_REQUIRED_CUSTOM',
  not_required: 'RETURN_NOT_REQUIRED',
};

const ACCEPT_STATUS: Record<ComplaintRemedy, string> = {
  repair: 'ACCEPTED_REPAIR',
  exchange: 'ACCEPTED_EXCHANGE',
  refund: 'ACCEPTED_REFUND',
  partial_refund: 'ACCEPTED_PARTIAL_REFUND',
};

export async function listAllegroClaimFeedItems(http: IAllegroHttpClient): Promise<ReturnFeedItem[]> {
  const issues: AllegroClaimWire[] = [];
  for (const type of ISSUE_TYPES) {
    const response = await http.get<{ issues?: AllegroClaimWire[] }>('/sale/issues', {
      queryParams: { type, limit: 100 },
      headers: { Accept: BETA_V1 },
    });
    issues.push(...(response.data.issues ?? []).filter((issue) => issue.type === type));
  }
  return issues.flatMap((claim) =>
    typeof claim.id === 'string' && claim.id !== ''
      ? [
          {
            externalReturnId: `${ALLEGRO_CLAIM_ID_PREFIX}${claim.id}`,
            externalOrderId: claim.checkoutForm?.id ?? null,
            occurredAt: claim.openedDate ?? '',
            eventKey: `${ALLEGRO_CLAIM_ID_PREFIX}${claim.id}:${claim.currentState?.status ?? ''}`,
            raw: claim,
          },
        ]
      : [],
  );
}

export async function getAllegroClaim(http: IAllegroHttpClient, externalReturnId: string): Promise<IncomingReturn> {
  const id = claimId(externalReturnId);
  const response = await http.get<AllegroClaimWire>(`/sale/issues/${encodeURIComponent(id)}`, {
    headers: { Accept: BETA_V1 },
  });
  return toIncomingClaim(response.data);
}

export function toIncomingClaim(wire: AllegroClaimWire): IncomingReturn {
  const status = wire.currentState?.status ?? '';
  const wants = wire.expectations?.map((e) => REMEDY[e.name ?? '']).find((r) => r !== undefined) ?? null;
  return {
    externalReturnId: `${ALLEGRO_CLAIM_ID_PREFIX}${wire.id ?? ''}`,
    externalOrderId: wire.checkoutForm?.id ?? null,
    ...(wire.referenceNumber ? { referenceNumber: wire.referenceNumber } : {}),
    rawStatus: status,
    createdAt: wire.openedDate ?? '',
    isTerminalAtSource: CLOSED_CLAIM_STATUSES.includes(status),
    // A discussion has no statutory term to decide by: it is a return in dispute, not a complaint.
    ...(wire.type === 'DISPUTE'
      ? {}
      : {
          complaint: {
            deadlineAt: wire.decisionDueDate ?? wire.currentState?.statusDueDate ?? null,
            deadlineEffect: 'deemed-accepted' as const,
            customerWants: wants,
          },
        }),
    lines: [
      {
        ...(wire.offer?.id ? { offerId: wire.offer.id } : {}),
        quantity: typeof wire.offer?.quantity === 'number' ? wire.offer.quantity : 1,
        ...(wire.reason?.type ? { reasonRaw: wire.reason.type } : {}),
        ...(wire.reason?.description?.trim() ? { buyerComment: wire.reason.description.trim() } : {}),
      },
    ],
    raw: wire,
  };
}

export async function answerAllegroClaimItemReturn(
  http: IAllegroHttpClient,
  command: ComplaintItemReturnCommand,
): Promise<void> {
  await refusing(() =>
    http.post(
      `/sale/issues/${encodeURIComponent(claimId(command.externalReturnId))}/message`,
      { text: command.message, type: ITEM_RETURN_TYPE[command.itemReturn] },
      { headers: HEADERS },
    ),
  );
}

export async function decideAllegroClaim(http: IAllegroHttpClient, command: ComplaintDecisionCommand): Promise<void> {
  const status =
    command.decision === 'reject'
      ? (ALLEGRO_CLAIM_REJECT_REASONS as readonly string[]).includes(command.rejectReason ?? '')
        ? (command.rejectReason as string)
        : 'REJECTED_OTHER'
      : ACCEPT_STATUS[command.decision];
  await refusing(() =>
    http.post(
      `/sale/issues/${encodeURIComponent(claimId(command.externalReturnId))}/status`,
      {
        status,
        message: command.message,
        ...(command.decision === 'partial_refund' && command.partialRefund
          ? { partialRefund: command.partialRefund }
          : {}),
      },
      { headers: HEADERS },
    ),
  );
}

export function isAllegroClaimId(externalReturnId: string): boolean {
  return externalReturnId.startsWith(ALLEGRO_CLAIM_ID_PREFIX);
}

function claimId(externalReturnId: string): string {
  return externalReturnId.slice(ALLEGRO_CLAIM_ID_PREFIX.length);
}

/** A 4xx is Allegro saying no: carry its words. Anything else stays a fault. */
async function refusing(call: () => Promise<unknown>): Promise<void> {
  try {
    await call();
  } catch (error) {
    if (error instanceof AllegroApiException && error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500) {
      const words = (error.allegroErrors ?? [])
        .map((e) => e.userMessage ?? e.message ?? e.code)
        .filter((m): m is string => typeof m === 'string' && m !== '');
      throw new ComplaintRefusedByChannelError(words.length > 0 ? words.join('; ') : error.message);
    }
    throw error;
  }
}
