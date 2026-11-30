/**
 * Fulfillment Step Tick Repository (#4371)
 *
 * `INSERT ... ON CONFLICT DO NOTHING` against the composite primary key, so a
 * repeated tick is a harmless no-op rather than a read-then-write race.
 *
 * @module libs/core/src/fulfillment/infrastructure/persistence/repositories
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import type {
  FulfillmentStepTick,
  FulfillmentStepTickRepositoryPort,
} from '../../../domain/ports/fulfillment-step-tick-repository.port';
import { FulfillmentStepTickOrmEntity } from '../entities/fulfillment-step-tick.orm-entity';

@Injectable()
export class FulfillmentStepTickRepository implements FulfillmentStepTickRepositoryPort {
  constructor(
    @InjectRepository(FulfillmentStepTickOrmEntity)
    private readonly repository: Repository<FulfillmentStepTickOrmEntity>
  ) {}

  async tick(tick: FulfillmentStepTick): Promise<boolean> {
    const result = await this.repository
      .createQueryBuilder()
      .insert()
      .values({
        workId: tick.workId,
        workLineId: tick.workLineId,
        stepIndex: tick.stepIndex,
        tickedAt: tick.tickedAt,
        tickedByUserId: tick.tickedByUserId,
      })
      .orIgnore()
      .returning('"workLineId"')
      .execute();
    return Array.isArray(result.raw) && result.raw.length > 0;
  }

  async listForWork(workId: string): Promise<FulfillmentStepTick[]> {
    const rows = await this.repository.find({ where: { workId } });
    return rows.map((row) => ({
      workId: row.workId,
      workLineId: row.workLineId,
      stepIndex: row.stepIndex,
      tickedAt: row.tickedAt,
      tickedByUserId: row.tickedByUserId,
    }));
  }

  async clearForWork(workId: string): Promise<number> {
    const result = await this.repository.delete({ workId });
    return result.affected ?? 0;
  }
}
