#!/usr/bin/env node
/** Side by side crop for reading a pair: node lib/side.mjs <entry dir> <x> <y> <w> <h> <out.png> (mock left, app right). */
import fs from 'node:fs';
import { PNG } from 'pngjs';
const [dir, x, y, w, h, out, zoom = '1'] = process.argv.slice(2);
const Z = Number(zoom);
const [X, Y, W, H] = [x, y, w, h].map(Number);
const cut = (f) => { const s = PNG.sync.read(fs.readFileSync(`${dir}/${f}`)); const o = new PNG({ width: W, height: H }); PNG.bitblt(s, o, X, Y, Math.min(W, s.width - X), Math.min(H, s.height - Y), 0, 0); return o; };
const a = cut('mock.png'), b = cut('app.png');
const o = new PNG({ width: W * 2 + 6, height: H }); o.data.fill(200);
PNG.bitblt(a, o, 0, 0, W, H, 0, 0); PNG.bitblt(b, o, 0, 0, W, H, W + 6, 0);
if (Z === 1) fs.writeFileSync(out, PNG.sync.write(o));
else { const u = new PNG({ width: o.width * Z, height: o.height * Z }); for (let yy = 0; yy < u.height; yy++) for (let xx = 0; xx < u.width; xx++) { const si = (Math.floor(yy / Z) * o.width + Math.floor(xx / Z)) * 4, di = (yy * u.width + xx) * 4; for (let c = 0; c < 4; c++) u.data[di + c] = o.data[si + c]; } fs.writeFileSync(out, PNG.sync.write(u)); }
