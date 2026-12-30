/**
 * Buyer Blocklist Repository (#3597)
 *
 * @module libs/core/src/customers/infrastructure/persistence/repositories
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, QueryFailedError, Repository } from 'typeorm';
import { BuyerBlocklistEntry } from '../../../domain/entities/buyer-blocklist-entry.entity';
import { DuplicateBuyerBlocklistEntryError } from '../../../domain/exceptions/buyer-blocklist.exception';
import type {
  BuyerBlocklistRepositoryPort,
  NewBuyerBlocklistEntry,
} from '../../../domain/ports/buyer-blocklist-repository.port';
import type { BuyerBlocklistEntryType } from '../../../domain/types/buyer-blocklist.types';
import { BuyerBlocklistEntryOrmEntity } from '../entities/buyer-blocklist-entry.orm-entity';

const PG_UNIQUE_VIOLATION = '23505';

@Injectable()
export class BuyerBlocklistRepository implements BuyerBlocklistRepositoryPort {
  constructor(
    @InjectRepository(BuyerBlocklistEntryOrmEntity)
    private readonly repository: Repository<BuyerBlocklistEntryOrmEntity>
  ) {}

  async findAll(): Promise<BuyerBlocklistEntry[]> {
    const rows = await this.repository.find({ order: { createdAt: 'DESC', id: 'ASC' } });
    return rows.map((row) => this.toDomain(row));
  }

  async findByIds(ids: readonly string[]): Promise<BuyerBlocklistEntry[]> {
    if (ids.length === 0) return [];
    const rows = await this.repository.find({ where: { id: In([...ids]) } });
    return rows.map((row) => this.toDomain(row));
  }

  async findByHashes(hashes: readonly string[]): Promise<BuyerBlocklistEntry[]> {
    if (hashes.length === 0) return [];
    const rows = await this.repository.find({ where: { valueHash: In([...hashes]) } });
    return rows.map((row) => this.toDomain(row));
  }

  async findUsedTypes(): Promise<BuyerBlocklistEntryType[]> {
    const rows = await this.repository
      .createQueryBuilder('entry')
      .select('DISTINCT entry.type', 'type')
      .getRawMany<{ type: BuyerBlocklistEntryType }>();
    return rows.map((row) => row.type);
  }

  async insert(entry: NewBuyerBlocklistEntry): Promise<BuyerBlocklistEntry> {
    try {
      return this.toDomain(await this.repository.save(this.repository.create({ ...entry })));
    } catch (error) {
      const code =
        error instanceof QueryFailedError
          ? (error.driverError as { code?: string } | undefined)?.code
          : undefined;
      if (code !== PG_UNIQUE_VIOLATION) throw error;
      const existing = await this.repository.findOne({ where: { valueHash: entry.valueHash } });
      throw new DuplicateBuyerBlocklistEntryError(existing?.createdAt ?? null);
    }
  }

  async clearReadableBefore(addedBefore: Date): Promise<number> {
    const result = await this.repository
      .createQueryBuilder()
      .update()
      .set({ value: null, reason: null })
      .where('"createdAt" < :addedBefore', { addedBefore })
      .andWhere('("value" IS NOT NULL OR "reason" IS NOT NULL)')
      .execute();
    return result.affected ?? 0;
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.repository.delete({ id });
    return (result.affected ?? 0) > 0;
  }

  private toDomain(row: BuyerBlocklistEntryOrmEntity): BuyerBlocklistEntry {
    return new BuyerBlocklistEntry(
      row.id,
      row.type as BuyerBlocklistEntryType,
      row.valueHash,
      row.value,
      row.connectionId,
      row.reason,
      row.addedByUserId,
      row.addedByUsername,
      row.createdAt
    );
  }
}
