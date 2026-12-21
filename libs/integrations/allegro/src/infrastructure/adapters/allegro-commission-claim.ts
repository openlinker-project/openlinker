/**
 * Allegro commission refund claim (#4624 E2, #2379)
 *
 * `POST /order/refund-claims` with `{lineItem: {id}, quantity}` files the
 * seller's claim for the commission of a returned item (SPIKE-2375). The create
 * answers only `{id}`, so the status is read back with
 * `GET /order/refund-claims/{id}` and kept verbatim.
 *
 * A second claim for the same line is a 422 `ClaimExistsException` (it fires
 * even against a REJECTED claim). That is the "already claimed" answer: the
 * intent is satisfied and a retry cannot help, so it is a result, not an error.
 * The 422 names no claim id, and the list endpoint cannot filter by line, so
 * the id stays unknown there. Any other 4xx is a refusal in Allegro's words; a
 * 5xx or a transport error throws, because the claim may exist.
 *
 * @module libs/integrations/allegro/src/infrastructure/adapters
 */
import type {
  CommissionRefundClaimCommand,
  CommissionRefundClaimResult,
} from '@openlinker/core/orders';

import { AllegroApiException } from '../../domain/exceptions/allegro-api.exception';
import type { IAllegroHttpClient } from '../http/allegro-http-client.interface';

const CLAIM_EXISTS = 'ClaimExistsException';

export async function claimAllegroCommissionRefund(
  http: IAllegroHttpClient,
  command: CommissionRefundClaimCommand
): Promise<CommissionRefundClaimResult> {
  let claimId: string;
  try {
    const created = await http.post<{ id?: string }>('/order/refund-claims', {
      lineItem: { id: command.sourceOrderLineId },
      quantity: command.quantity,
    });
    claimId = created.data.id ?? '';
  } catch (error) {
    if (
      error instanceof AllegroApiException &&
      (error.statusCode ?? 0) >= 400 &&
      (error.statusCode ?? 0) < 500
    ) {
      const words =
        error.allegroErrors
          ?.map((e) => e.userMessage || e.message)
          .filter(Boolean)
          .join('; ') || error.message;
      const exists =
        error.allegroErrors?.some((e) => e.code === CLAIM_EXISTS) === true ||
        (error.responseBody ?? '').includes(CLAIM_EXISTS);
      return {
        outcome: exists ? 'already-claimed' : 'refused',
        claimId: null,
        status: null,
        message: words,
      };
    }
    throw error;
  }
  if (claimId === '') {
    return { outcome: 'filed', claimId: null, status: null, message: null };
  }
  try {
    const read = await http.get<{ status?: string }>(
      `/order/refund-claims/${encodeURIComponent(claimId)}`
    );
    return { outcome: 'filed', claimId, status: read.data.status ?? null, message: null };
  } catch {
    // Filed: only the status read failed. The next read fills it in.
    return { outcome: 'filed', claimId, status: null, message: null };
  }
}
