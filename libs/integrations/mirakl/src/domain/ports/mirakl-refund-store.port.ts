/**
 * Mirakl Refund Store Port
 *
 * Persistence for the refund state the executor and the reader share
 * (`mirakl_refund_attempts`, `mirakl_sent_line_refunds`). The state lives in
 * Postgres, not in the host cache: a flushed cache must not let a refund be
 * sent twice or a sent refund be recorded a second time.
 *
 * @module libs/integrations/mirakl/src/domain/ports
 */
import type {
  MiraklRefundAttempt,
  MiraklRefundAttemptClaim,
} from '../types/mirakl-refund-store.types';

export interface MiraklRefundStorePort {
  /** The stored state of a refund key, or `null` when it was never claimed. */
  findAttempt(connectionId: string, keyHash: string): Promise<MiraklRefundAttempt | null>;

  /**
   * Claim a refund key as being sent, in one conditional insert. Answers
   * `claimed` when this call created the row, else the state already stored.
   */
  claimAttempt(connectionId: string, keyHash: string): Promise<MiraklRefundAttemptClaim>;

  /** Record that the refund under this key was sent. */
  markAttemptSent(
    connectionId: string,
    keyHash: string,
    providerRefundId: string | null
  ): Promise<void>;

  /** Free a key still marked as being sent: the refund was not written. */
  releaseAttempt(connectionId: string, keyHash: string): Promise<void>;

  /** Remember line refunds OpenLinker created. Ids already stored are kept. */
  recordSentLineRefunds(connectionId: string, lineRefundIds: readonly string[]): Promise<void>;

  /** The ids from `lineRefundIds` that OpenLinker created. */
  findSentLineRefunds(
    connectionId: string,
    lineRefundIds: readonly string[]
  ): Promise<ReadonlySet<string>>;
}
