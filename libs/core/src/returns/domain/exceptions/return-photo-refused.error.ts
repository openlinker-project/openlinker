/**
 * A photo the return will not take (#4624 E3): a sixth photo on a line, one
 * over 1.5 MB, an empty file or a format other than JPEG, PNG or WebP.
 *
 * @module libs/core/src/returns/domain/exceptions
 */
import type { ReturnPhotoRefusalReason } from '../types/return-photo.types';

const REASON_TEXT: Record<ReturnPhotoRefusalReason, string> = {
  'too-many': 'the line already has the maximum number of photos',
  'too-large': 'the photo is larger than 1.5 MB',
  'unsupported-type': 'only JPEG, PNG and WebP photos are accepted',
  empty: 'the photo is empty',
};

export class ReturnPhotoRefusedError extends Error {
  constructor(
    public readonly lineId: string,
    public readonly reason: ReturnPhotoRefusalReason
  ) {
    super(`Photo refused for return line ${lineId}: ${REASON_TEXT[reason]}`);
    this.name = 'ReturnPhotoRefusedError';
    Error.captureStackTrace(this, this.constructor);
  }
}
