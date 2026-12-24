/**
 * Over-return guard (#4624)
 *
 * The one place that raises the units advised against an order line under the
 * over-return cap: recording a return, advising extra units on a line, and
 * adding a line to a return all go through it, so none of them can lift the
 * advised total above the units sold without the operator saying it is
 * deliberate.
 *
 * The cap is read-then-write (sum the advised units, then insert or grow a
 * line), so it is serialized per ORDER: the sum spans every return of the
 * order, and two operators on two different returns of one order would
 * otherwise both read the old sum and both pass.
 *
 * @module libs/core/src/returns/application/services
 */
import type { SyncLockPort } from '@openlinker/core/sync';

import type { ResolvableOrderLine } from '../../domain/domain-services/return-order-line-resolution.domain-service';
import { ReturnRecordRefusedError } from '../../domain/exceptions/return-record-refused.error';
import type { ReturnRepositoryPort } from '../../domain/ports/return-repository.port';
import { RETURN_CUSTODY_LOCK_TTL_MS } from './return-custody-lock';

export const returnCreateLockKey = (internalOrderId: string): string =>
  `return:create:order:${internalOrderId}`;

export interface OverReturnCap {
  internalOrderId: string;
  /** Units about to be advised, keyed by the order line they return. */
  adding: ReadonlyMap<string, number>;
  /** The order's lines, which carry the units sold. */
  orderLines: ReadonlyArray<ResolvableOrderLine & { name?: string }>;
  acknowledgeOverReturn?: boolean;
}

/**
 * Run `write` under the per-order lock, after refusing `over-returned` unless
 * acknowledged. The write must make its new units count (resolve the line)
 * before it returns, or a peer waiting on the lock reads the old sum.
 */
export async function withOverReturnCap<T>(
  deps: { lock: SyncLockPort; repository: Pick<ReturnRepositoryPort, 'sumAdvisedByOrderLine'> },
  cap: OverReturnCap,
  write: () => Promise<T>
): Promise<T> {
  const lockKey = returnCreateLockKey(cap.internalOrderId);
  const token = await deps.lock.acquire(lockKey, RETURN_CUSTODY_LOCK_TTL_MS);
  if (token === null) {
    throw new ReturnRecordRefusedError('contended');
  }
  try {
    if (cap.acknowledgeOverReturn !== true && cap.adding.size > 0) {
      const alreadyAdvised = await deps.repository.sumAdvisedByOrderLine(cap.internalOrderId);
      for (const [orderLineId, quantity] of cap.adding) {
        const orderLine = cap.orderLines.find((line) => line.id === orderLineId);
        const sold = orderLine?.quantity ?? 0;
        if ((alreadyAdvised.get(orderLineId) ?? 0) + quantity > sold) {
          throw new ReturnRecordRefusedError(
            'over-returned',
            orderLine?.name ?? orderLine?.sku ?? orderLineId
          );
        }
      }
    }
    return await write();
  } finally {
    await deps.lock.release(lockKey, token);
  }
}
