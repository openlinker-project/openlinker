#!/usr/bin/env node
/** Where the diff pixels are: red pixel counts per 60px band, and per x third. node lib/bands.mjs <entry dir> */
import fs from 'node:fs';
import { PNG } from 'pngjs';
const d = PNG.sync.read(fs.readFileSync(process.argv[2] + '/diff.png'));
const bands = {};
for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) {
  const i = (y * d.width + x) * 4;
  if (d.data[i] > 200 && d.data[i + 1] < 80 && d.data[i + 2] < 80) { const k = `${Math.floor(y / 60) * 60}|${x < 300 ? 'queue' : x < 1060 ? 'center' : 'rail'}`; bands[k] = (bands[k] ?? 0) + 1; }
}
console.log(Object.entries(bands).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k}:${v}`).join('  '));
