/**
 * Bundle Master Import Repository (#4770)
 *
 * @module libs/core/src/products/infrastructure/persistence/repositories
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { BundleMasterImportRepositoryPort } from '../../../domain/ports/bundle-master-import-repository.port';
import {
  isBundleMasterImportOutcome,
  isBundleMasterImportReason,
  type BundleMasterImportStatus,
} from '../../../domain/types/bundle-master-import.types';
import { BundleMasterImportOrmEntity } from '../entities/bundle-master-import.orm-entity';

const NEEDS_ATTENTION = ['refused', 'kept'];

@Injectable()
export class BundleMasterImportRepository implements BundleMasterImportRepositoryPort {
  constructor(
    @InjectRepository(BundleMasterImportOrmEntity)
    private readonly repository: Repository<BundleMasterImportOrmEntity>
  ) {}

  async record(status: BundleMasterImportStatus): Promise<void> {
    await this.repository.upsert(
      {
        connectionId: status.connectionId,
        externalProductId: status.externalProductId,
        productId: status.productId,
        variantId: status.variantId,
        outcome: status.outcome,
        reason: status.reason,
        detail: status.detail,
        componentIds: status.componentIds,
        checkedAt: status.checkedAt,
      },
      ['connectionId', 'externalProductId']
    );
  }

  async removeForProducts(connectionId: string, externalProductIds: readonly string[]): Promise<void> {
    if (externalProductIds.length === 0) {
      return;
    }
    await this.repository.delete({
      connectionId,
      externalProductId: In([...new Set(externalProductIds)]),
    });
  }

  async findByVariantIds(variantIds: readonly string[]): Promise<BundleMasterImportStatus[]> {
    if (variantIds.length === 0) {
      return [];
    }
    const rows = await this.repository.find({
      where: { variantId: In([...new Set(variantIds)]) },
      order: { checkedAt: 'DESC' },
    });
    return rows.flatMap((row) => this.toDomain(row));
  }

  async listNeedingAttention(limit: number): Promise<BundleMasterImportStatus[]> {
    const rows = await this.repository.find({
      where: { outcome: In(NEEDS_ATTENTION) },
      order: { checkedAt: 'DESC' },
      take: limit,
    });
    return rows.flatMap((row) => this.toDomain(row));
  }

  countNeedingAttention(): Promise<number> {
    return this.repository.count({ where: { outcome: In(NEEDS_ATTENTION) } });
  }

  /** A row with an outcome or reason this build does not know is left out, never widened. */
  private toDomain(row: BundleMasterImportOrmEntity): BundleMasterImportStatus[] {
    if (!isBundleMasterImportOutcome(row.outcome)) {
      return [];
    }
    const reason = row.reason === null ? null : isBundleMasterImportReason(row.reason) ? row.reason : null;
    if (row.reason !== null && reason === null) {
      return [];
    }
    const componentIds = Array.isArray(row.componentIds)
      ? row.componentIds.filter((id): id is string => typeof id === 'string')
      : [];
    return [
      {
        connectionId: row.connectionId,
        externalProductId: row.externalProductId,
        productId: row.productId,
        variantId: row.variantId,
        outcome: row.outcome,
        reason,
        detail: row.detail,
        componentIds,
        checkedAt: row.checkedAt,
      },
    ];
  }
}
