/**
 * Firm Repository
 *
 * @module libs/core/src/firms/infrastructure/persistence/repositories
 * @implements {FirmRepositoryPort}
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { Logger } from '@openlinker/shared/logging';
import { Firm } from '../../../domain/entities/firm.entity';
import {
  FirmInUseError,
  FirmNameTakenError,
  FirmNotFoundError,
} from '../../../domain/exceptions/firm.exceptions';
import type { FirmRepositoryPort } from '../../../domain/ports/firm-repository.port';
import type {
  ConnectionFirmShare,
  FirmCreateInput,
  FirmUpdateInput,
  SetupPlan,
} from '../../../domain/types/firm.types';
import { firmNameKey, isSetupStep, nextFirmColor, parseSetupPlan } from '../../../domain/types/firm.types';
import { ConnectionFirmShareOrmEntity } from '../entities/connection-firm-share.orm-entity';
import { FirmOrmEntity } from '../entities/firm.orm-entity';

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const INVALID_TEXT = '22P02';

function failure(error: unknown): { code?: string; constraint?: string } {
  return error instanceof QueryFailedError
    ? (error.driverError as { code?: string; constraint?: string })
    : {};
}

@Injectable()
export class FirmRepository implements FirmRepositoryPort {
  private readonly logger = new Logger(FirmRepository.name);

  constructor(
    @InjectRepository(FirmOrmEntity)
    private readonly firms: Repository<FirmOrmEntity>,
    @InjectRepository(ConnectionFirmShareOrmEntity)
    private readonly shares: Repository<ConnectionFirmShareOrmEntity>
  ) {}

  async list(): Promise<Firm[]> {
    const rows = await this.firms.find({ order: { createdAt: 'ASC', id: 'ASC' } });
    return rows.map((row) => this.toDomain(row));
  }

  async findById(firmId: string): Promise<Firm | null> {
    try {
      const row = await this.firms.findOne({ where: { id: firmId } });
      return row ? this.toDomain(row) : null;
    } catch (error) {
      if (failure(error).code === INVALID_TEXT) return null;
      throw error;
    }
  }

  async insert(input: FirmCreateInput): Promise<Firm> {
    const taken = await this.firms.find({ select: { color: true } });
    const row = this.firms.create({
      name: input.name,
      nameKey: firmNameKey(input.name),
      color: nextFirmColor(taken.map(({ color }) => color)),
      isDefault: false,
      skippedSteps: input.skippedSteps ?? [],
      setupPlan: input.setupPlan ?? null,
    });
    return this.save(row, input.name);
  }

  async getOrCreateDefault(): Promise<Firm> {
    // The partial unique index decides which of two concurrent callers creates it.
    await this.firms
      .createQueryBuilder()
      .insert()
      .values({ isDefault: true })
      .orIgnore()
      .execute();
    return this.toDomain(await this.firms.findOneOrFail({ where: { isDefault: true } }));
  }

  async update(firmId: string, input: FirmUpdateInput): Promise<Firm> {
    const row = await this.firms.findOne({ where: { id: firmId } });
    if (!row) throw new FirmNotFoundError(firmId);
    if (input.name !== undefined) {
      row.name = input.name;
      row.nameKey = firmNameKey(input.name);
    }
    if (input.color !== undefined) row.color = input.color;
    if (input.skippedSteps !== undefined) row.skippedSteps = input.skippedSteps;
    if (input.setupPlan !== undefined) row.setupPlan = input.setupPlan;
    return this.save(row, input.name ?? '');
  }

  async completeSetupItem(firmId: string, itemId: string, connectionId: string): Promise<void> {
    await this.firms.query(
      `UPDATE "firms" SET "updatedAt" = now(), "setupPlan" = jsonb_set("setupPlan", '{items}', (
         SELECT jsonb_agg(CASE WHEN item->>'id' = $2 THEN item || jsonb_build_object('connectionId', $3::text) ELSE item END ORDER BY position)
         FROM jsonb_array_elements("setupPlan"->'items') WITH ORDINALITY AS entry(item, position)))
       WHERE "id" = $1 AND "setupPlan"->'items' @> jsonb_build_array(jsonb_build_object('id', $2::text))`,
      [firmId, itemId, connectionId]
    );
  }

  async delete(firmId: string): Promise<void> {
    try {
      await this.firms.delete({ id: firmId });
    } catch (error) {
      if (failure(error).code === FOREIGN_KEY_VIOLATION) throw new FirmInUseError(firmId);
      throw error;
    }
  }

  async listShares(): Promise<ConnectionFirmShare[]> {
    const rows = await this.shares.find();
    return rows.map(({ connectionId, firmId }) => ({ connectionId, firmId }));
  }

  async addShare(share: ConnectionFirmShare): Promise<void> {
    await this.shares.createQueryBuilder().insert().values({ ...share }).orIgnore().execute();
  }

  async removeShare(share: ConnectionFirmShare): Promise<void> {
    await this.shares.delete({ connectionId: share.connectionId, firmId: share.firmId });
  }

  private async save(row: FirmOrmEntity, name: string): Promise<Firm> {
    try {
      return this.toDomain(await this.firms.save(row));
    } catch (error) {
      const { code, constraint } = failure(error);
      if (code === UNIQUE_VIOLATION && constraint === 'UQ_firms_name_key') {
        throw new FirmNameTakenError(name);
      }
      throw error;
    }
  }

  private toDomain(row: FirmOrmEntity): Firm {
    return new Firm(
      row.id,
      row.name,
      row.color,
      row.isDefault,
      Array.isArray(row.skippedSteps) ? row.skippedSteps.filter(isSetupStep) : [],
      this.readPlan(row),
      row.createdAt,
      row.updatedAt
    );
  }

  /** A plan this build cannot read is only a lost draft, never a page that does not open. */
  private readPlan(row: FirmOrmEntity): SetupPlan | null {
    if (row.setupPlan === null || row.setupPlan === undefined) return null;
    try {
      return parseSetupPlan(row.setupPlan);
    } catch (error) {
      this.logger.warn(`Setup plan of firm ${row.id} ignored: ${(error as Error).message}`);
      return null;
    }
  }
}
