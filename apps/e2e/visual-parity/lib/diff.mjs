/**
 * Pixel diff for the visual parity suite.
 *
 * A pixel counts as different when its colour distance to the other image exceeds `threshold`
 * AND no pixel in the other image's 3x3 neighbourhood matches it (anti-aliasing and 1px
 * sub-pixel text shifts are not findings). Heights are padded, never cropped: a height
 * mismatch is reported by the caller as its own finding.
 */
import { PNG } from 'pngjs';

const PAD = [255, 0, 255, 255];

const dist = (a, ai, b, bi) => {
  const dr = a[ai] - b[bi], dg = a[ai + 1] - b[bi + 1], db = a[ai + 2] - b[bi + 2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
};

const padTo = (png, w, h) => {
  if (png.width === w && png.height === h) return png.data;
  const out = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) out.set(PAD, i * 4);
  for (let y = 0; y < Math.min(h, png.height); y++) {
    for (let x = 0; x < Math.min(w, png.width); x++) {
      const s = (y * png.width + x) * 4;
      out.set(png.data.subarray(s, s + 4), (y * w + x) * 4);
    }
  }
  return out;
};

export function diffPngs(mockBuf, appBuf, { threshold = 24 } = {}) {
  const a = PNG.sync.read(mockBuf);
  const b = PNG.sync.read(appBuf);
  const w = Math.max(a.width, b.width);
  const h = Math.max(a.height, b.height);
  const da = padTo(a, w, h);
  const db = padTo(b, w, h);
  const out = new PNG({ width: w, height: h });
  let bad = 0;
  const matchNear = (x, y, src, dst) => {
    const si = (y * w + x) * 4;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        if (dist(src, si, dst, (ny * w + nx) * 4) <= threshold) return true;
      }
    }
    return false;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let differs = false;
      if (dist(da, i, db, i) > threshold) {
        differs = !(matchNear(x, y, da, db) || matchNear(x, y, db, da));
      }
      if (differs) {
        bad++;
        out.data.set([230, 30, 30, 255], i);
      } else {
        const g = Math.round((da[i] + da[i + 1] + da[i + 2]) / 3 * 0.35 + 165);
        out.data.set([g, g, g, 255], i);
      }
    }
  }
  return { png: PNG.sync.write(out), diffPct: (bad / (w * h)) * 100, mockH: a.height, appH: b.height, width: w };
}
