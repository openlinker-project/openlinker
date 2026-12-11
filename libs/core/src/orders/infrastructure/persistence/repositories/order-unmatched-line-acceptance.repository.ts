/**
 * Order Unmatched Line Acceptance Repository (#4461)
 *
 * TypeORM implementation of {@link UnmatchedLineAcceptanceRepositoryPort}.
 *
 * @module libs/core/src/orders/infrastructure/persistence/repositories
 * @implements {UnmatchedLineAcceptanceRepositoryPort}
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { UnmatchedLineAcceptanceRepositoryPort } from '../../../domain/ports/unmatched-line-acceptance-repository.port';
import type { UnmatchedLineAcceptance } from '../../../domain/types/unmatched-line-acceptance.types';
import { OrderUnmatchedLineAcceptanceOrmEntity } from '../entities/order-unmatched-line-acceptance.orm-entity';

@Injectable()
export class OrderUnmatchedLineAcceptanceRepository implements UnmatchedLineAcceptanceRepositoryPort {
  constructor(
    @InjectRepository(OrderUnmatchedLineAcceptanceOrmEntity)
    private readonly repository: Repository<OrderUnmatchedLineAcceptanceOrmEntity>
  ) {}

  async findByOrderId(internalOrderId: string): Promise<UnmatchedLineAcceptance[]> {
    const rows = await this.repository.find({
      where: { internalOrderId },
      order: { lineId: 'ASC' },
    });
    return rows.map((row) => this.toDomain(row));
  }

  async upsertMany(rows: readonly UnmatchedLineAcceptance[]): Promise<void> {
    if (rows.length === 0) return;
    await this.repository.upsert(
      rows.map((row) => this.toOrm(row)),
      ['internalOrderId', 'lineId']
    );
  }

  async deleteByOrderId(internalOrderId: string): Promise<number> {
    const result = await this.repository.delete({ internalOrderId });
    return result.affected ?? 0;
  }

  private toDomain(row: OrderUnmatchedLineAcceptanceOrmEntity): UnmatchedLineAcceptance {
    return {
      internalOrderId: row.internalOrderId,
      lineId: row.lineId,
      taxRate: row.taxRate,
      acceptedByUserId: row.acceptedByUserId,
      acceptedAt: row.acceptedAt,
    };
  }

  private toOrm(row: UnmatchedLineAcceptance): OrderUnmatchedLineAcceptanceOrmEntity {
    const entity = new OrderUnmatchedLineAcceptanceOrmEntity();
    entity.internalOrderId = row.internalOrderId;
    entity.lineId = row.lineId;
    entity.taxRate = row.taxRate;
    entity.acceptedByUserId = row.acceptedByUserId;
    entity.acceptedAt = row.acceptedAt;
    return entity;
  }
}
