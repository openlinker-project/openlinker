/**
 * Sales space Repository
 *
 * @module libs/core/src/sales-spaces/infrastructure/persistence/repositories
 * @implements {SalesSpaceRepositoryPort}
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { Logger } from '@openlinker/shared/logging';
import { SalesSpace } from '../../../domain/entities/sales-space.entity';
import {
  SalesSpaceInUseError,
  SalesSpaceNameTakenError,
  SalesSpaceNotFoundError,
} from '../../../domain/exceptions/sales-space.exceptions';
import type { SalesSpaceRepositoryPort } from '../../../domain/ports/sales-space-repository.port';
import type {
  ConnectionSalesSpaceShare,
  SalesSpaceCreateInput,
  SalesSpaceUpdateInput,
  SetupPlan,
} from '../../../domain/types/sales-space.types';
import {
  salesSpaceNameKey,
  isSetupStep,
  nextSalesSpaceColor,
  parseSetupPlan,
} from '../../../domain/types/sales-space.types';
import { ConnectionSalesSpaceShareOrmEntity } from '../entities/connection-sales-space-share.orm-entity';
import { SalesSpaceOrmEntity } from '../entities/sales-space.orm-entity';

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const INVALID_TEXT = '22P02';

function failure(error: unknown): { code?: string; constraint?: string } {
  return error instanceof QueryFailedError
    ? (error.driverError as { code?: string; constraint?: string })
    : {};
}

@Injectable()
export class SalesSpaceRepository implements SalesSpaceRepositoryPort {
  private readonly logger = new Logger(SalesSpaceRepository.name);

  constructor(
    @InjectRepository(SalesSpaceOrmEntity)
    private readonly salesSpaces: Repository<SalesSpaceOrmEntity>,
    @InjectRepository(ConnectionSalesSpaceShareOrmEntity)
    private readonly shares: Repository<ConnectionSalesSpaceShareOrmEntity>
  ) {}

  async list(): Promise<SalesSpace[]> {
    const rows = await this.salesSpaces.find({ order: { createdAt: 'ASC', id: 'ASC' } });
    return rows.map((row) => this.toDomain(row));
  }

  async findById(salesSpaceId: string): Promise<SalesSpace | null> {
    try {
      const row = await this.salesSpaces.findOne({ where: { id: salesSpaceId } });
      return row ? this.toDomain(row) : null;
    } catch (error) {
      if (failure(error).code === INVALID_TEXT) return null;
      throw error;
    }
  }

  async insert(input: SalesSpaceCreateInput): Promise<SalesSpace> {
    const taken = await this.salesSpaces.find({ select: { color: true } });
    const row = this.salesSpaces.create({
      name: input.name,
      nameKey: salesSpaceNameKey(input.name),
      color: nextSalesSpaceColor(taken.map(({ color }) => color)),
      isDefault: false,
      skippedSteps: input.skippedSteps ?? [],
      setupPlan: input.setupPlan ?? null,
    });
    return this.save(row, input.name);
  }

  async getOrCreateDefault(): Promise<SalesSpace> {
    // The partial unique index decides which of two concurrent callers creates it.
    await this.salesSpaces
      .createQueryBuilder()
      .insert()
      .values({ isDefault: true })
      .orIgnore()
      .execute();
    return this.toDomain(await this.salesSpaces.findOneOrFail({ where: { isDefault: true } }));
  }

  async update(salesSpaceId: string, input: SalesSpaceUpdateInput): Promise<SalesSpace> {
    const row = await this.salesSpaces.findOne({ where: { id: salesSpaceId } });
    if (!row) throw new SalesSpaceNotFoundError(salesSpaceId);
    if (input.name !== undefined) {
      row.name = input.name;
      row.nameKey = salesSpaceNameKey(input.name);
    }
    if (input.color !== undefined) row.color = input.color;
    if (input.skippedSteps !== undefined) row.skippedSteps = input.skippedSteps;
    if (input.setupPlan !== undefined) row.setupPlan = input.setupPlan;
    return this.save(row, input.name ?? '');
  }

  async completeSetupItem(
    salesSpaceId: string,
    itemId: string,
    connectionId: string
  ): Promise<void> {
    await this.salesSpaces.query(
      `UPDATE "sales_spaces" SET "updatedAt" = now(), "setupPlan" = jsonb_set("setupPlan", '{items}', (
         SELECT jsonb_agg(CASE WHEN item->>'id' = $2 THEN item || jsonb_build_object('connectionId', $3::text) ELSE item END ORDER BY position)
         FROM jsonb_array_elements("setupPlan"->'items') WITH ORDINALITY AS entry(item, position)))
       WHERE "id" = $1 AND "setupPlan"->'items' @> jsonb_build_array(jsonb_build_object('id', $2::text))`,
      [salesSpaceId, itemId, connectionId]
    );
  }

  async delete(salesSpaceId: string): Promise<void> {
    try {
      await this.salesSpaces.delete({ id: salesSpaceId });
    } catch (error) {
      if (failure(error).code === FOREIGN_KEY_VIOLATION)
        throw new SalesSpaceInUseError(salesSpaceId);
      throw error;
    }
  }

  async listShares(): Promise<ConnectionSalesSpaceShare[]> {
    const rows = await this.shares.find();
    return rows.map(({ connectionId, salesSpaceId }) => ({ connectionId, salesSpaceId }));
  }

  async addShare(share: ConnectionSalesSpaceShare): Promise<void> {
    await this.shares
      .createQueryBuilder()
      .insert()
      .values({ ...share })
      .orIgnore()
      .execute();
  }

  async removeShare(share: ConnectionSalesSpaceShare): Promise<void> {
    await this.shares.delete({
      connectionId: share.connectionId,
      salesSpaceId: share.salesSpaceId,
    });
  }

  private async save(row: SalesSpaceOrmEntity, name: string): Promise<SalesSpace> {
    try {
      return this.toDomain(await this.salesSpaces.save(row));
    } catch (error) {
      const { code, constraint } = failure(error);
      if (code === UNIQUE_VIOLATION && constraint === 'UQ_sales_spaces_name_key') {
        throw new SalesSpaceNameTakenError(name);
      }
      throw error;
    }
  }

  private toDomain(row: SalesSpaceOrmEntity): SalesSpace {
    return new SalesSpace(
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
  private readPlan(row: SalesSpaceOrmEntity): SetupPlan | null {
    if (row.setupPlan === null || row.setupPlan === undefined) return null;
    try {
      return parseSetupPlan(row.setupPlan);
    } catch (error) {
      this.logger.warn(`Setup plan of sales space ${row.id} ignored: ${(error as Error).message}`);
      return null;
    }
  }
}
