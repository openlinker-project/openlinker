/**
 * In-memory Mirakl Refund Store
 *
 * A `MiraklRefundStorePort` for unit tests. `claimAttempt` behaves like the
 * conditional insert: only the first claim of a key wins.
 *
 * @module libs/integrations/mirakl/src/infrastructure/adapters/__tests__
 */
import type { MiraklRefundStorePort } from '../../../domain/ports/mirakl-refund-store.port';
import type {
  MiraklRefundAttempt,
  MiraklRefundAttemptClaim,
} from '../../../domain/types/mirakl-refund-store.types';

export class InMemoryMiraklRefundStore implements MiraklRefundStorePort {
  readonly attempts = new Map<string, MiraklRefundAttempt>();
  readonly sentLineRefunds = new Set<string>();

  findAttempt(connectionId: string, keyHash: string): Promise<MiraklRefundAttempt | null> {
    return Promise.resolve(this.attempts.get(`${connectionId}:${keyHash}`) ?? null);
  }

  claimAttempt(connectionId: string, keyHash: string): Promise<MiraklRefundAttemptClaim> {
    const key = `${connectionId}:${keyHash}`;
    const existing = this.attempts.get(key);
    if (existing) {
      return Promise.resolve(existing);
    }
    this.attempts.set(key, { state: 'sending' });
    return Promise.resolve({ state: 'claimed' });
  }

  markAttemptSent(
    connectionId: string,
    keyHash: string,
    providerRefundId: string | null
  ): Promise<void> {
    this.attempts.set(`${connectionId}:${keyHash}`, { state: 'sent', providerRefundId });
    return Promise.resolve();
  }

  releaseAttempt(connectionId: string, keyHash: string): Promise<void> {
    const key = `${connectionId}:${keyHash}`;
    if (this.attempts.get(key)?.state === 'sending') {
      this.attempts.delete(key);
    }
    return Promise.resolve();
  }

  recordSentLineRefunds(connectionId: string, lineRefundIds: readonly string[]): Promise<void> {
    for (const id of lineRefundIds) {
      this.sentLineRefunds.add(`${connectionId}:${id}`);
    }
    return Promise.resolve();
  }

  findSentLineRefunds(
    connectionId: string,
    lineRefundIds: readonly string[]
  ): Promise<ReadonlySet<string>> {
    return Promise.resolve(
      new Set(lineRefundIds.filter((id) => this.sentLineRefunds.has(`${connectionId}:${id}`)))
    );
  }
}
