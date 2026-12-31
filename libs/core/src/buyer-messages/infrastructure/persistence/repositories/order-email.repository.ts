/**
 * Order Email Repository (#4735)
 *
 * @module libs/core/src/buyer-messages/infrastructure/persistence/repositories
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import type { OrderEmailRepositoryPort } from '../../../domain/ports/order-email-repository.port';
import {
  OrderEmailStatusValues,
  type ClaimOrderEmailInput,
  type OrderEmailRecord,
  type OrderEmailStatus,
} from '../../../domain/types/order-email.types';
import { BuyerOrderEmailOrmEntity } from '../entities/buyer-order-email.orm-entity';

@Injectable()
export class OrderEmailRepository implements OrderEmailRepositoryPort {
  constructor(
    @InjectRepository(BuyerOrderEmailOrmEntity)
    private readonly orm: Repository<BuyerOrderEmailOrmEntity>
  ) {}

  async claim(input: ClaimOrderEmailInput): Promise<boolean> {
    const result = await this.orm
      .createQueryBuilder()
      .insert()
      .values({ ...input, status: 'sending' })
      .orIgnore()
      .returning('id')
      .execute();
    return (result.raw as unknown[]).length > 0;
  }

  async settle(id: string, status: Exclude<OrderEmailStatus, 'sending'>): Promise<void> {
    await this.orm.update({ id, status: 'sending' }, { status });
  }

  async findById(id: string): Promise<OrderEmailRecord | null> {
    const row = await this.orm.findOne({ where: { id } });
    return row ? this.toDomain(row) : null;
  }

  async listByOrder(internalOrderId: string, limit: number): Promise<OrderEmailRecord[]> {
    const rows = await this.orm.find({
      where: { internalOrderId },
      order: { createdAt: 'DESC' },
      take: limit,
    });
    return rows.map((row) => this.toDomain(row));
  }

  private toDomain(row: BuyerOrderEmailOrmEntity): OrderEmailRecord {
    return {
      id: row.id,
      internalOrderId: row.internalOrderId,
      // An unrecognised value reads as "result unknown", never as sent.
      status: (OrderEmailStatusValues as readonly string[]).includes(row.status)
        ? (row.status as OrderEmailStatus)
        : 'sending',
      subject: row.subject,
      text: row.text,
      sentByUserId: row.sentByUserId,
      createdAt: new Date(row.createdAt),
    };
  }
}
