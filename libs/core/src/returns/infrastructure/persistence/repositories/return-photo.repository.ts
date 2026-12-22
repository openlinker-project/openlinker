/**
 * Return Photo Repository (#4624 E3)
 *
 * @module libs/core/src/returns/infrastructure/persistence/repositories
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import type {
  CreateReturnLinePhotoInput,
  ReturnPhotoRepositoryPort,
} from '../../../domain/ports/return-photo-repository.port';
import {
  isReturnPhotoContentType,
  type ReturnLinePhoto,
  type ReturnLinePhotoContent,
} from '../../../domain/types/return-photo.types';
import { ReturnLineOrmEntity } from '../entities/return-line.orm-entity';
import { ReturnLinePhotoOrmEntity } from '../entities/return-line-photo.orm-entity';

@Injectable()
export class ReturnPhotoRepository implements ReturnPhotoRepositoryPort {
  constructor(
    @InjectRepository(ReturnLinePhotoOrmEntity)
    private readonly photos: Repository<ReturnLinePhotoOrmEntity>,
    private readonly dataSource: DataSource
  ) {}

  async insertIfRoom(input: CreateReturnLinePhotoInput, max: number): Promise<ReturnLinePhoto | null> {
    return this.dataSource.transaction(async (manager) => {
      // The line lock serialises uploads to one line, so the count cannot race.
      await manager
        .getRepository(ReturnLineOrmEntity)
        .createQueryBuilder('line')
        .setLock('pessimistic_write')
        .where('line.id = :id', { id: input.returnLineId })
        .getOne();
      const taken = await manager
        .getRepository(ReturnLinePhotoOrmEntity)
        .count({ where: { returnLineId: input.returnLineId } });
      if (taken >= max) {
        return null;
      }
      const entity = manager.getRepository(ReturnLinePhotoOrmEntity).create({
        returnId: input.returnId,
        returnLineId: input.returnLineId,
        contentType: input.contentType,
        byteSize: input.content.length,
        content: input.content,
        actorUserId: input.actorUserId,
      });
      const saved = await manager.getRepository(ReturnLinePhotoOrmEntity).save(entity);
      return this.toDomain(saved);
    });
  }

  async listForReturn(returnId: string): Promise<ReturnLinePhoto[]> {
    const rows = await this.photos.find({ where: { returnId }, order: { createdAt: 'ASC' } });
    return rows.map((row) => this.toDomain(row));
  }

  async findContent(photoId: string): Promise<ReturnLinePhotoContent | null> {
    const row = await this.photos
      .createQueryBuilder('photo')
      .addSelect('photo.content')
      .where('photo.id = :photoId', { photoId })
      .getOne();
    return row === null ? null : { photo: this.toDomain(row), content: row.content };
  }

  private toDomain(row: ReturnLinePhotoOrmEntity): ReturnLinePhoto {
    return {
      id: row.id,
      returnId: row.returnId,
      returnLineId: row.returnLineId,
      contentType: isReturnPhotoContentType(row.contentType) ? row.contentType : 'image/jpeg',
      byteSize: Number(row.byteSize),
      actorUserId: row.actorUserId,
      createdAt: row.createdAt,
    };
  }
}
