/**
 * Pixel comparison of two PNG screenshots
 *
 * Shared by the specs that hold a live screen against a repo-committed mockup
 * (`tests/orders/order-detail-visual.spec.ts`, `tests/rma/pixel-parity.spec.ts`).
 * A pixel counts as differing when the sum of its RGB channel deltas exceeds
 * `PIXEL_THRESHOLD`, which absorbs antialiasing without hiding a moved edge.
 * Pixels outside the overlap of two differently sized images count as
 * differing: a taller page is a difference.
 *
 * @module support
 */
import { PNG } from 'pngjs';

/** Channel difference that counts as a differing pixel (sum of RGB deltas). */
export const PIXEL_THRESHOLD = 48;

export interface PixelDiff {
  /** Share of differing pixels, 0..1, over the larger of the two images. */
  readonly ratio: number;
  /** The overlap, with differing pixels painted red. */
  readonly image: Buffer;
}

export function diffPng(live: Buffer, mockup: Buffer, threshold = PIXEL_THRESHOLD): PixelDiff {
  const a = PNG.sync.read(live);
  const b = PNG.sync.read(mockup);
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height);
  const unmatched = Math.max(a.width * a.height, b.width * b.height) - width * height;
  const out = new PNG({ width, height });
  let differing = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * a.width + x) * 4;
      const j = (y * b.width + x) * 4;
      const k = (y * width + x) * 4;
      const delta =
        Math.abs((a.data[i] ?? 0) - (b.data[j] ?? 0)) +
        Math.abs((a.data[i + 1] ?? 0) - (b.data[j + 1] ?? 0)) +
        Math.abs((a.data[i + 2] ?? 0) - (b.data[j + 2] ?? 0));
      const bad = delta > threshold;
      if (bad) differing += 1;
      out.data[k] = bad ? 255 : (a.data[i] ?? 0);
      out.data[k + 1] = bad ? 0 : (a.data[i + 1] ?? 0);
      out.data[k + 2] = bad ? 0 : (a.data[i + 2] ?? 0);
      out.data[k + 3] = 255;
    }
  }
  const total = width * height + unmatched;
  return { ratio: (differing + unmatched) / total, image: PNG.sync.write(out) };
}

/** A screenshot with almost no distinct colours is a blank frame, not a rendered screen. */
export function distinctColours(png: Buffer): number {
  const p = PNG.sync.read(png);
  const seen = new Set<number>();
  for (let i = 0; i < p.data.length; i += 4) {
    seen.add(((p.data[i] ?? 0) << 16) | ((p.data[i + 1] ?? 0) << 8) | (p.data[i + 2] ?? 0));
    if (seen.size > 64) break;
  }
  return seen.size;
}

/**
 * The same image with 16 levels per channel. The background glow is dithered, which
 * PNG cannot compress; this makes a committed reference about 2.5 times smaller and moves a
 * pixel by at most 24 of the `PIXEL_THRESHOLD`.
 */
export function coarsePng(png: Buffer): Buffer {
  const image = PNG.sync.read(png);
  for (let i = 0; i < image.data.length; i += 1) {
    if (i % 4 !== 3) image.data[i] = ((image.data[i] ?? 0) & 0xf0) | 8;
  }
  return PNG.sync.write(image, { colorType: 2, deflateLevel: 9 });
}
