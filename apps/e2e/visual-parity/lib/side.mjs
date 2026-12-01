#!/usr/bin/env node
/** Side by side crop for reading a pair: node lib/side.mjs <entry dir> <x> <y> <w> <h> <out.png> (mock left, app right). */
import fs from 'node:fs';
import { PNG } from 'pngjs';
const [dir, x, y, w, h, out] = process.argv.slice(2);
const [X, Y, W, H] = [x, y, w, h].map(Number);
const cut = (f) => { const s = PNG.sync.read(fs.readFileSync(`${dir}/${f}`)); const o = new PNG({ width: W, height: H }); PNG.bitblt(s, o, X, Y, Math.min(W, s.width - X), Math.min(H, s.height - Y), 0, 0); return o; };
const a = cut('mock.png'), b = cut('app.png');
const o = new PNG({ width: W * 2 + 6, height: H }); o.data.fill(200);
PNG.bitblt(a, o, 0, 0, W, H, 0, 0); PNG.bitblt(b, o, 0, 0, W, H, W + 6, 0);
fs.writeFileSync(out, PNG.sync.write(o));
