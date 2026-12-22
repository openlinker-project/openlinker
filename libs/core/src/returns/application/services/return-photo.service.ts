/**
 * Return Photo Service (#4624 E3)
 *
 * Takes a photo onto a return line within the limits ADR-092 sets: five per
 * line, 1.5 MB each, JPEG, PNG or WebP.
 *
 * @module libs/core/src/returns/application/services
 */
import { Inject, Injectable } from '@nestjs/common';

import { RETURN_PHOTO_REPOSITORY_TOKEN, RETURN_REPOSITORY_TOKEN } from '../../returns.tokens';
import { ReturnPhotoRepositoryPort } from '../../domain/ports/return-photo-repository.port';
import { ReturnRepositoryPort } from '../../domain/ports/return-repository.port';
import { ReturnLineNotFoundError } from '../../domain/exceptions/return-line-not-found.error';
import { ReturnPhotoRefusedError } from '../../domain/exceptions/return-photo-refused.error';
import {
  RETURN_PHOTO_MAX_BYTES,
  RETURN_PHOTO_MAX_PER_LINE,
  isReturnPhotoContentType,
  type ReturnLinePhoto,
  type ReturnLinePhotoContent,
} from '../../domain/types/return-photo.types';
import type { AddReturnLinePhotoInput, IReturnPhotoService } from './return-photo.service.interface';

@Injectable()
export class ReturnPhotoService implements IReturnPhotoService {
  constructor(
    @Inject(RETURN_PHOTO_REPOSITORY_TOKEN)
    private readonly photos: ReturnPhotoRepositoryPort,
    @Inject(RETURN_REPOSITORY_TOKEN)
    private readonly returns: ReturnRepositoryPort
  ) {}

  async addPhoto(input: AddReturnLinePhotoInput): Promise<ReturnLinePhoto> {
    if (!isReturnPhotoContentType(input.contentType)) {
      throw new ReturnPhotoRefusedError(input.lineId, 'unsupported-type');
    }
    if (input.content.length === 0) {
      throw new ReturnPhotoRefusedError(input.lineId, 'empty');
    }
    if (input.content.length > RETURN_PHOTO_MAX_BYTES) {
      throw new ReturnPhotoRefusedError(input.lineId, 'too-large');
    }
    const found = await this.returns.findLine(input.lineId);
    if (found === null || found.line.returnId !== input.returnId) {
      throw new ReturnLineNotFoundError(input.lineId);
    }
    const saved = await this.photos.insertIfRoom(
      {
        returnId: input.returnId,
        returnLineId: input.lineId,
        contentType: input.contentType,
        content: input.content,
        actorUserId: input.actorUserId ?? null,
      },
      RETURN_PHOTO_MAX_PER_LINE
    );
    if (saved === null) {
      throw new ReturnPhotoRefusedError(input.lineId, 'too-many');
    }
    return saved;
  }

  listPhotos(returnId: string): Promise<ReturnLinePhoto[]> {
    return this.photos.listForReturn(returnId);
  }

  async getPhoto(returnId: string, photoId: string): Promise<ReturnLinePhotoContent | null> {
    const found = await this.photos.findContent(photoId);
    return found !== null && found.photo.returnId === returnId ? found : null;
  }
}
