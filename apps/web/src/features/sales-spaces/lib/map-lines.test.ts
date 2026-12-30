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

  it('should give each account its own lane when the hub is a bar across a phone', () => {
    const bar = box(12, 300, 348, 48);
    expect(isUpright({ width: 360, hub: bar })).toBe(true);
    const ins = Array.from({ length: 8 }, (_, i) => ({
      id: `a${i}`,
      box: box(54, i * 60, 348, 54),
    }));
    const lines = mapLines({
      width: 360,
      hub: bar,
      ins,
      outs: [{ id: 'o', box: box(30, 380, 120, 56) }],
    });
    const lanes = lines.slice(0, 8).map((l) => Number(/L([\d.]+) 300\.0$/.exec(l.d)?.[1]));
    expect(new Set(lanes).size).toBe(8);
    expect(Math.max(...lanes)).toBeLessThan(54);
    expect(lines[8].d.startsWith('M21.0 348.0')).toBe(true);
  });
});
