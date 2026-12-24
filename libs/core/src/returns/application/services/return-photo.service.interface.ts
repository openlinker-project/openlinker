/**
 * Return Photo Service (#4624 E3)
 *
 * @module libs/core/src/returns/application/services
 */
import type { ReturnLinePhoto, ReturnLinePhotoContent } from '../../domain/types/return-photo.types';

export interface AddReturnLinePhotoInput {
  returnId: string;
  lineId: string;
  contentType: string;
  content: Buffer;
  actorUserId?: string | null;
}

export interface IReturnPhotoService {
  /**
   * @throws {ReturnLineNotFoundError} the line is not on that return.
   * @throws {ReturnPhotoRefusedError} `too-many` / `too-large` / `unsupported-type` / `empty`.
   */
  addPhoto(input: AddReturnLinePhotoInput): Promise<ReturnLinePhoto>;
  listPhotos(returnId: string): Promise<ReturnLinePhoto[]>;
  /** The photo when it belongs to that return; null otherwise. */
  getPhoto(returnId: string, photoId: string): Promise<ReturnLinePhotoContent | null>;
}
