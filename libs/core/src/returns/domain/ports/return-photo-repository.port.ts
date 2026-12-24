/**
 * Return Photo Repository Port (#4624 E3)
 *
 * @module libs/core/src/returns/domain/ports
 */
import type {
  ReturnLinePhoto,
  ReturnLinePhotoContent,
  ReturnPhotoContentType,
} from '../types/return-photo.types';

export interface CreateReturnLinePhotoInput {
  returnId: string;
  returnLineId: string;
  contentType: ReturnPhotoContentType;
  content: Buffer;
  actorUserId: string | null;
}

export interface ReturnPhotoRepositoryPort {
  /**
   * Inserts the photo unless the line already holds `max`; answers null then.
   * Counted and inserted under a lock on the line, so two uploads cannot both
   * take the last slot.
   */
  insertIfRoom(input: CreateReturnLinePhotoInput, max: number): Promise<ReturnLinePhoto | null>;
  /** Metadata of every photo on the return, oldest first, without the bytes. */
  listForReturn(returnId: string): Promise<ReturnLinePhoto[]>;
  findContent(photoId: string): Promise<ReturnLinePhotoContent | null>;
}
