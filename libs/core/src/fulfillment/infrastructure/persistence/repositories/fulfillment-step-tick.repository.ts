/**
 * Fulfillment Step Tick Repository (#4371)
 *
 * `INSERT ... ON CONFLICT DO UPDATE ... WHERE` against the composite primary key:
 * a repeated tick of the same step text is a harmless no-op, and a tick at an
 * index whose step was rewritten replaces the stale row, all in one statement
 * rather than a read-then-write race.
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
    const rows: unknown = await this.repository.query(
      `INSERT INTO "fulfillment_step_ticks"
         ("workId", "workLineId", "stepIndex", "tickedAt", "tickedByUserId", "stepText")
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT ("workLineId", "stepIndex") DO UPDATE SET
         "stepText" = EXCLUDED."stepText",
         "tickedAt" = EXCLUDED."tickedAt",
         "tickedByUserId" = EXCLUDED."tickedByUserId"
       WHERE "fulfillment_step_ticks"."stepText" IS DISTINCT FROM EXCLUDED."stepText"
       RETURNING "workLineId"`,
      [tick.workId, tick.workLineId, tick.stepIndex, tick.tickedAt, tick.tickedByUserId, tick.stepText]
    );
    return Array.isArray(rows) && rows.length > 0;
  }

  async listForWork(workId: string): Promise<FulfillmentStepTick[]> {
    const rows = await this.repository.find({ where: { workId } });
    return rows.map((row) => ({
      workId: row.workId,
      workLineId: row.workLineId,
      stepIndex: row.stepIndex,
      tickedAt: row.tickedAt,
      tickedByUserId: row.tickedByUserId,
      stepText: row.stepText,
    }));
  }

  async clearForWork(workId: string): Promise<number> {
    const result = await this.repository.delete({ workId });
    return result.affected ?? 0;
  }
}
