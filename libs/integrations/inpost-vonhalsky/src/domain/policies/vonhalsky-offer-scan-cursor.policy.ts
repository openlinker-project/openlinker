/**
 * InPost Von Halsky Offer Scan Cursor Policy
 *
 * The cursor of one walk through the offer list: `{scanId}:{offset}`.
 *
 * The scan id is not decoration. Core builds the job key of every further page
 * from the cursor, and a job key is unique for ever. A bare offset would give
 * page 2 of every scan the same key, so only the first scan would read it.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
export interface VonHalskyOfferScanCursor {
  readonly scanId: string;
  readonly offset: number;
}

const CURSOR_PATTERN = /^([0-9a-z]+):(\d{1,9})$/;

/** A missing or malformed cursor starts a new scan. */
export function readVonHalskyOfferScanCursor(
  cursor: string | null | undefined,
  now: number,
): VonHalskyOfferScanCursor {
  const match = CURSOR_PATTERN.exec(cursor ?? '');
  return match === null
    ? { scanId: now.toString(36), offset: 0 }
    : { scanId: match[1], offset: Number(match[2]) };
}

export function formatVonHalskyOfferScanCursor({ scanId, offset }: VonHalskyOfferScanCursor): string {
  return `${scanId}:${offset}`;
}
