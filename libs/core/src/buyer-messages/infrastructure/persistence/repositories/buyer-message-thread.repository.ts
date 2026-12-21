/**
 * Buyer Message Thread Repository (#3608)
 *
 * @module libs/core/src/buyer-messages/infrastructure/persistence/repositories
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, type SelectQueryBuilder } from 'typeorm';

import type { BuyerMessageThreadRepositoryPort } from '../../../domain/ports/buyer-message-thread-repository.port';
import {
  BuyerInboxFilterValues,
  type BuyerInboxFilter,
  type BuyerThreadPage,
  type BuyerInboxQuery,
  type BuyerMessageAuthor,
  type BuyerThreadKind,
  type BuyerThreadRecord,
  type BuyerThreadRecordInput,
} from '../../../domain/types/buyer-message.types';
import { BuyerMessageThreadOrmEntity } from '../entities/buyer-message-thread.orm-entity';

const AWAITING = `(t."unread" = false AND t."closed" = false AND t."lastMessageAuthor" = 'buyer')`;

@Injectable()
export class BuyerMessageThreadRepository implements BuyerMessageThreadRepositoryPort {
  constructor(
    @InjectRepository(BuyerMessageThreadOrmEntity)
    private readonly orm: Repository<BuyerMessageThreadOrmEntity>
  ) {}

  async upsertFromSource(i: BuyerThreadRecordInput): Promise<BuyerThreadRecord> {
    // A thread the operator opened after its last message stays read whatever the channel says.
    const rows = (await this.orm.query(
      `INSERT INTO "buyer_message_threads" (
         "connectionId","externalThreadId","kind","internalOrderId","externalOrderId","offerExternalId","offerTitle",
         "subject","buyerLabel","lastMessageAt","lastMessageAuthor","lastMessagePreview","unread","claimStatus",
         "claimReplyDeadlineAt","closed","channelUrl")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       ON CONFLICT ("connectionId","externalThreadId") DO UPDATE SET
         "kind" = EXCLUDED."kind",
         "internalOrderId" = COALESCE(EXCLUDED."internalOrderId", "buyer_message_threads"."internalOrderId"),
         "externalOrderId" = COALESCE(EXCLUDED."externalOrderId", "buyer_message_threads"."externalOrderId"),
         "offerExternalId" = EXCLUDED."offerExternalId",
         "offerTitle" = EXCLUDED."offerTitle",
         "subject" = EXCLUDED."subject",
         "buyerLabel" = EXCLUDED."buyerLabel",
         "lastMessageAt" = EXCLUDED."lastMessageAt",
         "lastMessageAuthor" = EXCLUDED."lastMessageAuthor",
         "lastMessagePreview" = EXCLUDED."lastMessagePreview",
         "unread" = EXCLUDED."unread" AND ("buyer_message_threads"."readAt" IS NULL
           OR EXCLUDED."lastMessageAt" IS NULL OR EXCLUDED."lastMessageAt" > "buyer_message_threads"."readAt"),
         "claimStatus" = EXCLUDED."claimStatus",
         "claimReplyDeadlineAt" = EXCLUDED."claimReplyDeadlineAt",
         "closed" = EXCLUDED."closed",
         "channelUrl" = EXCLUDED."channelUrl",
         "updatedAt" = now()
       RETURNING *`,
      [
        i.connectionId,
        i.externalThreadId,
        i.kind,
        i.internalOrderId,
        i.externalOrderId,
        i.offerExternalId,
        i.offerTitle,
        i.subject,
        i.buyerLabel,
        i.lastMessageAt,
        i.lastMessageAuthor,
        i.lastMessagePreview,
        i.unreadAtSource,
        i.claimStatus,
        i.claimReplyDeadlineAt,
        i.closed,
        i.channelUrl,
      ]
    )) as BuyerMessageThreadOrmEntity[];
    return this.toDomain(rows[0]);
  }

  async findById(id: string): Promise<BuyerThreadRecord | null> {
    const row = await this.orm.findOne({ where: { id } });
    return row ? this.toDomain(row) : null;
  }

  async findByOrder(internalOrderId: string): Promise<BuyerThreadRecord[]> {
    const rows = await this.orm.find({
      where: { internalOrderId },
      order: { lastMessageAt: 'DESC' },
    });
    return rows.map((r) => this.toDomain(r));
  }

  async findInbox(q: BuyerInboxQuery): Promise<BuyerThreadPage> {
    const base = (): SelectQueryBuilder<BuyerMessageThreadOrmEntity> => {
      const qb = this.orm.createQueryBuilder('t');
      if (q.connectionId) qb.andWhere('t."connectionId" = :cid', { cid: q.connectionId });
      return qb;
    };
    const page = base();
    this.applyFilter(page, q.filter);
    const [rows, total] = await page
      .orderBy('t."lastMessageAt"', 'DESC', 'NULLS LAST')
      .skip(q.offset)
      .take(q.limit)
      .getManyAndCount();
    const raw = await base()
      .select('COUNT(*)::int', 'all')
      .addSelect('COUNT(*) FILTER (WHERE t."unread")::int', 'unread')
      .addSelect(`COUNT(*) FILTER (WHERE ${AWAITING})::int`, 'awaiting')
      .addSelect(`COUNT(*) FILTER (WHERE t."kind" = 'claim' AND t."closed" = false)::int`, 'claim')
      .getRawOne<Record<BuyerInboxFilter, number>>();
    const counts = Object.fromEntries(
      BuyerInboxFilterValues.map((f) => [f, Number(raw?.[f] ?? 0)])
    ) as Record<BuyerInboxFilter, number>;
    return { items: rows.map((r) => this.toDomain(r)), total, counts };
  }

  async markRead(id: string, userId: string | null, at: Date): Promise<void> {
    await this.orm.update({ id }, { unread: false, readAt: at, readByUserId: userId });
  }

  async recordSellerReply(id: string, at: Date): Promise<void> {
    await this.orm.update(
      { id },
      { unread: false, readAt: at, lastMessageAt: at, lastMessageAuthor: 'seller' }
    );
  }

  async countUnreadForOrder(internalOrderId: string): Promise<number> {
    return this.orm.count({ where: { internalOrderId, unread: true } });
  }

  async findOrphanOrderIds(connectionId: string, since: Date, limit: number): Promise<string[]> {
    const rows = await this.orm
      .createQueryBuilder('t')
      .select('t."externalOrderId"', 'externalOrderId')
      .addSelect('MAX(t."lastMessageAt")', 'last')
      .where('t."connectionId" = :connectionId', { connectionId })
      .andWhere('t."internalOrderId" IS NULL')
      .andWhere('t."externalOrderId" IS NOT NULL')
      .andWhere('COALESCE(t."lastMessageAt", t."createdAt") >= :since', { since })
      .groupBy('t."externalOrderId"')
      .orderBy('last', 'DESC', 'NULLS LAST')
      .limit(limit)
      .getRawMany<{ externalOrderId: string }>();
    return rows.map((r) => r.externalOrderId);
  }

  async linkOrder(
    connectionId: string,
    externalOrderId: string,
    internalOrderId: string
  ): Promise<number> {
    const result = await this.orm
      .createQueryBuilder()
      .update(BuyerMessageThreadOrmEntity)
      .set({ internalOrderId })
      .where('"connectionId" = :connectionId', { connectionId })
      .andWhere('"externalOrderId" = :externalOrderId', { externalOrderId })
      .andWhere('"internalOrderId" IS NULL')
      .execute();
    return result.affected ?? 0;
  }

  private applyFilter(
    qb: SelectQueryBuilder<BuyerMessageThreadOrmEntity>,
    f: BuyerInboxFilter
  ): void {
    if (f === 'unread') qb.andWhere('t."unread" = true');
    else if (f === 'awaiting') qb.andWhere(AWAITING);
    else if (f === 'claim') qb.andWhere(`t."kind" = 'claim' AND t."closed" = false`);
  }

  private toDomain(r: BuyerMessageThreadOrmEntity): BuyerThreadRecord {
    const author = r.lastMessageAuthor as BuyerMessageAuthor | null;
    return {
      id: r.id,
      connectionId: r.connectionId,
      externalThreadId: r.externalThreadId,
      kind: r.kind as BuyerThreadKind,
      internalOrderId: r.internalOrderId,
      externalOrderId: r.externalOrderId,
      offerExternalId: r.offerExternalId,
      offerTitle: r.offerTitle,
      subject: r.subject,
      buyerLabel: r.buyerLabel,
      lastMessageAt: r.lastMessageAt ? new Date(r.lastMessageAt) : null,
      lastMessageAuthor: author,
      lastMessagePreview: r.lastMessagePreview,
      unreadAtSource: r.unread,
      unread: r.unread,
      awaitingReply: !r.unread && !r.closed && author === 'buyer',
      claimStatus: r.claimStatus,
      claimReplyDeadlineAt: r.claimReplyDeadlineAt ? new Date(r.claimReplyDeadlineAt) : null,
      closed: r.closed,
      channelUrl: r.channelUrl,
      readAt: r.readAt ? new Date(r.readAt) : null,
      createdAt: new Date(r.createdAt),
      updatedAt: new Date(r.updatedAt),
    };
  }
}
