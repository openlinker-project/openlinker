import { describe, expect, it } from 'vitest';
import { isUpright, mapLines, type Box } from './map-lines';

const box = (x: number, y: number, r: number, h: number): Box => ({ x, y, r, h });

describe('mapLines', () => {
  const hub = box(500, 200, 632, 148);

  it('should join each side to the hub when the map is wide', () => {
    const lines = mapLines({
      width: 1100,
      hub,
      ins: [{ id: 'a', box: box(20, 100, 300, 60) }],
      outs: [{ id: 'products:p', box: box(800, 40, 1080, 60) }],
    });
    expect(lines.map((l) => l.id)).toEqual(['a', 'products:p']);
    expect(lines[0].d).toMatch(/^M300\.0 130\.0 .* 500\.0 274\.0$/);
    expect(lines[1].d).toMatch(/^M632\.0 274\.0 .* 800\.0 70\.0$/);
  });

  it('should keep the lines apart on the hub when there are several accounts', () => {
    const ins = [0, 1, 2].map((i) => ({ id: `a${i}`, box: box(20, i * 80, 300, 60) }));
    const ends = mapLines({ width: 1100, hub, ins, outs: [] }).map((l) =>
      Number(l.d.split(' ').at(-1))
    );
    expect(new Set(ends).size).toBe(3);
    expect(Math.min(...ends)).toBeGreaterThan(hub.y);
    expect(Math.max(...ends)).toBeLessThan(hub.y + hub.h);
  });

  it('should join what stands over the hub straight down to it', () => {
    const up = { id: 'packing', box: box(480, 60, 652, 60) };
    expect(mapLines({ width: 1100, hub, ins: [], outs: [], up })).toEqual([
      { id: 'packing', d: 'M566.0 200.0 L566.0 120.0' },
    ]);
  });

  it('should share one trunk when the hub is a bar across a phone', () => {
    const bar = box(12, 200, 348, 48);
    expect(isUpright({ width: 360, hub: bar })).toBe(true);
    const lines = mapLines({
      width: 360,
      hub: bar,
      ins: [0, 1].map((i) => ({ id: `a${i}`, box: box(40, i * 60, 348, 50) })),
      outs: [0, 1].map((i) => ({ id: `o${i}`, box: box(40, 300 + i * 60, 348, 50) })),
    });
    for (const line of lines.slice(0, 2)) expect(line.d).toMatch(/L24\.0 200\.0$/);
    for (const line of lines.slice(2)) expect(line.d).toMatch(/^M24\.0 248\.0/);
    // A part stops at the card before or after it; the last one reaches the hub.
    expect(lines[0].part).toMatch(/L24\.0 85\.0$/);
    expect(lines[1].part).toBe(lines[1].d);
    expect(lines[2].part).toBe(lines[2].d);
    expect(lines[3].part).toMatch(/^M24\.0 325\.0/);
  });
});
