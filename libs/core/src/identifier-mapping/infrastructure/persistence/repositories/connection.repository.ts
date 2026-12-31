/**
 * Connection Repository
 *
 * Repository implementation for Connection persistence operations.
 * Provides data access methods for CRUD operations on connections, with conversion
 * between domain entities and ORM entities. Implements ConnectionPort interface
 * for use by the identifier mapping service and integrations service.
 *
 * @module libs/core/src/identifier-mapping/infrastructure/persistence/repositories
 * @implements {ConnectionPort}
 * @see {@link ConnectionOrmEntity} for the database entity
 * @see {@link ConnectionPort} for the port interface
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, QueryFailedError } from 'typeorm';
import { ConnectionOrmEntity } from '../entities/connection.orm-entity';
import { Connection } from '../../../domain/entities/connection.entity';
import type { ConnectionPort } from '../../../domain/ports/connection.port';
import type {
  ConnectionCreate,
  ConnectionUpdate,
  ConnectionFilters,
  ConnectionStatus,
} from '../../../domain/types/connection.types';
import { ConnectionNotFoundException } from '../../../domain/exceptions/connection-not-found.exception';
import { Logger } from '@openlinker/shared/logging';

@Injectable()
export class ConnectionRepository implements ConnectionPort {
  private readonly logger = new Logger(ConnectionRepository.name);

  constructor(
    @InjectRepository(ConnectionOrmEntity)
    private readonly repository: Repository<ConnectionOrmEntity>
  ) {}

  async get(connectionId: string): Promise<Connection> {
    try {
      const entity = await this.repository.findOne({
        where: { id: connectionId },
      });

      if (!entity) {
        throw new ConnectionNotFoundException(connectionId);
      }

      return this.toDomain(entity);
    } catch (error) {
      // Handle invalid UUID format - PostgreSQL throws QueryFailedError
      // when trying to query with a non-UUID string
      if (
        error instanceof QueryFailedError &&
        'code' in error &&
        error.code === '22P02' // PostgreSQL invalid input syntax error code
      ) {
        throw new ConnectionNotFoundException(connectionId);
      }
      // Re-throw other errors (including ConnectionNotFoundException)
      throw error;
    }
  }

  async list(filters?: ConnectionFilters): Promise<Connection[]> {
    const queryBuilder = this.repository.createQueryBuilder('connection');

    if (filters?.platformType) {
      queryBuilder.andWhere('connection.platformType = :platformType', {
        platformType: filters.platformType,
      });
    }

    if (filters?.status) {
      queryBuilder.andWhere('connection.status = :status', {
        status: filters.status,
      });
    } else {
      // #3657 — see ConnectionPort.list: archived rows are only listed on request.
      queryBuilder.andWhere('connection.status <> :archived', { archived: 'archived' });
    }

    if (filters?.salesSpaceId) {
      queryBuilder.andWhere('connection.salesSpaceId = :salesSpaceId', {
        salesSpaceId: filters.salesSpaceId,
      });
    }

    const entities = await queryBuilder.getMany();
    return entities.map((entity) => this.toDomain(entity));
  }

  async create(payload: ConnectionCreate): Promise<Connection> {
    this.logger.debug(`Creating connection: ${payload.name} (platform: ${payload.platformType})`);
    const entity = this.toOrm(payload);
    const saved = await this.repository.save(entity);
    const connection = this.toDomain(saved);
    this.logger.log(`Connection created: ${connection.id} (${connection.name})`);
    return connection;
  }

  async update(connectionId: string, patch: ConnectionUpdate): Promise<Connection> {
    try {
      if (patch.configPatch === undefined) {
        const existing = await this.repository.findOne({ where: { id: connectionId } });
        if (!existing) {
          throw new ConnectionNotFoundException(connectionId);
        }
        return this.toDomain(await this.repository.save(this.applyPatch(existing, patch)));
      }
      // The merge reads the row it writes, so it holds the row lock until the
      // save: a peer merging another key waits instead of being overwritten.
      const saved = await this.repository.manager.transaction(async (manager) => {
        const repository = manager.getRepository(ConnectionOrmEntity);
        const existing = await repository.findOne({
          where: { id: connectionId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!existing) {
          throw new ConnectionNotFoundException(connectionId);
        }
        return repository.save(this.applyPatch(existing, patch));
      });
      return this.toDomain(saved);
    } catch (error) {
      // Handle invalid UUID format - PostgreSQL throws QueryFailedError
      // when trying to query with a non-UUID string
      if (
        error instanceof QueryFailedError &&
        'code' in error &&
        error.code === '22P02' // PostgreSQL invalid input syntax error code
      ) {
        throw new ConnectionNotFoundException(connectionId);
      }
      // Re-throw other errors (including ConnectionNotFoundException)
      throw error;
    }
  }

  async disable(connectionId: string): Promise<Connection> {
    return this.update(connectionId, { status: 'disabled' });
  }

  private applyPatch(existing: ConnectionOrmEntity, patch: ConnectionUpdate): ConnectionOrmEntity {
    if (patch.name !== undefined) {
      existing.name = patch.name;
    }
    if (patch.status !== undefined) {
      if (patch.status !== existing.status) existing.statusChangedAt = new Date();
      existing.status = patch.status;
    }
    if (patch.config !== undefined) {
      existing.config = patch.config as Record<string, unknown>;
    }
    if (patch.configPatch !== undefined) {
      existing.config = { ...existing.config, ...patch.configPatch };
    }
    if (patch.adapterKey !== undefined) {
      existing.adapterKey = patch.adapterKey;
    }
    if (patch.enabledCapabilities !== undefined) {
      existing.enabledCapabilities = patch.enabledCapabilities;
    }
    if (patch.credentialsRef !== undefined) {
      existing.credentialsRef = patch.credentialsRef;
    }
    if (patch.salesSpaceId !== undefined) {
      existing.salesSpaceId = patch.salesSpaceId;
    }
    return existing;
  }

  private toDomain(entity: ConnectionOrmEntity): Connection {
    return new Connection(
      entity.id,
      entity.platformType,
      entity.name,
      entity.status as ConnectionStatus,
      entity.config,
      entity.credentialsRef,
      entity.createdAt,
      entity.updatedAt,
      entity.adapterKey,
      entity.enabledCapabilities ?? [],
      entity.salesSpaceId ?? null,
      entity.statusChangedAt ?? null
    );
  }

  private toOrm(payload: ConnectionCreate | ConnectionOrmEntity): ConnectionOrmEntity {
    const entity = new ConnectionOrmEntity();

    if ('id' in payload) {
      // Existing entity
      entity.id = payload.id;
      entity.platformType = payload.platformType;
      entity.name = payload.name;
      entity.status = payload.status;
      entity.config = payload.config;
      entity.credentialsRef = payload.credentialsRef;
      entity.adapterKey = payload.adapterKey;
      entity.enabledCapabilities = payload.enabledCapabilities;
      entity.createdAt = payload.createdAt;
      entity.updatedAt = payload.updatedAt;
      entity.salesSpaceId = payload.salesSpaceId;
      entity.statusChangedAt = payload.statusChangedAt;
    } else {
      // New entity from ConnectionCreate
      entity.platformType = payload.platformType;
      entity.name = payload.name;
      entity.status = 'active'; // Default status
      entity.config = payload.config;
      entity.credentialsRef = payload.credentialsRef;
      entity.adapterKey = payload.adapterKey;
      if (payload.enabledCapabilities === undefined) {
        throw new Error(
          'ConnectionCreate.enabledCapabilities must be set by ConnectionService before reaching the repository'
        );
      }
      entity.enabledCapabilities = payload.enabledCapabilities;
      entity.salesSpaceId = payload.salesSpaceId ?? null;
    }

    return entity;
  }
}
