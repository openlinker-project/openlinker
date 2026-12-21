/**
 * Mirakl Refund Store Repository
 *
 * TypeORM implementation of `MiraklRefundStorePort`. Plain class: the
 * integration module builds it from the TypeORM repositories for the two
 * entities.
 *
 * @module libs/integrations/mirakl/src/infrastructure/persistence/repositories
 * @implements {MiraklRefundStorePort}
 */
import { In, type Repository } from 'typeorm';
import type { MiraklRefundStorePort } from '../../../domain/ports/mirakl-refund-store.port';
import type {
  MiraklRefundAttempt,
  MiraklRefundAttemptClaim,
} from '../../../domain/types/mirakl-refund-store.types';
import { MiraklRefundAttemptOrmEntity } from '../entities/mirakl-refund-attempt.orm-entity';
import { MiraklSentLineRefundOrmEntity } from '../entities/mirakl-sent-line-refund.orm-entity';

export class MiraklRefundStoreRepository implements MiraklRefundStorePort {
  constructor(
    private readonly attempts: Repository<MiraklRefundAttemptOrmEntity>,
    private readonly sentLineRefunds: Repository<MiraklSentLineRefundOrmEntity>
  ) {}

  async findAttempt(connectionId: string, keyHash: string): Promise<MiraklRefundAttempt | null> {
    const row = await this.attempts.findOne({ where: { connectionId, keyHash } });
    return row ? toAttempt(row) : null;
  }

  async claimAttempt(connectionId: string, keyHash: string): Promise<MiraklRefundAttemptClaim> {
    const inserted = await this.attempts
      .createQueryBuilder()
      .insert()
      .into(MiraklRefundAttemptOrmEntity)
      .values({ connectionId, keyHash, state: 'sending', providerRefundId: null })
      .orIgnore()
      .returning(['keyHash'])
      .execute();
    const created = inserted.raw as unknown[];
    if (created.length > 0) {
      return { state: 'claimed' };
    }
    const existing = await this.findAttempt(connectionId, keyHash);
    // A row released between the insert and this read: treat as in progress,
    // the caller then refuses rather than sending a second time.
    return existing ?? { state: 'sending' };
  }

  async markAttemptSent(
    connectionId: string,
    keyHash: string,
    providerRefundId: string | null
  ): Promise<void> {
    await this.attempts.update({ connectionId, keyHash }, { state: 'sent', providerRefundId });
  }

  async releaseAttempt(connectionId: string, keyHash: string): Promise<void> {
    await this.attempts.delete({ connectionId, keyHash, state: 'sending' });
  }

  async recordSentLineRefunds(
    connectionId: string,
    lineRefundIds: readonly string[]
  ): Promise<void> {
    const ids = [...new Set(lineRefundIds)];
    if (ids.length === 0) return;
    await this.sentLineRefunds
      .createQueryBuilder()
      .insert()
      .into(MiraklSentLineRefundOrmEntity)
      .values(ids.map((lineRefundId) => ({ connectionId, lineRefundId })))
      .orIgnore()
      .execute();
  }

  async findSentLineRefunds(
    connectionId: string,
    lineRefundIds: readonly string[]
  ): Promise<ReadonlySet<string>> {
    const ids = [...new Set(lineRefundIds)];
    if (ids.length === 0) return new Set();
    const rows = await this.sentLineRefunds.find({
      select: ['lineRefundId'],
      where: { connectionId, lineRefundId: In(ids) },
    });
    return new Set(rows.map((row) => row.lineRefundId));
  }
}

function toAttempt(row: MiraklRefundAttemptOrmEntity): MiraklRefundAttempt {
  return row.state === 'sent'
    ? { state: 'sent', providerRefundId: row.providerRefundId }
    : { state: 'sending' };
}
