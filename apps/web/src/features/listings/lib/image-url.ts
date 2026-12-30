/**
 * Image URL validation
 *
 * Pure check for an image address an operator types into the bulk offer
 * editor. The list it guards is submitted verbatim as the offer's image URLs,
 * and a marketplace rejects a bad one only after the batch is submitted - far
 * from the field that caused it. So the editor refuses, at add time, anything
 * that cannot possibly be an image address. Whether the address actually
 * serves an image is not knowable here; the thumbnail's own load failure is
 * that signal (see `bulk-image-strip.tsx`).
 *
 * @module apps/web/src/features/listings/lib
 */

export const ImageUrlProblemValues = ['empty', 'not-a-url', 'duplicate'] as const;
export type ImageUrlProblem = (typeof ImageUrlProblemValues)[number];

export type ImageUrlCheck =
  | { ok: true; url: string }
  | { ok: false; problem: ImageUrlProblem };

// The scheme is tested on the raw text, not on `new URL(...).protocol`: the
// URL parser repairs `https:example.com` into `https://example.com/`, and
// accepting the repaired form would store text the parser guessed at rather
// than what the operator typed.
const ABSOLUTE_HTTP_PREFIX = /^https?:\/\//i;

/**
 * True for an absolute http(s) address with a host. Inner whitespace is
 * refused rather than percent-encoded, for the same reason: the stored value
 * is the typed value, and a raw space in it is not an address.
 */
export function isAbsoluteHttpUrl(value: string): boolean {
  if (!ABSOLUTE_HTTP_PREFIX.test(value) || /\s/.test(value)) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname !== '';
  } catch {
    return false;
  }
}

/**
 * Validate a typed image address against the list it would join. Returns the
 * trimmed address on success. A duplicate is an exact match after trimming -
 * two spellings of one resource are not detectable without fetching.
 */
export function checkImageUrl(raw: string, existing: readonly string[]): ImageUrlCheck {
  const url = raw.trim();
  if (url === '') return { ok: false, problem: 'empty' };
  if (!isAbsoluteHttpUrl(url)) return { ok: false, problem: 'not-a-url' };
  if (existing.includes(url)) return { ok: false, problem: 'duplicate' };
  return { ok: true, url };
}

const PRIVATE_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.test'];

/**
 * True when a marketplace's own servers can download the image: an http(s)
 * address whose host is reachable from the internet. An image served by a
 * shop on the operator's machine or network (`http://localhost:8080/...`,
 * `192.168.x.x`, a bare container name) is refused by a marketplace that
 * fetches card images itself (Empik) long after the batch was submitted. A
 * public name that resolves to a private address is not detected here.
 */
export function isPublicImageUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === '' || host === 'localhost') return false;
  if (host.includes(':')) {
    return !(
      host === '::' ||
      host === '::1' ||
      host.startsWith('::ffff:') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80')
    );
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b] = host.split('.').map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  return host.includes('.') && !PRIVATE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}
