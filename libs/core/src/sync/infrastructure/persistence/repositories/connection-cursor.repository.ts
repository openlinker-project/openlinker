/**
 * Connection Cursor Repository
 *
 * Repository implementation for connection cursor persistence operations.
 * Provides data access methods for getting, setting, and deleting cursor values
 * per connection. Uses TypeORM with upsert semantics for atomic cursor updates.
 *
 * Implements ConnectionCursorRepositoryPort to maintain proper dependency
 * direction and enable easy testing/mocking.
 *
 * @module libs/core/src/sync/infrastructure/persistence/repositories
 * @implements {ConnectionCursorRepositoryPort}
 * @see {@link ConnectionCursorOrmEntity} for the database entity
 * @see {@link ConnectionCursorRepositoryPort} for the port interface
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, QueryFailedError } from 'typeorm';
import type { SelectQueryBuilder } from 'typeorm';
import { ConnectionCursorOrmEntity } from '../entities/connection-cursor.orm-entity';
import type { ConnectionCursorRepositoryPort } from '../../../domain/ports/connection-cursor-repository.port';
import type {
  ConnectionCursor,
  ConnectionCursorFilters,
  ConnectionCursorPagination,
  ConnectionCursorPrefixSummary,
  PaginatedConnectionCursors,
} from '../../../domain/types/connection-cursor.types';
import { Logger } from '@openlinker/shared/logging';
import {
  ORDER_SYNC_START_CURSOR_KEY,
  ORDER_SYNC_STARTED_CURSOR_KEY,
  ORDERS_PLACED_FROM_CURSOR_KEY,
} from '../../../domain/types/order-sync-start.types';
import { ORDER_FEED_SEEDED_AT_SUFFIX } from '../../../domain/types/order-feed-seed-cursor.types';

@Injectable()
export class ConnectionCursorRepository implements ConnectionCursorRepositoryPort {
  private readonly logger = new Logger(ConnectionCursorRepository.name);

  constructor(
    @InjectRepository(ConnectionCursorOrmEntity)
    private readonly repository: Repository<ConnectionCursorOrmEntity>
  ) {}

  async get(connectionId: string, cursorKey: string): Promise<string | null> {
    try {
      const entity = await this.repository.findOne({
        where: { connectionId, cursorKey },
      });

      this.logger.debug(
        `Retrieved cursor ${cursorKey} for connection ${connectionId}: ${entity ? 'found' : 'not found'}`
      );

      return entity?.value ?? null;
    } catch (error) {
      // Handle infrastructure errors (e.g., invalid UUID format)
      if (error instanceof QueryFailedError) {
        this.logger.warn(
          `Failed to get cursor ${cursorKey} for connection ${connectionId}: ${error.message}`
        );
        // Return null for invalid connectionId (treats as "not found")
        return null;
      }
      throw error;
    }
  }

  async set(connectionId: string, cursorKey: string, value: string): Promise<void> {
    try {
      // Use upsert for atomic create-or-update
      await this.repository.upsert(
        {
          connectionId,
          cursorKey,
          value,
        },
        {
          conflictPaths: ['connectionId', 'cursorKey'],
        }
      );

      this.logger.debug(
        `Set cursor ${cursorKey} for connection ${connectionId} to value: ${value}`
      );
    } catch (error) {
      // Handle infrastructure errors (e.g., invalid UUID format, constraint violations)
      if (error instanceof QueryFailedError) {
        this.logger.error(
          `Failed to set cursor ${cursorKey} for connection ${connectionId}: ${error.message}`
        );
        throw new Error(
          `Failed to set cursor ${cursorKey} for connection ${connectionId}: ${error.message}`
        );
      }
      throw error;
    }
  }

  async advanceIfGreater(
    connectionId: string,
    cursorKey: string,
    value: string
  ): Promise<boolean> {
    try {
      // One statement, so the read and the decision cannot be separated by a
      // peer's write. Text comparison rather than a timestamp cast: the cast
      // would throw on a value that is not a timestamp, and a mark that fails
      // the job is worse than one that refuses to move.
      const result: unknown = await this.repository.query(
        `INSERT INTO "connection_cursors" ("connectionId", "cursorKey", "value")
         VALUES ($1, $2, $3)
         ON CONFLICT ("connectionId", "cursorKey")
         DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = now()
         WHERE "connection_cursors"."value" < EXCLUDED."value"
         RETURNING "value"`,
        [connectionId, cursorKey, value]
      );

      const advanced = Array.isArray(result) && result.length > 0;
      this.logger.debug(
        `Cursor ${cursorKey} for connection ${connectionId} ${advanced ? 'advanced to' : 'kept, not moved back to'} ${value}`
      );
      return advanced;
    } catch (error) {
      if (error instanceof QueryFailedError) {
        this.logger.error(
          `Failed to advance cursor ${cursorKey} for connection ${connectionId}: ${error.message}`
        );
        throw new Error(
          `Failed to advance cursor ${cursorKey} for connection ${connectionId}: ${error.message}`
        );
      }
      throw error;
    }
  }

  async delete(connectionId: string, cursorKey: string): Promise<void> {
    try {
      await this.repository.delete({
        connectionId,
        cursorKey,
      });

      this.logger.debug(`Deleted cursor ${cursorKey} for connection ${connectionId}`);
    } catch (error) {
      // Handle infrastructure errors (e.g., invalid UUID format)
      if (error instanceof QueryFailedError) {
        this.logger.warn(
          `Failed to delete cursor ${cursorKey} for connection ${connectionId}: ${error.message}`
        );
        // Swallow error for delete operations (idempotent - cursor may not exist)
        return;
      }
      throw error;
    }
  }

  async findMany(
    filters?: ConnectionCursorFilters,
    pagination?: ConnectionCursorPagination
  ): Promise<PaginatedConnectionCursors> {
    const limit = pagination?.limit ?? 20;
    const offset = pagination?.offset ?? 0;

    const qb = this.repository.createQueryBuilder('c');
    this.applyFilters(qb, filters);
    const [entities, total] = await qb
      .orderBy('c.updatedAt', 'DESC')
      .addOrderBy('c.cursorKey', 'ASC')
      .take(limit)
      .skip(offset)
      .getManyAndCount();

    this.logger.debug(
      `Found ${total} cursors (limit=${limit}, offset=${offset}, connectionId=${filters?.connectionId ?? 'all'})`
    );

    return {
      items: entities.map((entity) => this.toDomain(entity)),
      total,
    };
  }

  async summarizeByKeyPrefix(keyPrefix: string): Promise<ConnectionCursorPrefixSummary[]> {
    const rows = await this.repository
      .createQueryBuilder('c')
      .select('c.connectionId', 'connectionId')
      .addSelect('COUNT(*)', 'count')
      .addSelect('MIN(c.value)', 'oldestValue')
      .addSelect('MAX(c.value)', 'newestValue')
      .addSelect('MAX(c.updatedAt)', 'lastUpdatedAt')
      .where("c.cursorKey LIKE :prefix ESCAPE '\\'", { prefix: `${escapeLike(keyPrefix)}%` })
      .groupBy('c.connectionId')
      .getRawMany<{
        connectionId: string;
        count: string;
        oldestValue: string;
        newestValue: string;
        lastUpdatedAt: Date | string;
      }>();
    return rows.map((r) => ({
      connectionId: r.connectionId,
      count: Number(r.count),
      oldestValue: r.oldestValue,
      newestValue: r.newestValue,
      lastUpdatedAt: r.lastUpdatedAt instanceof Date ? r.lastUpdatedAt : new Date(r.lastUpdatedAt),
    }));
  }

  private applyFilters(
    qb: SelectQueryBuilder<ConnectionCursorOrmEntity>,
    filters?: ConnectionCursorFilters
  ): void {
    if (filters?.connectionId) {
      qb.andWhere('c.connectionId = :connectionId', { connectionId: filters.connectionId });
    }
    // Prefixes are matched literally: a key holds `.` and `:` but may also hold
    // `_` (e.g. `inventory.reservation_shortfall`), which LIKE would read as a wildcard.
    if (filters?.keyPrefix) {
      qb.andWhere("c.cursorKey LIKE :keyPrefix ESCAPE '\\'", {
        keyPrefix: `${escapeLike(filters.keyPrefix)}%`,
      });
    }
    if (filters?.excludeKeyPrefix) {
      qb.andWhere("c.cursorKey NOT LIKE :excludeKeyPrefix ESCAPE '\\'", {
        excludeKeyPrefix: `${escapeLike(filters.excludeKeyPrefix)}%`,
      });
    }
    if (filters?.keySuffix) {
      qb.andWhere("c.cursorKey LIKE :keySuffix ESCAPE '\\'", {
        keySuffix: `%${escapeLike(filters.keySuffix)}`,
      });
    }
  }

  async findMostRecentUpdate(connectionId: string): Promise<Date | null> {
    // The #4228 start intent, the applied-start record, the #4776 floor and the
    // `.seededAt` marker are written at create / seed time or by an operator, not
    // by feed progress, so counting them would make a connection that never
    // ingested anything look recently active.
    const entity = await this.repository
      .createQueryBuilder('c')
      .select('c.updatedAt', 'updatedAt')
      .where('c.connectionId = :connectionId', { connectionId })
      .andWhere('c.cursorKey NOT IN (:...startKeys)', {
        startKeys: [
          ORDER_SYNC_START_CURSOR_KEY,
          ORDER_SYNC_STARTED_CURSOR_KEY,
          ORDERS_PLACED_FROM_CURSOR_KEY,
        ],
      })
      .andWhere("c.cursorKey NOT LIKE :seededSuffix ESCAPE '\\'", {
        seededSuffix: `%${escapeLike(ORDER_FEED_SEEDED_AT_SUFFIX)}`,
      })
      .orderBy('c.updatedAt', 'DESC')
      .limit(1)
      .getRawOne<{ updatedAt: Date | string }>();
    if (!entity) return null;
    return entity.updatedAt instanceof Date ? entity.updatedAt : new Date(entity.updatedAt);
  }

  async findOne(connectionId: string, cursorKey: string): Promise<ConnectionCursor | null> {
    try {
      const entity = await this.repository.findOne({
        where: { connectionId, cursorKey },
      });
      return entity ? this.toDomain(entity) : null;
    } catch (error) {
      if (error instanceof QueryFailedError) {
        this.logger.warn(
          `Failed to find cursor ${cursorKey} for connection ${connectionId}: ${error.message}`
        );
        return null;
      }
      throw error;
    }
  }

  private toDomain(entity: ConnectionCursorOrmEntity): ConnectionCursor {
    return {
      connectionId: entity.connectionId,
      cursorKey: entity.cursorKey,
      value: entity.value,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
    };
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
