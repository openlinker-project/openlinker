/**
 * Return photos (#4624 E3)
 *
 * Evidence an operator takes while opening a parcel. Small and few, so they
 * live in Postgres until OpenLinker has a blob store (ADR-092): at most five
 * per line, each at most 1.5 MB after the browser has scaled it down.
 *
 * @module libs/core/src/returns/domain/types
 */
export const RETURN_PHOTO_MAX_PER_LINE = 5;

/** 1.5 MB. The browser scales to 1600 px JPEG first, which lands far below it. */
export const RETURN_PHOTO_MAX_BYTES = 1_572_864;

export const ReturnPhotoContentTypeValues = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type ReturnPhotoContentType = (typeof ReturnPhotoContentTypeValues)[number];

export function isReturnPhotoContentType(value: unknown): value is ReturnPhotoContentType {
  return typeof value === 'string' && (ReturnPhotoContentTypeValues as readonly string[]).includes(value);
}

/** One photo's metadata. The bytes travel only on the single-photo read. */
export interface ReturnLinePhoto {
  id: string;
  returnId: string;
  returnLineId: string;
  contentType: ReturnPhotoContentType;
  byteSize: number;
  actorUserId: string | null;
  createdAt: Date;
}

export interface ReturnLinePhotoContent {
  photo: ReturnLinePhoto;
  content: Buffer;
}

export const ReturnPhotoRefusalReasonValues = ['too-many', 'too-large', 'unsupported-type', 'empty'] as const;

export type ReturnPhotoRefusalReason = (typeof ReturnPhotoRefusalReasonValues)[number];
